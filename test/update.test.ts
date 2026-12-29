/**
 * Update von 0.3.0, 0.4.0 und 0.5.0 (`fixtures/`, Commits f5eefbd, f69aa93 und ca216a4) über den echten Installer des Kerns, die Einstellung `ticketsystem`
 * und die Token für den Agenten: an das Modul gebunden (Verwaltung → Module → Einrichten) und vom Server-Kommando.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agentTokenErzeugen } from '@stefan39/cockpit/intern/agent-token';
import { gebundeneZugaenge } from '@stefan39/cockpit/intern/token-speicher';
import { auftragAnlegen, auftragAnnehmen, auftragErledigen } from '@stefan39/cockpit/module/auftrag';
import { einstellungenSpeichern, einstellungenStand } from '@stefan39/cockpit/module/einstellungen-speicher';
import { aktiveModule } from '@stefan39/cockpit/module/modul-speicher';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';
import { branchHaengt } from '../vorlagen/abgleich.js';
import { ADMIN, agentenApi, ideenDatei, konsolenToken, seite, vorlageLaufen } from './cockpit.js';
import { auftrag, entscheiden, idee, kontoAnlegen, KONTO } from './hilfen.js';
import { instanzAnlegen, KENNUNG, type Instanz } from './instanz.js';
import type { Anfrage, Workflow } from './n8n.js';
import { paketLesen } from './paket.js';

const NEU = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;
const vorlageAus = (wurzel: string): Workflow => JSON.parse(readFileSync(`${wurzel}/vorlagen/wissen-sync.n8n.json`, 'utf8')) as Workflow;
const LINK = 'https://beispiel.atlassian.net/browse/ABC-7';
const EIGENER_LINK = 'https://jira.firma.example/browse/ABC-9';

describe.skipIf(!testDatenbankUrl)('Update, Einstellung und Token (echte Datenbank, Kern)', () => {
  let instanz: Instanz;
  let pool: pg.Pool;
  let dateien: Map<string, string>;

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    await kontoAnlegen(pool);
  });

  beforeEach(async () => {
    await instanz.zuruecksetzen();
    dateien = new Map();
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  async function installieren(wurzel?: string): Promise<void> {
    expect(await instanz.installieren(paketLesen(wurzel))).toEqual({ ok: true });
  }

  async function erfassen(titel: string): Promise<void> {
    await pool.query(`INSERT INTO cockpit.erfassung (modul_kennung, werte, erfasst_von) VALUES ($1, $2, $3)`, [KENNUNG, JSON.stringify({ titel, bereich: 'Technik' }), KONTO]);
  }

  /** Ein Lauf mit diesem Token; `gesehen` sammelt die Antworten der Agenten-API je Knoten. */
  async function lauf(vorlage: Workflow, agent: pg.Pool | pg.Client, token: string, gesehen: Map<string, number[]> = new Map()): Promise<void> {
    const api = async (anfrage: Anfrage) => {
      const gelesen = await agentenApi(instanz, token, anfrage);
      gesehen.set(anfrage.knoten, [...(gesehen.get(anfrage.knoten) ?? []), gelesen.statusCode]);
      return gelesen;
    };
    await vorlageLaufen(vorlage, { dateien, api, agent });
  }

  describe.each(['0.3.0', '0.4.0', '0.5.0'])('von %s', (version) => {
    const wurzel = `test/fixtures/${version}`;
    const alteVorlage = vorlageAus(wurzel);

    /** Ideen, Entscheidungen und ein erledigter Auftrag mit Ticket-Link, wie die alte Fassung sie hinterlässt. */
    async function bestand(): Promise<{ agent: pg.Pool; token: string }> {
      await installieren(wurzel);
      const agent = await instanz.agentZugang();
      const token = await konsolenToken(instanz);
      for (const name of ['offen', 'geplant', 'unreif', 'verworfen']) {
        dateien.set(`ideen/${name}.md`, ideenDatei(name));
      }
      await erfassen('Erfasst');
      await lauf(alteVorlage, agent, token);
      await entscheiden(pool, 'geplant', 'geplant');
      await entscheiden(pool, 'unreif', 'nicht_ausgereift');
      await entscheiden(pool, 'verworfen', 'verworfen', 'Passt nicht zu uns.');
      await lauf(alteVorlage, agent, token);
      await auftrag(pool, 'geplant', { schluessel: 'ABC-7' });
      await lauf(alteVorlage, agent, token);
      await lauf(alteVorlage, agent, token);
      return { agent, token };
    }

    /** Alle Zeilen, ohne was erst die Fachmigration 0004 bringt (`tickets`, ihr Eintrag in `_migration`). */
    async function zeilen(): Promise<Record<string, unknown>[][]> {
      const abfragen = [
        'SELECT * FROM wissen.idee ORDER BY id',
        'SELECT * FROM cockpit.entscheidung ORDER BY id',
        'SELECT * FROM cockpit.entscheidung_begruendung ORDER BY entscheidung_id',
        'SELECT * FROM cockpit.auftrag ORDER BY id',
        'SELECT * FROM cockpit.erfassung ORDER BY id',
        'SELECT * FROM wissen._migration WHERE version < 4 ORDER BY version',
      ];
      const gelesen: Record<string, unknown>[][] = [];
      for (const abfrage of abfragen) {
        gelesen.push((await pool.query<Record<string, unknown>>(abfrage)).rows);
      }
      for (const view of ['v_modul_wissen_idee ORDER BY id', 'v_modul_wissen_widget_offen']) {
        gelesen.push((await instanz.leser.query<Record<string, unknown>>(`SELECT * FROM wissen.${view}`)).rows);
      }
      return gelesen.map((tabelle) => tabelle.map(({ tickets: _, ...zeile }) => zeile));
    }

    const tickets = async (): Promise<unknown[]> => (await pool.query('SELECT id, tickets FROM wissen.idee WHERE tickets IS NOT NULL')).rows;

    it('ändert keine Zeile, die Views bleiben lesbar und der Ticketlink bleibt ein Link', async () => {
      const { agent, token } = await bestand();
      expect((await seite(instanz, '/module/wissen/geplant')).html).toContain(`href="${LINK}"`);
      const vorher = await zeilen();
      expect(vorher.map((tabelle) => tabelle.length > 0)).toEqual(vorher.map(() => true));
      const repo = [...dateien];

      await installieren();

      expect(await zeilen()).toEqual(vorher);
      expect((await pool.query('SELECT paket_version FROM cockpit.modul WHERE kennung = $1 AND aktiv', [KENNUNG])).rows).toEqual([{ paket_version: '0.6.0' }]);
      expect((await seite(instanz, '/module/wissen/geplant')).html).toContain(`href="${LINK}"`);
      const meldungen = async (): Promise<unknown[]> => (await pool.query('SELECT * FROM wissen.meldung ORDER BY schluessel')).rows;
      const gemeldet = await meldungen();
      // 0.5.0 füllt `tickets` schon selbst.
      expect(await tickets()).toEqual(version === '0.5.0' ? [{ id: 'geplant', tickets: 'ABC-7' }] : []);
      // Passwort und Token gelten weiter. Eine neue Verbindung: der Pool könnte noch eine von vor dem Update halten.
      const frisch = new pg.Client({ connectionString: agent.options.connectionString });
      await frisch.connect();
      try {
        expect((await frisch.query('SELECT current_user AS rolle')).rows).toEqual([{ rolle: 'wissen_agent' }]);
        await lauf(NEU, frisch, token);
      } finally {
        await frisch.end();
      }
      // Der erste Lauf füllt höchstens `tickets`: keine Idee wird jünger (und so wieder zur Aufgabe), nichts wird gemeldet.
      expect(await zeilen()).toEqual(vorher);
      expect(await tickets()).toEqual([{ id: 'geplant', tickets: 'ABC-7' }]);
      expect(await meldungen()).toEqual(gemeldet);
      expect([...dateien]).toEqual(repo);
    });

    it('die alte Vorlage läuft gegen das neue Schema weiter', async () => {
      const { agent, token } = await bestand();
      await installieren();
      dateien.set('ideen/spaeter.md', ideenDatei('spaeter'));
      await erfassen('Noch eine');
      await entscheiden(pool, 'offen', 'geplant');
      const gesehen = new Map<string, number[]>();
      await lauf(alteVorlage, agent, token, gesehen);
      expect(gesehen.get('Ereignis senden')).toEqual([201, 201]);
      const stand = async (): Promise<unknown[]> => (await pool.query("SELECT id, status FROM wissen.idee WHERE id IN ('spaeter', 'noch-eine', 'offen') ORDER BY id")).rows;
      const soll = [{ id: 'noch-eine', status: 'offen' }, { id: 'offen', status: 'geplant' }, { id: 'spaeter', status: 'offen' }];
      expect(await stand()).toEqual(soll);
      // Danach die neue Vorlage: nichts wird noch einmal gemeldet.
      gesehen.clear();
      await lauf(NEU, agent, token, gesehen);
      expect(gesehen.get('Ereignis senden')).toBeUndefined();
      expect(await stand()).toEqual(soll);
    });

    it('unter „Einrichten“ stehen danach die Einstellung, die Vorlage zum Herunterladen und „Token erzeugen“', async () => {
      await installieren(wurzel);
      await installieren();
      const basis = '/verwaltung/system/module/wissen';
      const { html } = await seite(instanz, `${basis}/einrichten`);
      for (const text of ['Domain des Ticketsystems', `${basis}/vorlage/1`, `${basis}/agent/wissen-sync/token`]) {
        expect(html).toContain(text);
      }
      expect((await seite(instanz, `${basis}/vorlage/1`)).html).toBe(readFileSync(VORLAGE_DATEI, 'utf8'));
    });

  });

  describe('Einstellung „Ticketsystem“', () => {
    async function ticketsystem(wert: string): Promise<void> {
      const stand = await einstellungenStand(pool, KENNUNG);
      expect(await einstellungenSpeichern(pool, { modul: KENNUNG, konto: KONTO, stand, aenderungen: [{ einstellung: 'ticketsystem', wert }] })).toBe(true);
    }

    /** „Ticket erzeugen“ mit den Domains, die gerade gelten (wie die Route beim Klick). */
    async function beauftragen(vorgangId: string): Promise<{ id: string; domains: string[] }> {
      const eintrag = (await aktiveModule(pool)).find((modul) => modul.kennung === KENNUNG)?.block.auftraege?.[0];
      if (eintrag === undefined) {
        throw new Error('kein Auftrag im Block');
      }
      expect(await auftragAnlegen(pool, { modul: KENNUNG, vorgangId }, eintrag, { titel: 'Titel', beschreibung: null }, KONTO)).toBe(true);
      const angelegt = await pool.query<{ id: string; domains: string[] }>('SELECT id::text AS id, domains FROM cockpit.auftrag WHERE vorgang_id = $1', [vorgangId]);
      return angelegt.rows[0] ?? { id: '', domains: [] };
    }

    const verlinkt = async (id: string, url: string): Promise<boolean> => (await seite(instanz, `/module/wissen/${id}`)).html.includes(`href="${url}"`);

    it('bestimmt, welche Ticketlinks anklickbar sind', async () => {
      await installieren();
      await idee(pool, 'atlassian', { ticketUrl: LINK });
      await idee(pool, 'eigen', { ticketUrl: EIGENER_LINK });
      expect([await verlinkt('atlassian', LINK), await verlinkt('eigen', EIGENER_LINK)]).toEqual([true, false]);

      await ticketsystem('jira.firma.example');
      expect([await verlinkt('atlassian', LINK), await verlinkt('eigen', EIGENER_LINK)]).toEqual([false, true]);
      expect((await seite(instanz, '/module/wissen/atlassian')).html).toContain(LINK);

      await ticketsystem('jira.firma.example, atlassian.net');
      expect([await verlinkt('atlassian', LINK), await verlinkt('eigen', EIGENER_LINK)]).toEqual([true, true]);
    });

    it('ein gestellter Auftrag behält die Domains, die beim Klick galten; ein neuer bekommt die geänderten', async () => {
      await installieren();
      await idee(pool, 'vorher', { entscheidung: 'geplant' });
      await idee(pool, 'nachher', { entscheidung: 'geplant' });
      const alt = await beauftragen('vorher');
      expect(alt.domains).toEqual(['atlassian.net']);

      await ticketsystem('jira.firma.example');

      expect((await beauftragen('nachher')).domains).toEqual(['jira.firma.example']);
      const meldung = { modul: 'tickets', id: alt.id, akteur: 'api_token_1' };
      expect(await auftragAnnehmen(pool, meldung)).toBe('ok');
      expect(await auftragErledigen(pool, { ...meldung, schluessel: 'ABC-9', url: EIGENER_LINK })).toEqual({ ok: false, grund: 'url_nicht_erlaubt' });
      expect(await auftragErledigen(pool, { ...meldung, schluessel: 'ABC-7', url: LINK })).toEqual({ ok: true, url: LINK });
      expect(await verlinkt('vorher', LINK)).toBe(true);
    });
  });

  describe('Token für den Agenten', () => {
    /** Alle Knoten der Vorlage, die das Cockpit rufen. */
    const COCKPIT_KNOTEN = NEU.nodes.filter((knoten) => knoten.credentials?.httpHeaderAuth?.name === 'Cockpit wissen-sync').map((knoten) => knoten.name);

    /** Wie „Token erzeugen“ unter Verwaltung → Module → Einrichten. */
    async function gebundenesToken(): Promise<string> {
      const erzeugt = await agentTokenErzeugen(
        { pool, versand: undefined, jetzt: new Date(), log: { error: () => undefined }, betreiberInstanz: false },
        { bindung: { modul: KENNUNG, agent: 'wissen-sync' }, zugang: ADMIN, konto: KONTO, bisher: '0' },
      );
      if (!erzeugt.ok) {
        throw new Error(erzeugt.grund);
      }
      const zeile = (await gebundeneZugaenge(pool, KENNUNG)).find((zugang) => zugang.id === erzeugt.id);
      expect([zeile?.bindung, zeile?.scopes]).toEqual([{ modul: KENNUNG, agent: 'wissen-sync' }, ['vorgang_lesen', 'modul_schreiben']]);
      return erzeugt.token;
    }

    async function alleAufrufeGelingen(token: string): Promise<void> {
      const agent = await instanz.agentZugang();
      await erfassen('Erfasst');
      const gesehen = new Map<string, number[]>();
      await lauf(NEU, agent, token, gesehen);
      expect([...gesehen.keys()].sort()).toEqual([...COCKPIT_KNOTEN].sort());
      expect([...gesehen.values()].flat().filter((status) => status >= 300)).toEqual([]);
      expect((await pool.query('SELECT count(*)::int AS n FROM cockpit.erfassung WHERE uebernommen_am IS NOT NULL')).rows).toEqual([{ n: 1 }]);
    }

    const fremd = (token: string) =>
      agentenApi(instanz, token, { knoten: 'fremd', methode: 'GET', url: new URL('https://cockpit.example/intern/vorgaenge/entscheidungen?modul=tickets'), zugang: '', rumpf: undefined });

    it('gebunden an „wissen“: jeder Aufruf der Vorlage gelingt, ein fremdes Modul nicht', async () => {
      await installieren();
      const token = await gebundenesToken();
      await alleAufrufeGelingen(token);
      expect((await fremd(token)).body).toEqual({ fehler: 'falsches_modul' });
    });

    it('das Cockpit nimmt „Ideen konnten nicht gespeichert werden“ an', async () => {
      await installieren();
      const { meldung } = branchHaengt({ id: 'c'.repeat(40), timestamp: '2026-12-24T09:00:00+01:00' }, '2026-12-24T09:00:00.000Z');
      const gesendet = await agentenApi(instanz, await konsolenToken(instanz), { knoten: 'Ereignis senden', methode: 'POST', url: new URL('https://cockpit.example/intern/ereignis'), zugang: '', rumpf: JSON.stringify(meldung?.rumpf) });
      expect([gesendet.statusCode, gesendet.body]).toEqual([201, { id: expect.anything() as unknown }]);
    });

    it('ohne Bindung (Server-Kommando, wie bisher): jeder Aufruf der Vorlage gelingt', async () => {
      await installieren();
      await alleAufrufeGelingen(await konsolenToken(instanz));
    });
  });
});
