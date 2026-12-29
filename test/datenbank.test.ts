/**
 * Das installierte Modul gegen eine echte PostgreSQL mit den Kern-Migrationen: Liste, Widget, die Regeln der Tabelle und die
 * Seiten des Kerns. Das Installieren selbst prüft `installation.test.ts`.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`); ohne die Variable übersprungen, und das zählt nicht als grün.
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Rolle, Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { cliAusfuehren } from '@stefan39/cockpit/cli/befehle';
import { viewZugangErstellen } from '@stefan39/cockpit/module/view-zugang';
import { posteingangLesen } from '@stefan39/cockpit/posteingang/lesen';
import { buildApp } from '@stefan39/cockpit/server/app';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { ADMIN, seite } from './cockpit.js';
import { DEMO_DATEI, entscheiden, idee, ideenLeeren, KONTO, kontoAnlegen, ticket, zuruecknehmen } from './hilfen.js';
import { instanzAnlegen, type Instanz } from './instanz.js';
import { paketLesen } from './paket.js';

const MIT_FAKTOR: SitzungLesen = () => Promise.resolve({ sitzungVorhanden: true, zweiterFaktorAktiv: true });

const TICKETS_MANIFEST = `
manifest: 1
kennung: tickets
name: Tickets
version: 0.1.0
lizenz: Apache-2.0
herausgeber: "Test"
quelle: "git+https://example.org/tickets.git"
kern: ">=2.6.0"
art: fach
gruppe: { kennung: tickets, name: Tickets }
menue: [{ kennung: tickets, text: Tickets, pfad: /module/tickets }]
widgets: []
einstellungen: []
rechte: []
agenten: []
ereignisse: []
bietet: [{ kennung: ticket, name: Ticket erzeugen }]
ansicht:
  kennung: tickets
  art: fach
  menuename: Tickets
  ansicht: liste-detail
  view: v_modul_tickets_ticket
  spalten: [{ name: titel, label: "Titel" }]
  rollen: [betriebs_admin]
  eingriffe: []
`;

interface Zeile {
  readonly id: string;
  readonly status: string;
  readonly stand: string;
}

interface WidgetZeile {
  readonly titel: string;
  readonly wert: number;
  readonly einheit: string;
  readonly hinweis: string | null;
  readonly stand: string | null;
}

describe.skipIf(!testDatenbankUrl)('Modul „Wissen“ (echte Datenbank)', () => {
  let instanz: Instanz;
  let pool: pg.Pool;

  async function zeilen(): Promise<Zeile[]> {
    return (await pool.query<Zeile>('SELECT id, status, stand FROM wissen.v_modul_wissen_idee ORDER BY id')).rows;
  }

  /** Nur so viel vom Modul „Tickets“, wie der Knopf braucht: aktiv und mit der Fähigkeit `ticket`. */
  async function ticketsModulEinspielen(): Promise<void> {
    await pool.query("CREATE OR REPLACE VIEW cockpit.v_modul_tickets_ticket AS SELECT 'x'::text AS id, 'x'::text AS titel, 'gruen'::text AS status, now() AS aktualisiert_am");
    const fehler: string[] = [];
    const code = await cliAusfuehren(['modul-einspielen', '--herkunft', 'test:tickets'], {
      pool,
      basisUrl: 'https://cockpit.example.org',
      ausgabe: () => undefined,
      fehlerausgabe: (text) => fehler.push(text),
      eingabeLesen: () => Promise.resolve(TICKETS_MANIFEST),
    });
    expect({ code, fehler }).toEqual({ code: 0, fehler: [] });
  }

  async function widget(): Promise<WidgetZeile[]> {
    // Genau die Abfrage des Kerns (`src/dashboard/widgets.ts`): diese fünf Spalten, höchstens sechs Zeilen.
    return (await pool.query<WidgetZeile>('SELECT titel, wert, einheit, hinweis, stand FROM wissen.v_modul_wissen_widget_offen LIMIT 6')).rows;
  }

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    await kontoAnlegen(pool);
    expect(await instanz.installieren(paketLesen())).toEqual({ ok: true });
  });

  beforeEach(async () => {
    await ideenLeeren(pool);
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  describe('Status aus Repo-Stand und geltender Entscheidung', () => {
    it('offen ohne Entscheidung ist rot, nicht ausgereift gelb, geplant und verworfen grün', async () => {
      await idee(pool, 'a-offen');
      await idee(pool, 'b-unreif', { entscheidung: 'nicht_ausgereift' });
      await idee(pool, 'c-geplant', { entscheidung: 'geplant' });
      await idee(pool, 'd-verworfen', { entscheidung: 'verworfen' });
      expect(await zeilen()).toEqual([
        { id: 'a-offen', status: 'rot', stand: 'Offen' },
        { id: 'b-unreif', status: 'gelb', stand: 'Nicht ausgereift' },
        { id: 'c-geplant', status: 'gruen', stand: 'Geplant' },
        { id: 'd-verworfen', status: 'gruen', stand: 'Verworfen' },
      ]);
    });

    it('ohne Entscheidung zählt der Stand aus dem Repo; „erledigt“ im Repo geht jeder Entscheidung vor', async () => {
      await idee(pool, 'a-repo-geplant', { status: 'geplant' });
      await idee(pool, 'b-repo-unreif', { status: 'nicht_ausgereift' });
      await idee(pool, 'c-erledigt', { status: 'erledigt', entscheidung: 'geplant' });
      expect(await zeilen()).toEqual([
        { id: 'a-repo-geplant', status: 'gruen', stand: 'Geplant' },
        { id: 'b-repo-unreif', status: 'gelb', stand: 'Nicht ausgereift' },
        { id: 'c-erledigt', status: 'gruen', stand: 'Erledigt' },
      ]);
    });

    it('gelöschte Ideen erscheinen nicht', async () => {
      await idee(pool, 'a-da');
      await idee(pool, 'b-weg', { geloescht: true });
      expect((await zeilen()).map((zeile) => zeile.id)).toEqual(['a-da']);
    });

    it('verworfene und erledigte Ideen verschwinden 90 Tage nach der letzten Änderung, offene nie', async () => {
      await idee(pool, 'a-alt-offen', { vor: '400 days' });
      await idee(pool, 'b-alt-erledigt', { status: 'erledigt', vor: '91 days' });
      await idee(pool, 'c-frisch-erledigt', { status: 'erledigt', vor: '89 days' });
      expect((await zeilen()).map((zeile) => zeile.id)).toEqual(['a-alt-offen', 'c-frisch-erledigt']);
    });

    it('zeigt den Bereich mit deutschem Wort; aktualisiert_am ist die jüngere Zeit aus Änderung und Entscheidung', async () => {
      await idee(pool, 'a-entschieden', { bereich: 'vertrieb', vor: '2 days', entscheidung: 'geplant' });
      await idee(pool, 'b-ohne', { bereich: null, vor: '2 days' });
      await idee(pool, 'c-frueher', { vor: '1 minute', entscheidung: 'geplant', entschiedenVor: '2 days' });
      const gelesen = await pool.query<{ id: string; bereich: string | null; frisch: boolean }>(
        "SELECT id, bereich, aktualisiert_am > now() - interval '1 hour' AS frisch FROM wissen.v_modul_wissen_idee ORDER BY id",
      );
      expect(gelesen.rows).toEqual([
        { id: 'a-entschieden', bereich: 'Vertrieb', frisch: true },
        { id: 'b-ohne', bereich: null, frisch: false },
        { id: 'c-frueher', bereich: 'Technik', frisch: true },
      ]);
    });

    it('eine frische Entscheidung hält eine alte verworfene Idee im Fenster', async () => {
      await idee(pool, 'a-alt', { vor: '200 days', entscheidung: 'verworfen', entschiedenVor: '1 day' });
      await idee(pool, 'b-alt', { vor: '200 days', entscheidung: 'verworfen', entschiedenVor: '91 days' });
      expect((await zeilen()).map((zeile) => zeile.id)).toEqual(['a-alt']);
    });
  });

  describe('Spalte „ticket“', () => {
    it('zeigt den übertragenen Link, sonst nichts', async () => {
      await idee(pool, 'a-mit', { ticketUrl: 'https://beispiel.atlassian.net/browse/ABC-7' });
      await idee(pool, 'b-ohne');
      const gelesen = await pool.query<{ id: string; ticket: string | null }>('SELECT id, ticket FROM wissen.v_modul_wissen_idee ORDER BY id');
      expect(gelesen.rows.map((zeile) => [zeile.id, zeile.ticket])).toEqual([
        ['a-mit', 'https://beispiel.atlassian.net/browse/ABC-7'],
        ['b-ohne', null],
      ]);
    });
  });

  describe('Spalte „tickets“', () => {
    it('zeigt die Schlüssel aus der Datei auf der Detailseite, der Link bleibt eine eigene Spalte', async () => {
      await idee(pool, 'a-mit', { tickets: 'ABC-1071, ABC-266', ticketUrl: 'https://beispiel.atlassian.net/browse/ABC-7' });
      const gelesen = await pool.query('SELECT ticket, tickets FROM wissen.v_modul_wissen_idee');
      expect(gelesen.rows).toEqual([{ ticket: 'https://beispiel.atlassian.net/browse/ABC-7', tickets: 'ABC-1071, ABC-266' }]);
      const { html } = await seite(instanz, '/module/wissen/a-mit');
      expect(html).toMatch(/Tickets im Repo[\s\S]{0,300}ABC-1071, ABC-266/);
      expect(html).toContain('href="https://beispiel.atlassian.net/browse/ABC-7"');
      expect((await seite(instanz, '/module/wissen')).html).not.toContain('ABC-1071');
    });
  });

  describe('Widget „Ideen warten auf Entscheidung“', () => {
    it('zählt nur Ideen ohne geltende Entscheidung, ohne gelöschte', async () => {
      await idee(pool, 'a-offen', { vor: '3 days' });
      await idee(pool, 'b-offen');
      await idee(pool, 'c-geplant', { entscheidung: 'geplant' });
      await idee(pool, 'd-unreif', { entscheidung: 'nicht_ausgereift' });
      await idee(pool, 'e-offen');
      await idee(pool, 'f-geloescht', { geloescht: true });
      await idee(pool, 'g-repo-geplant', { status: 'geplant' });
      const [zeile, ...rest] = await widget();
      expect(rest).toEqual([]);
      expect(zeile?.titel).toBe('Ohne Entscheidung');
      expect(zeile?.wert).toBe(3);
      expect(zeile?.einheit).toBe('Ideen');
      expect(zeile?.hinweis).toMatch(/^Älteste wartet seit \d{2}\.\d{2}\.\d{4}$/);
    });

    it('zeigt ohne offene Ideen eine Zeile mit 0', async () => {
      await idee(pool, 'a-geplant', { entscheidung: 'geplant' });
      expect(await widget()).toEqual([{ titel: 'Ohne Entscheidung', wert: 0, einheit: 'Ideen', hinweis: null, stand: null }]);
    });

    it('sagt „Idee“ bei genau einer', async () => {
      await idee(pool, 'a-offen');
      expect((await widget())[0]?.einheit).toBe('Idee');
    });
  });

  describe('„Umgesetzt?“: alle Tickets einer geplanten Idee sind fertig', () => {
    const stand = async (id = 'a'): Promise<string | undefined> => (await zeilen()).find((zeile) => zeile.id === id)?.stand;

    it('gelb, als Aufgabe, und die Detailseite zeigt den Status je Ticket', async () => {
      await idee(pool, 'a', { status: 'geplant', tickets: 'ABC-1, ABC-2', vor: '3 days' });
      expect(await stand()).toBe('Geplant');
      await ticket(pool, 'ABC-1', 'Fertig', '2 hours');
      await ticket(pool, 'ABC-2', 'In Arbeit');
      expect(await stand()).toBe('Geplant');
      await ticket(pool, 'ABC-2', 'Doppelt', '1 hour');
      expect(await zeilen()).toEqual([{ id: 'a', status: 'gelb', stand: 'Umgesetzt?' }]);
      const gelesen = await pool.query("SELECT tickets, now() - aktualisiert_am BETWEEN interval '59 minutes' AND interval '61 minutes' AS seit_dem_letzten FROM wissen.v_modul_wissen_idee");
      expect(gelesen.rows).toEqual([{ tickets: 'ABC-1 (Fertig), ABC-2 (Doppelt)', seit_dem_letzten: true }]);
      expect((await seite(instanz, '/module/wissen/a')).html).toContain('ABC-1 (Fertig), ABC-2 (Doppelt)');
    });

    it('ein unbekanntes, noch nie geprüftes oder abgeschnittenes Ticket gilt nicht als fertig', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '1 hour');
      await ticket(pool, 'ABC-2', null);
      await idee(pool, 'a', { status: 'geplant', tickets: 'ABC-1, ABC-2' });
      await idee(pool, 'b', { status: 'geplant', tickets: 'ABC-1, ABC-3' });
      await idee(pool, 'c', { status: 'geplant', tickets: 'ABC-1, …' });
      await idee(pool, 'd', { status: 'geplant' });
      expect((await zeilen()).map((zeile) => zeile.stand)).toEqual(['Geplant', 'Geplant', 'Geplant', 'Geplant']);
      expect((await pool.query<{ tickets: string | null }>('SELECT tickets FROM wissen.v_modul_wissen_idee ORDER BY id')).rows.map((zeile) => zeile.tickets)).toEqual([
        'ABC-1 (Fertig), ABC-2 (unbekannt)',
        'ABC-1 (Fertig), ABC-3',
        'ABC-1 (Fertig), …',
        null,
      ]);
    });

    it('„geplant lassen“ gilt, bis ein weiteres Ticket fertig wird', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '2 hours');
      await idee(pool, 'a', { status: 'geplant', tickets: 'ABC-1', entscheidung: 'geplant', entschiedenVor: '1 hour' });
      expect(await stand()).toBe('Geplant');
      await pool.query("UPDATE wissen.idee SET tickets = 'ABC-1, ABC-2'");
      expect(await stand()).toBe('Geplant');
      await ticket(pool, 'ABC-2', 'Fertig', '1 minute');
      expect(await stand()).toBe('Umgesetzt?');
    });

    it('fragt nur bei geplanten Ideen', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '1 hour');
      const tickets = 'ABC-1';
      await idee(pool, 'a', { tickets });
      await idee(pool, 'b', { tickets, status: 'nicht_ausgereift' });
      await idee(pool, 'c', { tickets, status: 'verworfen' });
      await idee(pool, 'd', { tickets, status: 'erledigt', entscheidung: 'geplant', entschiedenVor: '2 hours' });
      await idee(pool, 'e', { tickets, status: 'geplant', entscheidung: 'erledigt', entschiedenVor: '2 hours' });
      await idee(pool, 'f', { tickets, status: 'offen', entscheidung: 'geplant', entschiedenVor: '2 hours' });
      expect((await zeilen()).map((zeile) => zeile.stand)).toEqual(['Offen', 'Nicht ausgereift', 'Verworfen', 'Erledigt', 'Erledigt', 'Umgesetzt?']);
      // Liste und Widget tragen dieselbe Regel, je für sich.
      expect((await widget())[0]?.wert).toBe(2);
    });

    it('zählt im Widget mit; gewartet wird, seit das letzte Ticket fertig ist', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '1 hour');
      await idee(pool, 'a', { status: 'geplant', tickets: 'ABC-1', vor: '400 days' });
      const [zeile] = await widget();
      const seit = (await pool.query<{ tag: string }>("SELECT to_char((now() - interval '1 hour') AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY') AS tag")).rows[0]?.tag;
      expect([zeile?.wert, zeile?.hinweis]).toEqual([1, `Älteste wartet seit ${seit ?? ''}`]);
    });

    it('unter „Freigaben“: da, nach der Entscheidung weg, nach dem Zurücknehmen und nach einem weiteren Ticket wieder da', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '1 hour');
      await idee(pool, 'a', { titel: 'Wartet auf Antwort', status: 'geplant', tickets: 'ABC-1', vor: '2 hours' });
      const aufgabe = async (): Promise<boolean> => {
        const posteingang = await posteingangLesen(pool, viewZugangErstellen({ kern: pool, leser: instanz.leser }), ADMIN, new Date());
        return JSON.stringify(posteingang).includes('Wartet auf Antwort');
      };
      expect(await aufgabe()).toBe(true);
      await entscheiden(pool, 'a', 'geplant');
      expect(await aufgabe()).toBe(false);
      await zuruecknehmen(pool, 'a');
      expect(await aufgabe()).toBe(true);
      await entscheiden(pool, 'a', 'geplant');
      // Der Agent hat die Entscheidung übertragen, danach wird ein weiteres Ticket fertig.
      await pool.query("UPDATE wissen.idee SET entscheidung = 'geplant', entschieden_am = now(), tickets = 'ABC-1, ABC-2'");
      expect(await aufgabe()).toBe(false);
      await pool.query("INSERT INTO wissen.ticket (schluessel, status, fertig, fertig_seit, geprueft_am) VALUES ('ABC-2', 'Fertig', true, now(), now())");
      expect(await aufgabe()).toBe(true);
    });

    it('Tickets werden nie gelöscht; fertig nur mit Zeitpunkt', async () => {
      await ticket(pool, 'ABC-1', 'Fertig', '1 hour');
      await expect(pool.query('DELETE FROM wissen.ticket')).rejects.toThrow(/nie_loeschen/);
      await expect(pool.query("INSERT INTO wissen.ticket (schluessel, fertig) VALUES ('ABC-2', true)")).rejects.toThrow(/ticket_fertig_mit_zeitpunkt/);
      await expect(pool.query("INSERT INTO wissen.ticket (schluessel) VALUES ('abc')")).rejects.toThrow(/ticket_schluessel_form/);
    });
  });

  describe('Löschsperre und Regeln', () => {
    it('Ideen und Buchführung werden nie gelöscht, nur markiert', async () => {
      await idee(pool, 'a-offen');
      await expect(pool.query("DELETE FROM wissen.idee WHERE id = 'a-offen'")).rejects.toThrow(/nie_loeschen/);
      await expect(pool.query('DELETE FROM wissen._migration')).rejects.toThrow(/nie_loeschen/);
      await expect(
        pool.query("UPDATE wissen.idee SET geloescht_am = now() WHERE id = 'a-offen'"),
      ).rejects.toThrow(/idee_loeschmarke_vollstaendig/);
    });

    it('Meldungen werden nie gelöscht; Schlüssel eindeutig, Rumpf ein Objekt', async () => {
      const anlegen = (schluessel: string, rumpf: string) => pool.query('INSERT INTO wissen.meldung (schluessel, rumpf) VALUES ($1, $2)', [schluessel, rumpf]);
      await anlegen('idee-neu:a', '{}');
      await expect(pool.query('DELETE FROM wissen.meldung')).rejects.toThrow(/nie_loeschen/);
      await expect(anlegen('idee-neu:a', '{}')).rejects.toThrow(/meldung_schluessel_key/);
      await expect(anlegen('idee-neu:b', '[]')).rejects.toThrow(/meldung_rumpf_objekt/);
      await expect(anlegen('', '{}')).rejects.toThrow(/meldung_schluessel_laenge/);
      await expect(pool.query("INSERT INTO wissen.idee (id, pfad, titel, tickets) VALUES ('t', 'ideen/t.md', 'T', repeat('x', 501))")).rejects.toThrow(/idee_tickets_laenge/);
    });

    it('lehnt halbe oder unbekannte Entscheidungen und Links ohne https ab', async () => {
      await idee(pool, 'a');
      await expect(pool.query("UPDATE wissen.idee SET entscheidung = 'geplant'")).rejects.toThrow(/idee_entscheidung_vollstaendig/);
      await expect(pool.query('UPDATE wissen.idee SET entschieden_am = now()')).rejects.toThrow(/idee_entscheidung_vollstaendig/);
      await expect(pool.query("UPDATE wissen.idee SET entscheidung = 'quatsch', entschieden_am = now()")).rejects.toThrow(/idee_entscheidung_bekannt/);
      await expect(pool.query("UPDATE wissen.idee SET ticket_url = 'http://beispiel.atlassian.net/x'")).rejects.toThrow(/idee_ticket_url_form/);
      await expect(pool.query("UPDATE wissen.idee SET ticket_url = 'https://' || repeat('x', 2000)")).rejects.toThrow(/idee_ticket_url_form/);
    });

    it('lehnt die reservierte Kennung „erfassen“, ungültige Pfade und unbekannte Stände ab', async () => {
      await expect(idee(pool, 'erfassen')).rejects.toThrow(/idee_id_form/);
      await expect(idee(pool, 'Mit Leerzeichen')).rejects.toThrow(/idee_id_form/);
      await expect(idee(pool, 'a-status', { status: 'open' })).rejects.toThrow(/idee_status_bekannt/);
      await idee(pool, 'a-doppelt');
      await expect(pool.query("INSERT INTO wissen.idee (id, pfad, titel, status) VALUES ('b-doppelt', 'ideen/a-doppelt.md', 'x', 'offen')")).rejects.toThrow(/idee_pfad_lebend/);
      await expect(pool.query("INSERT INTO wissen.idee (id, pfad, titel, status) VALUES ('c-pfad', '../geheim.md', 'x', 'offen')")).rejects.toThrow(/idee_pfad_form/);
    });
  });

  describe('Seiten des Kerns', () => {
    async function seiteAls(rolle: Rolle, url: string): Promise<{ status: number; html: string }> {
      const zugang: Zugang = { angemeldet: true, rolle, zweiterFaktorAktiv: true, benutzerId: KONTO };
      const app = buildApp({ nodeEnv: 'test' }, { pool, leser: instanz.leser, jetzt: () => new Date(), sitzungLesen: MIT_FAKTOR, zugangLesen: () => Promise.resolve(zugang) });
      try {
        await app.ready();
        const antwort = await app.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
        return { status: antwort.statusCode, html: antwort.body };
      } finally {
        await app.close();
      }
    }

    beforeEach(async () => {
      await idee(pool, 'a-offen', { titel: 'Suche <b>besser</b> machen', beschreibung: '## Nutzen\n* <script>x</script>' });
    });

    it('der Betriebs-Admin sieht die Liste mit Knopf „Idee erfassen“, alles maskiert', async () => {
      const { status, html } = await seiteAls('betriebs_admin', '/module/wissen');
      expect(status).toBe(200);
      expect(html).toContain('Suche &lt;b&gt;besser&lt;/b&gt; machen');
      expect(html).not.toContain('<b>besser</b>');
      expect(html).toContain('Idee erfassen');
    });

    it('die Detailseite zeigt Stand, Beschreibung und die Entscheidungskarte mit vier Optionen', async () => {
      const { status, html } = await seiteAls('betriebs_admin', '/module/wissen/a-offen');
      expect(status).toBe(200);
      expect(html).toContain('Nicht ausgereift – zur Überarbeitung');
      expect(html).toContain('Verwerfen');
      expect(html).toContain('Planen');
      expect(html).toContain('Erledigt – ist umgesetzt');
      expect(html).not.toContain('<script>x</script>');
    });

    it('die Liste filtert nach Stand und Bereich', async () => {
      await idee(pool, 'b-geplant', { titel: 'Geplante Sache', status: 'geplant', bereich: 'betrieb' });
      const nachStand = await seiteAls('betriebs_admin', '/module/wissen?f_stand=Geplant');
      expect(nachStand.html).toContain('Filtern');
      expect(nachStand.html).toContain('Geplante Sache');
      expect(nachStand.html).not.toContain('Suche &lt;b&gt;');
      const nachBereich = await seiteAls('betriebs_admin', '/module/wissen?f_bereich=Technik');
      expect(nachBereich.html).toContain('Suche &lt;b&gt;');
      expect(nachBereich.html).not.toContain('Geplante Sache');
    });

    it('„Ticket erzeugen“ steht nur an geplanten Ideen, solange das Modul Tickets die Fähigkeit anbietet', async () => {
      await idee(pool, 'b-geplant', { status: 'geplant' });
      expect((await seiteAls('betriebs_admin', '/module/wissen/b-geplant')).html).not.toContain('Ticket erzeugen');
      await ticketsModulEinspielen();
      try {
        expect((await seiteAls('betriebs_admin', '/module/wissen/b-geplant')).html).toContain('Ticket erzeugen');
        expect((await seiteAls('betriebs_admin', '/module/wissen/a-offen')).html).not.toContain('Ticket erzeugen');
        expect((await seiteAls('betrieb_mitarbeiter', '/module/wissen/b-geplant')).html).not.toContain('Ticket erzeugen');
      } finally {
        await pool.query("UPDATE cockpit.modul SET aktiv = false, aktiv_seit = NULL WHERE kennung = 'tickets' AND aktiv");
      }
    });

    it('die Detailseite verlinkt das übertragene Ticket in neuem Tab', async () => {
      await idee(pool, 'b-geplant', { status: 'geplant', ticketUrl: 'https://beispiel.atlassian.net/browse/ABC-9' });
      const { html } = await seiteAls('betriebs_admin', '/module/wissen/b-geplant');
      expect(html).toContain('href="https://beispiel.atlassian.net/browse/ABC-9"');
      expect(html).toContain('noopener noreferrer');
    });

    it('ein Mitarbeiter ohne eigene Rolle sieht die Ideen, aber weder Erfassen noch Entscheiden', async () => {
      const liste = await seiteAls('betrieb_mitarbeiter', '/module/wissen');
      expect(liste.status).toBe(200);
      expect(liste.html).toContain('Suche &lt;b&gt;besser&lt;/b&gt; machen');
      expect(liste.html).not.toContain('Idee erfassen');
      const detail = await seiteAls('betrieb_mitarbeiter', '/module/wissen/a-offen');
      expect(detail.status).toBe(200);
      expect(detail.html).not.toContain('Nicht ausgereift – zur Überarbeitung');
    });
  });

  describe('Demo-Daten', () => {
    it('lassen sich einspielen und erscheinen in der View', async () => {
      await pool.query(readFileSync(DEMO_DATEI, 'utf8'));
      const stände = (await zeilen()).map((zeile) => zeile.stand);
      expect(stände.length).toBeGreaterThanOrEqual(5);
      expect((await pool.query('SELECT 1 FROM wissen.v_modul_wissen_idee WHERE tickets IS NOT NULL')).rowCount).toBeGreaterThan(0);
      expect(new Set(stände)).toEqual(new Set(['Offen', 'Nicht ausgereift', 'Geplant', 'Umgesetzt?', 'Verworfen', 'Erledigt']));
    });
  });
});
