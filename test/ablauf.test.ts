/**
 * Die ganze n8n-Vorlage gegen eine echte PostgreSQL, mit nachgestelltem Forgejo und Cockpit: der Ticketschlüssel landet im
 * Repo, und Teilfehler (Abruf der Aufträge, Datenbank beim Speichern) schreiben oder quittieren nichts Falsches.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { frontmatterLesen } from '../vorlagen/abgleich.js';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';
import { antwort, forgejo, uebernehmenUndLoeschen, type Zweige } from './forgejo.js';
import { ideenLeeren } from './hilfen.js';
import { instanzAnlegen, type Instanz } from './instanz.js';
import { ausfuehren, type Anfrage, type Antwort, type Fehlerform, type Workflow } from './n8n.js';
import { paketLesen } from './paket.js';

const workflow = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;

/** Die Vorlage mit anderen Werten im Knoten „Einstellungen“. */
function mitEinstellungen(werte: Record<string, string>): Workflow {
  const kopie = structuredClone(workflow);
  const knoten = kopie.nodes.find((k) => k.name === 'Einstellungen');
  const felder = (knoten?.parameters.assignments as { assignments: { name: string; value: string }[] }).assignments;
  for (const [name, value] of Object.entries(werte)) {
    const feld = felder.find((f) => f.name === name);
    if (feld === undefined) throw new Error(`Einstellung ${name} fehlt`);
    feld.value = value;
  }
  return kopie;
}

describe.skipIf(!testDatenbankUrl)('Ablauf der Vorlage wissen-sync', () => {
  let instanz: Instanz;
  let pool: pg.Pool;
  let agent: pg.Pool;
  let entscheidungen: () => Antwort;
  let commitAbgelehnt: boolean;
  let antwortVerloren: boolean;
  let vorDemSchreiben: (() => void) | undefined;
  let dateien: Map<string, string>;
  let zweige: Zweige;
  /** Antwort von Forgejo statt der nachgestellten; `undefined` = die nachgestellte. */
  let forgejoStatt: ((anfrage: Anfrage) => Antwort | undefined) | undefined;
  let erfassungen: unknown[];
  let auftraege: () => Antwort;
  let anfragen: Anfrage[];
  let wirftGanz: string | undefined;
  let fehlerform: Fehlerform | undefined;
  /** Antwort des Cockpits auf `POST /intern/ereignis`. */
  let ereignisAntwort: (anfrage: Anfrage) => Antwort;
  /** Antwort von Jira auf die Sammelabfrage. */
  let jira: (anfrage: Anfrage) => Antwort;
  let sqlFehler: ((query: string, parameter: unknown[]) => boolean) | undefined;

  function http(anfrage: Anfrage): Promise<Antwort> {
    anfragen.push(anfrage);
    const pfad = anfrage.url.pathname;
    return Promise.resolve().then(() => {
      if (anfrage.url.hostname === 'forgejo.example') {
        const statt = forgejoStatt?.(anfrage);
        if (statt !== undefined) return statt;
        if (anfrage.methode !== 'POST') return forgejo(dateien, anfrage, zweige);
        if (commitAbgelehnt) return antwort({}, 409);
        vorDemSchreiben?.();
        const geschrieben = forgejo(dateien, anfrage, zweige);
        // Der Commit ist im Repo, die Antwort kommt nicht an.
        return antwortVerloren ? antwort({}, 502) : geschrieben;
      }
      if (anfrage.url.hostname === 'api.atlassian.com') return jira(anfrage);
      if (pfad === '/intern/vorgaenge/erfassungen') return antwort({ erfassungen });
      if (pfad === '/intern/vorgaenge/entscheidungen') return entscheidungen();
      if (pfad === '/intern/vorgaenge/auftraege') return auftraege();
      return pfad === '/intern/ereignis' ? ereignisAntwort(anfrage) : antwort({ id: '1' });
    });
  }

  async function sql(query: string, parameter: unknown[]): Promise<Record<string, unknown>[]> {
    if (sqlFehler?.(query, parameter) === true) throw new Error('permission denied for table idee');
    return (await agent.query<Record<string, unknown>>(query, parameter)).rows;
  }

  const lauf = (vorlage = workflow): Promise<Set<string>> =>
    ausfuehren(vorlage, { http, sql, lauf: '1', wirftGanz, fehlerform });
  const gesendet = (teil: string): Anfrage[] => anfragen.filter((a) => a.url.pathname.includes(teil));

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    expect(await instanz.installieren(paketLesen())).toEqual({ ok: true });
    agent = await instanz.agentZugang();
  });

  beforeEach(async () => {
    await ideenLeeren(pool);
    entscheidungen = () => antwort({ entscheidungen: [] });
    commitAbgelehnt = false;
    antwortVerloren = false;
    vorDemSchreiben = undefined;
    zweige = new Map();
    forgejoStatt = undefined;
    dateien = new Map([['ideen/suche.md', '---\ntitle: Suche\nstatus: planned\n---\n\nText.\n']]);
    erfassungen = [];
    anfragen = [];
    wirftGanz = undefined;
    fehlerform = undefined;
    sqlFehler = undefined;
    jira = () => antwort({}, 500);
    ereignisAntwort = () => antwort({ id: '1' }, 201);
    auftraege = () =>
      antwort({ auftraege: [{ id: '7', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url: 'https://beispiel.atlassian.net/browse/ABC-7', erledigt_am: '2026-12-24T09:00:00.000Z' }] });
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  const neueErfassung = { id: '3', werte: { titel: 'Neu', bereich: 'Technik' }, von: { id: 'konto-1', name: 'Anna' }, am: '2026-12-24T09:00:00.000Z' };

  it('trägt den Schlüssel im zweiten Lauf ein (erst abgleichen), dann nichts mehr', async () => {
    await lauf();
    expect(gesendet('/intern/vorgaenge/auftraege').map((a) => a.url.search)).toEqual(['?von=wissen']);
    expect(gesendet('/repos/').filter((a) => a.methode === 'POST')).toEqual([]);
    await lauf();
    expect(frontmatterLesen(dateien.get('ideen/suche.md') ?? '').daten).toEqual({ title: 'Suche', status: 'planned', tickets: ['ABC-7'] });
    anfragen = [];
    await lauf();
    expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
  });

  it.each([
    ['HTTP 500', (): Antwort => antwort({}, 500), /Aufträge lesen \(HTTP 500\)/],
    ['unerwartete Antwort', (): Antwort => antwort({ fehler: 'x' }), /Aufträge lesen \(HTTP 200\)/],
    [
      'keine Verbindung',
      (): Antwort => {
        throw new Error('ECONNREFUSED');
      },
      /Aufträge lesen \(keine Antwort\)/,
    ],
  ])('Aufträge nicht lesbar (%s): der Abgleich läuft durch, dann endet der Lauf als gestört', async (_, kaputt, meldung) => {
    auftraege = kaputt;
    erfassungen = [neueErfassung];
    await expect(lauf()).rejects.toThrow(meldung);
    expect(dateien.has('ideen/neu.md')).toBe(true);
    expect((await pool.query('SELECT id FROM wissen.idee')).rowCount).toBe(2);
    expect(gesendet('/uebernommen')).toHaveLength(1);
    expect(gesendet('/intern/ereignis')).toHaveLength(1);
  });

  it('„Idee speichern“ scheitert als Ganzes: nichts quittiert, nichts gemeldet, der Lauf endet als gestört', async () => {
    erfassungen = [neueErfassung];
    wirftGanz = 'Idee speichern';
    await expect(lauf()).rejects.toThrow(/Idee speichern/);
    expect((await pool.query('SELECT id FROM wissen.idee')).rowCount).toBe(0);
    expect(gesendet('/uebernommen')).toEqual([]);
    expect(gesendet('/intern/ereignis')).toEqual([]);
  });

  const FEHLERFORMEN: [Fehlerform][] = [['mitItem'], ['nurError']];

  it.each(FEHLERFORMEN)('„Idee speichern“ scheitert an der Datenbank (Fehler von n8n: %s): der Lauf endet als gestört, der nächste holt Quittung und Meldung nach', async (form) => {
    fehlerform = form;
    erfassungen = [neueErfassung];
    sqlFehler = (query) => query.includes('INSERT INTO wissen.idee');
    await expect(lauf()).rejects.toThrow(/Idee speichern/);
    expect(dateien.has('ideen/neu.md')).toBe(true);
    expect(gesendet('/uebernommen')).toEqual([]);
    expect(gesendet('/intern/ereignis')).toEqual([]);

    sqlFehler = undefined;
    anfragen = [];
    await lauf();
    expect(gesendet('/repos/').filter((a) => a.methode === 'POST')).toEqual([]);
    expect(gesendet('/uebernommen')).toHaveLength(1);
    expect(gesendet('/intern/ereignis').map((a) => a.rumpf)).toEqual([expect.stringContaining('wissen.idee-neu')]);
  });

  it.each(FEHLERFORMEN)('scheitert nur eine von zwei Ideen (Fehler von n8n: %s), wird die andere fertig und gemeldet, bevor der Lauf als gestört endet', async (form) => {
    fehlerform = form;
    erfassungen = [neueErfassung, { ...neueErfassung, id: '4', werte: { titel: 'Kaputt', bereich: 'Technik' } }];
    sqlFehler = (query, parameter) => query.includes('INSERT INTO wissen.idee') && Buffer.from(String(parameter[0]), 'base64').toString('utf8').includes('Kaputt');
    await expect(lauf()).rejects.toThrow(/Idee speichern/);
    expect(gesendet('/uebernommen').map((a) => a.url.pathname)).toEqual(['/intern/vorgaenge/erfassungen/3/uebernommen']);
    expect(gesendet('/intern/ereignis')).toHaveLength(1);
  });

  describe('Meldungen', () => {
    const meldungen = async (): Promise<Record<string, unknown>[]> =>
      (await pool.query<Record<string, unknown>>('SELECT schluessel, versuche, gesendet_am IS NOT NULL AS gesendet FROM wissen.meldung ORDER BY id')).rows;
    const zaehlen = async (vorlage = workflow): Promise<number> => {
      anfragen = [];
      await lauf(vorlage);
      return gesendet('/intern/ereignis').length;
    };
    const keineAntwort = (): Antwort => {
      throw new Error('ECONNREFUSED');
    };

    beforeEach(() => {
      auftraege = () => antwort({ auftraege: [] });
      erfassungen = [neueErfassung];
    });

    it.each([['HTTP 500', () => antwort({}, 500)], ['HTTP 422', () => antwort({}, 422)], ['keine Antwort', keineAntwort]])(
      '%s: der nächste Lauf sendet sie erneut, auch ohne neue Änderung, nach Erfolg nie wieder',
      async (_, kaputt) => {
        ereignisAntwort = kaputt;
        expect(await zaehlen()).toBe(1);
        erfassungen = [];
        expect(await meldungen()).toEqual([{ schluessel: 'idee-neu:neu', versuche: 1, gesendet: false }]);
        ereignisAntwort = () => antwort({ id: '1' }, 201);
        expect(await zaehlen()).toBe(1);
        expect(await meldungen()).toEqual([{ schluessel: 'idee-neu:neu', versuche: 1, gesendet: true }]);
        expect(await zaehlen()).toBe(0);
      },
    );

    it('nach dem 10. Versuch bleibt sie liegen, mit Hinweis im Lauf', async () => {
      const protokoll = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        ereignisAntwort = () => antwort({}, 500);
        for (let i = 0; i < 10; i += 1) expect(await zaehlen()).toBe(1);
        expect(protokoll).not.toHaveBeenCalled();
        ereignisAntwort = () => antwort({ id: '1' }, 201);
        expect(await zaehlen()).toBe(0);
        expect(protokoll.mock.calls.flat()).toEqual([expect.stringContaining('idee-neu:neu')]);
        expect(await meldungen()).toEqual([{ schluessel: 'idee-neu:neu', versuche: 10, gesendet: false }]);
      } finally {
        protokoll.mockRestore();
      }
    });

    it.each(FEHLERFORMEN)('eine Idee, die sich nie speichern lässt (Fehler von n8n: %s), hält ältere Meldungen nicht auf', async (form) => {
      fehlerform = form;
      ereignisAntwort = keineAntwort;
      await lauf();
      ereignisAntwort = () => antwort({ id: '1' }, 201);
      erfassungen = [];
      dateien.set('ideen/kaputt.md', '---\ntitle: Kaputt\nstatus: open\n---\n');
      sqlFehler = (query, parameter) => query.includes('INSERT INTO wissen.idee') && Buffer.from(String(parameter[0]), 'base64').toString('utf8').includes('Kaputt');
      anfragen = [];
      await expect(lauf()).rejects.toThrow(/Idee speichern.*diese Idee weder quittiert noch gemeldet/);
      expect(gesendet('/intern/ereignis')).toHaveLength(1);
      expect(await meldungen()).toEqual([{ schluessel: 'idee-neu:neu', versuche: 1, gesendet: true }]);
    });

    it.each([[401], [403]])('%i (Token): alles andere läuft durch, der Lauf endet rot, es zählt nicht als Versuch', async (status) => {
      ereignisAntwort = () => antwort({ fehler: 'GEHEIMER-GRUND' }, status);
      const rot = `Error: wissen-sync gestört: Melden ans Cockpit (HTTP ${String(status)}), der übrige Abgleich ist gelaufen`;
      expect(await lauf().then(() => '', String)).toBe(rot);
      expect(gesendet('/uebernommen')).toHaveLength(1);
      expect((await pool.query("SELECT 1 FROM wissen.idee WHERE id = 'neu'")).rowCount).toBe(1);
      for (let i = 0; i < 11; i += 1) expect(await lauf().then(() => '', String)).toBe(rot);
      ereignisAntwort = () => antwort({ id: '1' }, 201);
      expect(await zaehlen()).toBe(1);
      expect(await meldungen()).toEqual([{ schluessel: 'idee-neu:neu', versuche: 0, gesendet: true }]);
    });

    it('401 verdeckt keine andere Störung', async () => {
      ereignisAntwort = () => antwort({}, 401);
      auftraege = () => antwort({}, 500);
      await expect(lauf()).rejects.toThrow(/Aufträge lesen/);
      auftraege = () => antwort({ auftraege: [] });
      erfassungen = [{ ...neueErfassung, id: '4', werte: { titel: 'Zweite', bereich: 'Technik' } }];
      forgejoStatt = (a) => (a.methode === 'POST' ? antwort({}, 403) : undefined);
      await expect(lauf()).rejects.toThrow(/Schreiben ins Repo/);
      forgejoStatt = undefined;
      sqlFehler = (query) => query.includes('INSERT INTO wissen.idee');
      await expect(lauf()).rejects.toThrow(/Idee speichern/);
    });

    it('jede Meldung für sich: eine abgelehnte hält die andere nicht auf', async () => {
      erfassungen = [neueErfassung, { ...neueErfassung, id: '4', werte: { titel: 'Zweite', bereich: 'Technik' } }];
      ereignisAntwort = (a) => antwort({}, a.rumpf?.includes('Zweite') === true ? 422 : 201);
      expect(await zaehlen()).toBe(2);
      expect((await meldungen()).map((m) => [m.schluessel, m.gesendet, m.versuche])).toEqual([['idee-neu:neu', true, 0], ['idee-neu:zweite', false, 1]]);
    });

    it('gesendet wird erst, wenn alles gespeichert ist', async () => {
      dateien.set('ideen/andere.md', '---\ntitle: Andere\nstatus: open\n---\n');
      let ideenBeimSenden: Promise<number | null> | undefined;
      ereignisAntwort = () => {
        ideenBeimSenden ??= pool.query('SELECT 1 FROM wissen.idee').then((r) => r.rowCount);
        return antwort({ id: '1' }, 201);
      };
      await lauf();
      expect(await ideenBeimSenden).toBe(3);
    });

    it('auch wenn das Schreiben ins Repo dauerhaft scheitert, gehen offene Meldungen hinaus, bevor der Lauf rot endet', async () => {
      ereignisAntwort = keineAntwort;
      await lauf();
      ereignisAntwort = () => antwort({ id: '1' }, 201);
      erfassungen = [{ ...neueErfassung, id: '4', werte: { titel: 'Zweite', bereich: 'Technik' } }];
      forgejoStatt = (a) => (a.methode === 'POST' ? antwort({}, 403) : undefined);
      anfragen = [];
      await expect(lauf()).rejects.toThrow(/Schreiben ins Repo/);
      expect(gesendet('/intern/ereignis')).toHaveLength(1);
    });

    describe('Branch steht zu lange', () => {
      const BRANCH = 'chat/cockpit-ideen';
      const ueberBranch = mitEinstellungen({ schreiben: 'branch' });
      const steht = (id: string, minuten: number, versatz = 'Z'): void => {
        const am = new Date(Date.now() - minuten * 60_000 + (versatz === 'Z' ? 0 : 7_200_000)).toISOString().replace(/\.\d+Z$/, versatz);
        zweige.set(BRANCH, { commit: { id: id.repeat(40), timestamp: am }, basis: new Map(), geaendert: new Map() });
      };

      beforeEach(() => {
        erfassungen = [];
      });

      it('älter als 30 Minuten: genau eine Meldung je Branch-Stand', async () => {
        steht('a', 29);
        expect(await zaehlen(ueberBranch)).toBe(0);
        steht('a', 31, '+02:00');
        expect(await zaehlen(ueberBranch)).toBe(1);
        const { schluessel, daten, ...rest } = JSON.parse(gesendet('/intern/ereignis')[0]?.rumpf ?? '') as { schluessel: string; daten: { titel: string } };
        expect([schluessel, Object.keys(daten), rest]).toEqual(['wissen.speichern-haengt', ['titel'], {}]);
        expect(await zaehlen(ueberBranch)).toBe(0);
        steht('b', 45);
        expect(await zaehlen(ueberBranch)).toBe(1);
        expect((await meldungen()).map((m) => m.schluessel)).toEqual(['a', 'b'].map((id) => `speichern-haengt:${id.repeat(40)}`));
        expect((await pool.query('SELECT id FROM wissen.idee')).rows).toEqual([{ id: 'suche' }]);
      });

      it('nur im Weg branch', async () => {
        steht('a', 60);
        expect(await zaehlen()).toBe(0);
        expect(await zaehlen(mitEinstellungen({ schreiben: 'aus' }))).toBe(0);
      });

      it('unlesbarer Zeitpunkt: keine Meldung, ein Hinweis, der Lauf geht weiter', async () => {
        const protokoll = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        try {
          zweige.set(BRANCH, { commit: { id: 'a'.repeat(40), timestamp: 'gestern' }, basis: new Map(), geaendert: new Map() });
          expect(await zaehlen(ueberBranch)).toBe(0);
          expect(protokoll.mock.calls.flat()).toEqual([expect.stringContaining('nicht lesbar')]);
        } finally {
          protokoll.mockRestore();
        }
      });
    });
  });

  it('„Ideen lesen“ scheitert als Ganzes: der Lauf endet, bevor etwas geschrieben wird', async () => {
    erfassungen = [neueErfassung];
    wirftGanz = 'Ideen lesen';
    await expect(lauf()).rejects.toThrow(/Ideen lesen/);
    expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
  });

  describe('Entscheidungen und Ticket-Links im Fachschema', () => {
    const AM = '2026-12-24T08:00:00.000Z';
    const eintrag = (wert: string, id = 'suche', am = AM): Record<string, unknown> => ({ id, wert, von: 'Erika Beispiel', am, begruendung: null });
    const gilt = (...liste: Record<string, unknown>[]): void => {
      entscheidungen = () => antwort({ entscheidungen: liste });
    };
    const zeile = async (): Promise<Record<string, unknown>> =>
      (await pool.query<Record<string, unknown>>("SELECT status, stand, ticket, aktualisiert_am FROM wissen.v_modul_wissen_idee WHERE id = 'suche'")).rows[0] ?? {};
    const spalten = async (): Promise<Record<string, unknown>> =>
      (await pool.query<Record<string, unknown>>("SELECT entscheidung, entschieden_am, ticket_url, aktualisiert_am FROM wissen.idee WHERE id = 'suche'")).rows[0] ?? {};

    beforeEach(async () => {
      dateien.set('ideen/suche.md', '---\ntitle: Suche\nstatus: open\n---\n\nText.\n');
      auftraege = () => antwort({ auftraege: [] });
      await lauf();
      await pool.query("UPDATE wissen.idee SET aktualisiert_am = '2026-12-01T00:00:00Z'");
    });

    it('steht auch dann in der Liste, wenn der Commit ins Repo scheitert', async () => {
      gilt(eintrag('verworfen'));
      commitAbgelehnt = true;
      await lauf();
      expect(dateien.get('ideen/suche.md')).toContain('status: open');
      expect(await zeile()).toMatchObject({ stand: 'Verworfen', aktualisiert_am: new Date(AM) });
    });

    it('das Übertragen ins Repo macht die Zeile nicht jünger als die Entscheidung', async () => {
      gilt(eintrag('nicht_ausgereift'));
      await lauf();
      expect(dateien.get('ideen/suche.md')).toContain('status: immature');
      expect(await zeile()).toMatchObject({ status: 'gelb', stand: 'Nicht ausgereift', aktualisiert_am: new Date(AM) });
      const vorher = await spalten();
      anfragen = [];
      await lauf();
      expect(await spalten()).toEqual(vorher);
      expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
    });

    it('steht bei einem Konflikt in der Liste, ohne dass das Repo geschrieben wird', async () => {
      dateien.set('ideen/suche.md', '---\ntitle: Suche\nstatus: open\n---\n\nVon Hand geändert.\n');
      gilt(eintrag('geplant'));
      anfragen = [];
      await lauf();
      expect(gesendet('/repos/').filter((a) => a.methode === 'POST')).toEqual([]);
      expect(gesendet('/intern/ereignis').map((a) => a.rumpf)).toEqual([expect.stringContaining('wissen.konflikt')]);
      expect(await zeile()).toMatchObject({ stand: 'Geplant' });
    });

    it('eine zurückgenommene wird geleert, eine unlesbare Liste ändert nichts', async () => {
      gilt(eintrag('verworfen'));
      commitAbgelehnt = true;
      await lauf();
      const vorher = await spalten();
      entscheidungen = () => antwort({}, 500);
      await expect(lauf()).rejects.toThrow(/HTTP 500/);
      entscheidungen = () => antwort({ fehler: 'x' });
      await expect(lauf()).rejects.toThrow(/Entscheidungen lesen/);
      expect(await spalten()).toEqual(vorher);
      gilt();
      await lauf();
      expect(await spalten()).toMatchObject({ entscheidung: null, entschieden_am: null, aktualisiert_am: vorher.aktualisiert_am });
      expect(await zeile()).toMatchObject({ stand: 'Offen' });
    });

    it.each([
      ['mehr als eine Minute jünger als der letzte Eintrag', '2026-12-24T07:58:59.999Z', null],
      ['genau eine Minute jünger', '2026-12-24T07:59:00.000Z', 'geplant'],
      ['älter', '2026-12-25T00:00:00.000Z', 'geplant'],
    ])('volle Liste (500): eine fehlende, %s', async (_, letzte, erwartet) => {
      gilt(eintrag('geplant'));
      await lauf();
      gilt(...Array.from({ length: 500 }, (__, i) => eintrag('geplant', `andere-${String(i)}`, letzte)));
      await lauf();
      expect((await spalten()).entscheidung).toBe(erwartet);
    });

    it('setzt den Ticket-Link und lässt ihn stehen, wenn die Aufträge fehlen oder nicht lesbar sind', async () => {
      const url = 'https://beispiel.atlassian.net/browse/ABC-7';
      const erledigt = { id: '7', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url, erledigt_am: AM };
      commitAbgelehnt = true;
      const vorher = await spalten();
      auftraege = () => antwort({ auftraege: [erledigt] });
      await lauf();
      expect(await spalten()).toMatchObject({ ticket_url: url, aktualisiert_am: vorher.aktualisiert_am });
      auftraege = () => antwort({}, 500);
      await expect(lauf()).rejects.toThrow(/Aufträge lesen/);
      auftraege = () => antwort({ auftraege: [] });
      await lauf();
      expect((await zeile()).ticket).toBe(url);
    });

    it('erfasst und im selben Lauf schon entschieden: die neue Zeile trägt die Entscheidung', async () => {
      erfassungen = [neueErfassung];
      gilt(eintrag('geplant', 'neu'));
      await lauf();
      const neu = await pool.query("SELECT status, stand FROM wissen.v_modul_wissen_idee WHERE id = 'neu'");
      expect(neu.rows).toEqual([{ status: 'gruen', stand: 'Geplant' }]);
      await lauf();
      expect(dateien.get('ideen/neu.md')).toContain('status: planned');
    });

    describe('der Commit steht im Repo, die Zeile noch nicht', () => {
      const STOERUNGEN: [string, () => void, () => void][] = [
        [
          'die Antwort von Forgejo ging verloren',
          () => {
            antwortVerloren = true;
          },
          () => {
            antwortVerloren = false;
          },
        ],
        [
          '„Idee speichern“ scheitert',
          () => {
            sqlFehler = (query) => query.includes('INSERT INTO wissen.idee');
          },
          () => {
            sqlFehler = undefined;
          },
        ],
      ];
      const scheitern = async (stoeren: () => void, beheben: () => void): Promise<void> => {
        gilt(eintrag('nicht_ausgereift'));
        stoeren();
        await lauf().catch(() => undefined);
        expect(dateien.get('ideen/suche.md')).toContain('status: immature');
        beheben();
      };

      it.each(STOERUNGEN)('%s: der nächste Lauf zieht nach, ohne die Zeile jünger als die Entscheidung zu machen', async (_, stoeren, beheben) => {
        await scheitern(stoeren, beheben);
        await lauf();
        expect(await zeile()).toMatchObject({ stand: 'Nicht ausgereift', aktualisiert_am: new Date(AM) });
        expect((await pool.query("SELECT status FROM wissen.idee WHERE id = 'suche'")).rows).toEqual([{ status: 'nicht_ausgereift' }]);
      });

      it.each(STOERUNGEN)('%s: der Ersteller erfährt trotzdem von „Nicht ausgereift“, genau einmal', async (_, stoeren, beheben) => {
        await pool.query("UPDATE wissen.idee SET erstellt_von_konto = 'konto-1'");
        await scheitern(stoeren, beheben);
        await lauf();
        await lauf();
        expect(gesendet('/intern/ereignis').map((a) => a.rumpf)).toEqual([expect.stringContaining('wissen.idee-zurueck')]);
      });

      it.each(STOERUNGEN)('%s und ein Mensch hat inzwischen den Text überarbeitet: die Zeile wird jünger', async (_, stoeren, beheben) => {
        await scheitern(stoeren, beheben);
        dateien.set('ideen/suche.md', (dateien.get('ideen/suche.md') ?? '').replace('Text.', 'Überarbeitet.'));
        await lauf();
        expect((await zeile()).aktualisiert_am).not.toEqual(new Date(AM));
      });
    });

    it('ein Mensch ändert die Datei zwischen Lesen und Schreiben: seine Änderung bleibt, der nächste Lauf meldet den Konflikt', async () => {
      gilt(eintrag('nicht_ausgereift'));
      const vonHand = '---\ntitle: Suche\nstatus: open\n---\n\nGleichzeitig geändert.\n';
      vorDemSchreiben = () => dateien.set('ideen/suche.md', vonHand);
      await lauf();
      expect(dateien.get('ideen/suche.md')).toBe(vonHand);
      vorDemSchreiben = undefined;
      anfragen = [];
      await lauf();
      expect(dateien.get('ideen/suche.md')).toBe(vonHand);
      expect(gesendet('/intern/ereignis').map((a) => a.rumpf)).toEqual([expect.stringContaining('wissen.konflikt')]);
      // Überarbeitet: wieder eine Aufgabe unter „Freigaben“.
      expect((await zeile()).aktualisiert_am).not.toEqual(new Date(AM));
    });

    describe('Konfliktmarke allein', () => {
      const OFFEN = '---\ntitle: Suche\nstatus: open\n---\n\nText.\n';
      const marke = async (): Promise<unknown> => (await pool.query<{ konflikt: string | null }>("SELECT konflikt FROM wissen.idee WHERE id = 'suche'")).rows[0]?.konflikt;
      const stehtSeit = new Date('2026-12-24T08:00:00.000Z');
      const konflikt = async (inhalt: string): Promise<void> => {
        dateien.set('ideen/suche.md', inhalt);
        gilt(eintrag('nicht_ausgereift'));
        await lauf();
        expect(await marke()).not.toBeNull();
      };

      it('setzen und auflösen ohne sichtbare Änderung lässt die Zeile so alt wie die Entscheidung', async () => {
        await konflikt(OFFEN.replace('status: open', 'status: open\ntags: [neu]'));
        expect((await zeile()).aktualisiert_am).toEqual(stehtSeit);
        // Auflösen: nur den Status in der Datei angleichen.
        dateien.set('ideen/suche.md', OFFEN.replace('status: open', 'status: immature'));
        await lauf();
        expect(await marke()).toBeNull();
        expect((await zeile()).aktualisiert_am).toEqual(stehtSeit);
      });

      it('mit überarbeitetem Text wird die Zeile jünger, beim Setzen wie beim Auflösen', async () => {
        await konflikt(OFFEN.replace('Text.', 'Überarbeitet.'));
        expect((await zeile()).aktualisiert_am).not.toEqual(stehtSeit);
        await pool.query("UPDATE wissen.idee SET aktualisiert_am = '2026-12-01T00:00:00Z' WHERE id = 'suche'");
        dateien.set('ideen/suche.md', OFFEN.replace('status: open', 'status: immature').replace('Text.', 'Überarbeitet.'));
        await lauf();
        expect(await marke()).toBeNull();
        expect((await zeile()).aktualisiert_am).not.toEqual(stehtSeit);
      });
    });
  });

  describe('Schreibweg', () => {
    const BRANCH = 'chat/cockpit-ideen';
    const OFFEN = '---\ntitle: Suche\nstatus: open\n---\n\nText.\n';
    const AM = '2026-12-24T08:00:00.000Z';
    const SPAETER = '2026-12-24T09:30:00.000Z';
    const ueberBranch = mitEinstellungen({ schreiben: 'branch' });
    const nurLesen = mitEinstellungen({ schreiben: 'aus' });

    const gilt = (...liste: { wert: string; id?: string; am?: string; begruendung?: string }[]): void => {
      entscheidungen = () => antwort({ entscheidungen: liste.map((e) => ({ id: 'suche', von: 'Erika Beispiel', am: AM, begruendung: null, ...e })) });
    };
    const insRepo = (): Anfrage[] => gesendet('/repos/').filter((a) => a.methode === 'POST');
    const gemeldet = (): string[] =>
      gesendet('/intern/ereignis').map((a) => (JSON.parse(a.rumpf ?? '') as { schluessel: string }).schluessel);
    const zeile = async (id = 'suche'): Promise<Record<string, unknown> | undefined> =>
      (await pool.query<Record<string, unknown>>('SELECT status, entscheidung, verlauf, konflikt, aktualisiert_am FROM wissen.idee WHERE id = $1', [id])).rows[0];
    const uebernehmen = (): boolean => uebernehmenUndLoeschen(dateien, zweige, BRANCH);
    const nichtsMehr = async (): Promise<void> => {
      anfragen = [];
      await lauf(ueberBranch);
      expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
    };

    beforeEach(async () => {
      dateien.set('ideen/suche.md', OFFEN);
      auftraege = () => antwort({ auftraege: [] });
      await lauf();
      await pool.query("UPDATE wissen.idee SET aktualisiert_am = '2026-12-01T00:00:00Z', erstellt_von_konto = 'konto-1'");
      anfragen = [];
    });

    it('branch: ein Commit mit allen Dateien; Zeile, Quittung und Meldung erst, wenn er auf dem Hauptzweig steht', async () => {
      erfassungen = [neueErfassung];
      gilt({ wert: 'geplant' });
      await lauf(ueberBranch);
      expect(insRepo()).toHaveLength(1);
      expect(JSON.parse(insRepo()[0]?.rumpf ?? '')).toMatchObject({
        branch: 'main',
        new_branch: BRANCH,
        message: expect.stringMatching(/^wissen\(ideen\): 2 Änderungen aus dem Cockpit übernommen\n\nWarum: [^\n]+$/) as string,
        files: [
          { operation: 'create', path: 'ideen/neu.md' },
          { operation: 'update', path: 'ideen/suche.md' },
        ],
      });
      expect(dateien.get('ideen/suche.md')).toBe(OFFEN);
      expect(await zeile()).toMatchObject({ status: 'offen', entscheidung: 'geplant', verlauf: null });
      expect(await zeile('neu')).toBeUndefined();
      expect([gesendet('/uebernommen'), gemeldet()]).toEqual([[], []]);

      // Der Branch steht noch: nichts ins Repo, Entscheidungen weiter in die Liste, Änderungen aus dem Repo weiter in die Zeile.
      anfragen = [];
      dateien.set('ideen/andere.md', OFFEN.replace('Suche', 'Andere'));
      gilt({ wert: 'verworfen', am: SPAETER });
      await lauf(ueberBranch);
      expect(insRepo()).toEqual([]);
      expect(await zeile()).toMatchObject({ status: 'offen', entscheidung: 'verworfen' });
      expect(await zeile('andere')).toMatchObject({ status: 'offen' });
      expect([gesendet('/uebernommen'), gemeldet()]).toEqual([[], ['wissen.idee-neu']]);

      gilt({ wert: 'geplant' });
      expect(uebernehmen()).toBe(true);
      anfragen = [];
      await lauf(ueberBranch);
      expect(insRepo()).toEqual([]);
      expect(await zeile()).toMatchObject({ status: 'geplant', aktualisiert_am: new Date('2026-12-01T00:00:00Z') });
      expect(await zeile('neu')).toMatchObject({ status: 'offen' });
      expect(gesendet('/uebernommen')).toHaveLength(1);
      expect(gemeldet()).toEqual(['wissen.idee-neu']);
      erfassungen = [];
      await nichtsMehr();
    });

    it('branch: eine einzelne Datei behält ihre eigene Nachricht', async () => {
      gilt({ wert: 'verworfen' });
      await lauf(ueberBranch);
      expect((JSON.parse(insRepo()[0]?.rumpf ?? '') as { message: string }).message).toMatch(/^wissen\(ideen\): „Suche“ verworfen\n\nWarum: /);
    });

    it('branch: fragt den Branch ab, bevor es den Ordner liest; direkt und aus fragen nur die Version', async () => {
      const reihenfolge = (): string[] => anfragen.slice(0, 2).map((a) => a.url.pathname);
      await lauf(ueberBranch);
      expect(reihenfolge()).toEqual(['/api/v1/repos/beispiel/wissen-test/branches/chat/cockpit-ideen', '/api/v1/repos/beispiel/wissen-test/contents/ideen']);
      for (const vorlage of [workflow, nurLesen]) {
        anfragen = [];
        await lauf(vorlage);
        expect(reihenfolge()).toEqual(['/api/v1/version', '/api/v1/repos/beispiel/wissen-test/contents/ideen']);
      }
    });

    it('branch: schon übernommen, aber noch nicht gelöscht: der Lauf zieht nach und meldet, danach nicht noch einmal', async () => {
      gilt({ wert: 'nicht_ausgereift', begruendung: 'Mehr Details.' });
      await lauf(ueberBranch);
      const steht = zweige.get(BRANCH);
      uebernehmen();
      if (steht !== undefined) zweige.set(BRANCH, steht);
      await lauf(ueberBranch);
      zweige.clear();
      await lauf(ueberBranch);
      expect(await zeile()).toMatchObject({ status: 'nicht_ausgereift' });
      expect(gemeldet()).toEqual(['wissen.idee-zurueck']);
    });

    it.each([['branch'], ['direkt']])('%s: „Nicht ausgereift“ meldet dem Ersteller genau einmal', async (schreiben) => {
      const vorlage = mitEinstellungen({ schreiben });
      gilt({ wert: 'nicht_ausgereift', begruendung: 'Mehr Details.' });
      await lauf(vorlage);
      await lauf(vorlage);
      expect(gemeldet()).toHaveLength(schreiben === 'branch' ? 0 : 1);
      if (schreiben === 'branch') uebernehmen();
      await lauf(vorlage);
      await lauf(vorlage);
      // Auch eine spätere Änderung von Hand meldet nicht noch einmal.
      dateien.set('ideen/suche.md', (dateien.get('ideen/suche.md') ?? '').replace('Text.', 'Überarbeitet.'));
      await lauf(vorlage);
      expect(gesendet('/intern/ereignis').map((a) => JSON.parse(a.rumpf ?? '') as unknown)).toEqual([
        { schluessel: 'wissen.idee-zurueck', betrifft: 'konto-1', daten: { titel: 'Suche', idee: 'suche' } },
      ]);
    });

    it('branch: gilt „Nicht ausgereift“ nur wieder, weil eine spätere Entscheidung zurückgenommen wurde, wird nicht erneut gemeldet', async () => {
      const N = { wert: 'nicht_ausgereift', begruendung: 'Mehr Details.' };
      for (const e of [N, { wert: 'geplant', am: SPAETER }, N]) {
        gilt(e);
        await lauf(ueberBranch);
        expect(uebernehmen()).toBe(true);
        await lauf(ueberBranch);
      }
      expect(dateien.get('ideen/suche.md')).toContain('Entscheidung zurückgenommen');
      expect(await zeile()).toMatchObject({ status: 'nicht_ausgereift' });
      expect(gemeldet()).toEqual(['wissen.idee-zurueck']);
    });

    it('branch: Rücknahme, während der Branch steht: am Ende ist die Idee in der Datei wieder offen, ohne Meldung', async () => {
      gilt({ wert: 'nicht_ausgereift', begruendung: 'Mehr Details.' });
      await lauf(ueberBranch);
      gilt();
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      expect(dateien.get('ideen/suche.md')).toMatch(/\nstatus: open\n[\s\S]*Entscheidung zurückgenommen\n$/);
      expect(await zeile()).toMatchObject({ status: 'offen', entscheidung: null, konflikt: null });
      expect(gemeldet()).toEqual([]);
      await nichtsMehr();
    });

    it('branch: neue Entscheidung, während der Branch steht: am Ende steht sie in der Datei, die Zeile bleibt so alt wie sie', async () => {
      gilt({ wert: 'geplant' });
      await lauf(ueberBranch);
      gilt({ wert: 'nicht_ausgereift', am: SPAETER, begruendung: 'Doch nicht.' });
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      expect(dateien.get('ideen/suche.md')).toMatch(/\nstatus: immature\n[\s\S]*Entscheidung: geplant[\s\S]*Entscheidung: nicht_ausgereift · Erika Beispiel\n {2}> Doch nicht\.\n$/);
      expect(await zeile()).toMatchObject({ status: 'nicht_ausgereift', konflikt: null, aktualisiert_am: new Date('2026-12-01T00:00:00Z') });
      expect(gemeldet()).toEqual(['wissen.idee-zurueck']);
      await nichtsMehr();
    });

    it.each([
      ['neues Feld', OFFEN],
      ['Liste in Klammern', OFFEN.replace('status: open', 'status: open\ntickets: [ABC-1]')],
      ['Blockliste', OFFEN.replace('status: open', 'status: open\ntickets:\n  - ABC-1')],
    ])('branch: neue Entscheidung, während ein Ticketschlüssel auf dem Branch liegt (%s): kein Konflikt', async (_, inhalt) => {
      dateien.set('ideen/suche.md', inhalt);
      await lauf(ueberBranch);
      auftraege = () => antwort({ auftraege: [{ id: '7', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url: 'https://beispiel.atlassian.net/browse/ABC-7', erledigt_am: AM }] });
      await lauf(ueberBranch);
      gilt({ wert: 'verworfen', am: SPAETER });
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      expect(dateien.get('ideen/suche.md')).toMatch(/\nstatus: rejected\n[\s\S]*ABC-7/);
      expect(gemeldet()).toEqual([]);
    });

    it('branch: ein Mensch ändert dieselbe Datei auf dem Hauptzweig: seine Fassung bleibt, nach dem Löschen gilt die Konfliktregel', async () => {
      gilt({ wert: 'geplant' });
      await lauf(ueberBranch);
      const vonHand = OFFEN.replace('Text.', 'Von Hand geändert.');
      dateien.set('ideen/suche.md', vonHand);
      expect(uebernehmen()).toBe(false);
      await lauf(ueberBranch);
      zweige.clear();
      await lauf(ueberBranch);
      await lauf(ueberBranch);
      expect(insRepo()).toHaveLength(1);
      expect(dateien.get('ideen/suche.md')).toBe(vonHand);
      expect(await zeile()).toMatchObject({ entscheidung: 'geplant', konflikt: expect.any(String) as string });
      expect(gemeldet()).toEqual(['wissen.konflikt']);
      // Auflösen wie gewohnt: Status angleichen, dann folgt der Eintrag.
      dateien.set('ideen/suche.md', vonHand.replace('status: open', 'status: planned'));
      await lauf(ueberBranch);
      await lauf(ueberBranch);
      expect(uebernehmen()).toBe(true);
      expect(dateien.get('ideen/suche.md')).toMatch(/Von Hand geändert\.[\s\S]*Entscheidung: geplant/);
    });

    it('branch: Text von Hand geändert und der Branch sauber zusammengeführt: eine Konfliktmeldung, die sich selbst auflöst', async () => {
      const lang = OFFEN.replace('Text.', 'Erster Absatz.\n\nMitte.\n\nLetzter Absatz.');
      dateien.set('ideen/suche.md', lang);
      await lauf(ueberBranch);
      gilt({ wert: 'geplant' });
      await lauf(ueberBranch);
      dateien.set('ideen/suche.md', lang.replace('Erster Absatz.', 'Von Hand geändert.'));
      await lauf(ueberBranch);
      expect(await zeile()).toMatchObject({ konflikt: expect.any(String) as string });
      expect(uebernehmen()).toBe(true);
      await lauf(ueberBranch);
      expect(dateien.get('ideen/suche.md')).toMatch(/\nstatus: planned\n[\s\S]*Von Hand geändert\.\n\nMitte\.\n\nLetzter Absatz\.\n[\s\S]*Entscheidung: geplant/);
      expect(await zeile()).toMatchObject({ status: 'geplant', entscheidung: 'geplant', konflikt: null });
      expect((await pool.query<{ beschreibung: string }>("SELECT beschreibung FROM wissen.idee WHERE id = 'suche'")).rows[0]?.beschreibung).toContain('Von Hand geändert.');
      expect(gemeldet()).toEqual(['wissen.konflikt']);
      await nichtsMehr();
    });

    it('branch: abgelehnt und gelöscht, der nächste Lauf schreibt neu', async () => {
      gilt({ wert: 'geplant' });
      await lauf(ueberBranch);
      zweige.clear();
      await lauf(ueberBranch);
      expect(insRepo()).toHaveLength(2);
      expect(uebernehmen()).toBe(true);
    });

    describe.each(['direkt', 'branch', 'aus'])('nur „tickets“ von Hand geändert, Weg %s', (schreiben) => {
      const vorlage = mitEinstellungen({ schreiben });
      const ALT = new Date('2026-12-01T00:00:00Z');
      const tickets = async (): Promise<unknown> => (await pool.query<{ tickets: string | null }>("SELECT tickets FROM wissen.idee WHERE id = 'suche'")).rows[0]?.tickets;

      it('während eine Entscheidung wartet: kein Konflikt, der nächste Lauf schreibt sie', async () => {
        gilt({ wert: 'geplant' });
        dateien.set('ideen/suche.md', OFFEN.replace('status: open', 'status: open\ntickets: [ABC-1]'));
        await lauf(vorlage);
        expect(await zeile()).toMatchObject({ konflikt: null, aktualisiert_am: ALT });
        expect([await tickets(), gemeldet(), insRepo()]).toEqual(['ABC-1', [], []]);
        await lauf(vorlage);
        expect(insRepo()).toHaveLength(schreiben === 'aus' ? 0 : 1);
        if (schreiben === 'branch') expect(uebernehmen()).toBe(true);
        await lauf(vorlage);
        if (schreiben !== 'aus') expect(dateien.get('ideen/suche.md')).toMatch(/\nstatus: planned\ntickets: \[ABC-1\]\n/);
        expect(await zeile()).toMatchObject({ konflikt: null, aktualisiert_am: ALT });
        expect(gemeldet()).toEqual([]);
      });

      it('neben einem gemeldeten Konflikt: keine zweite Meldung, „Zuletzt geändert“ bleibt', async () => {
        gilt({ wert: 'geplant' });
        const vonHand = OFFEN.replace('Text.', 'Von Hand geändert.');
        dateien.set('ideen/suche.md', vonHand);
        await lauf(vorlage);
        await pool.query("UPDATE wissen.idee SET aktualisiert_am = '2026-12-01T00:00:00Z'");
        const vorher = await zeile();
        dateien.set('ideen/suche.md', vonHand.replace('status: open', 'status: open\ntickets: [ABC-1]'));
        await lauf(vorlage);
        expect(await zeile()).toEqual(vorher);
        expect([await tickets(), gemeldet(), insRepo()]).toEqual(['ABC-1', ['wissen.konflikt'], []]);
      });
    });

    describe.each(['direkt', 'branch'])('Antwort beim Schreiben, Weg %s', (schreiben) => {
      const vorlage = mitEinstellungen({ schreiben });

      it.each([[409], [422]])('%i: überholt, der Lauf endet grün, der nächste plant neu', async (status) => {
        gilt({ wert: 'geplant' });
        erfassungen = [neueErfassung];
        forgejoStatt = (a) => (a.methode === 'POST' ? antwort({ message: 'x' }, status) : undefined);
        await lauf(vorlage);
        expect(await zeile('neu')).toBeUndefined();
        expect([gesendet('/uebernommen'), gemeldet()]).toEqual([[], []]);
        forgejoStatt = undefined;
        anfragen = [];
        await lauf(vorlage);
        expect(insRepo()).toHaveLength(schreiben === 'branch' ? 1 : 2);
      });

      it.each([[401], [403], [404], [500], [200]])('%i: der Lauf endet rot mit dem Status, ohne Inhalt und Antworttext', async (status) => {
        erfassungen = [neueErfassung];
        forgejoStatt = (a) => (a.methode === 'POST' ? antwort({ message: 'GEHEIMER-GRUND' }, status) : undefined);
        const fehler = await lauf(vorlage).then(() => '', String);
        expect(fehler).toBe(`Error: wissen-sync gestört: Schreiben ins Repo (HTTP ${String(status)}), der übrige Abgleich ist gelaufen`);
        expect(await zeile('neu')).toBeUndefined();
        expect([gesendet('/uebernommen'), gemeldet()]).toEqual([[], []]);
      });

      it('keine Verbindung: der Lauf endet rot', async () => {
        gilt({ wert: 'geplant' });
        forgejoStatt = (a) => {
          if (a.methode === 'POST') throw new Error('ECONNREFUSED forgejo.example');
          return undefined;
        };
        await expect(lauf(vorlage)).rejects.toThrow('Schreiben ins Repo (keine Antwort)');
      });
    });

    it('direkt: ein abgelehnter Commit hält weder andere Ideen noch Änderungen aus dem Repo auf', async () => {
      gilt({ wert: 'geplant' });
      erfassungen = [neueErfassung, { ...neueErfassung, id: '4', werte: { titel: 'Zweite', bereich: 'Technik' } }];
      dateien.set('ideen/andere.md', OFFEN.replace('Suche', 'Andere'));
      forgejoStatt = (a) => (a.methode === 'POST' && a.rumpf?.includes('ideen/neu.md') === true ? antwort({}, 403) : undefined);
      await expect(lauf()).rejects.toThrow('Schreiben ins Repo (HTTP 403)');
      expect(dateien.get('ideen/suche.md')).toContain('status: planned');
      expect(await zeile()).toMatchObject({ status: 'geplant' });
      expect([await zeile('zweite'), await zeile('andere')]).toEqual([expect.objectContaining({ status: 'offen' }), expect.objectContaining({ status: 'offen' })]);
      expect(await zeile('neu')).toBeUndefined();
      expect(gesendet('/uebernommen').map((a) => a.url.pathname)).toEqual(['/intern/vorgaenge/erfassungen/4/uebernommen']);
    });

    it.each([[401], [403], [500]])('branch: Abfrage des Branches antwortet %i: rot, nichts geschrieben', async (status) => {
      gilt({ wert: 'geplant' });
      erfassungen = [neueErfassung];
      const vorher = await zeile();
      forgejoStatt = (a) => (a.url.pathname.includes('/branches/') ? antwort({ message: 'x' }, status) : undefined);
      await expect(lauf(ueberBranch)).rejects.toThrow(`Branch lesen (HTTP ${String(status)}), nichts geschrieben`);
      expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
      expect(await zeile()).toEqual(vorher);
    });

    it('aus: liest, überträgt Entscheidungen und zieht das Repo nach, schreibt und quittiert aber nichts', async () => {
      gilt({ wert: 'geplant' });
      erfassungen = [neueErfassung];
      dateien.set('ideen/andere.md', OFFEN.replace('Suche', 'Andere'));
      await lauf(nurLesen);
      await lauf(nurLesen);
      expect([insRepo(), gesendet('/uebernommen')]).toEqual([[], []]);
      expect(await zeile()).toMatchObject({ status: 'offen', entscheidung: 'geplant', konflikt: null });
      expect(await zeile('andere')).toBeDefined();
      expect(await zeile('neu')).toBeUndefined();
    });

    it('aus: eine Erfassung, die schon im Repo steht, wird quittiert', async () => {
      erfassungen = [neueErfassung];
      dateien.set('ideen/neu.md', '---\ntitle: Neu\nstatus: open\ncockpit_erfassung: "3"\n---\n');
      await lauf(nurLesen);
      expect(gesendet('/uebernommen')).toHaveLength(1);
      expect(gemeldet()).toEqual(['wissen.idee-neu']);
    });

    it.each([
      [{ schreiben: 'Branch' }, /Einstellung „schreiben“/],
      [{ format: 'Wissensbasis' }, /Einstellung „format“/],
      [{ schreiben: 'branch', schreibBranch: '' }, /Einstellung „schreibBranch“/],
      [{ schreiben: 'branch', schreibBranch: 'main' }, /Einstellung „schreibBranch“/],
      ...['chat ideen', 'chat/../ideen', 'chat//ideen', '/ideen', 'ideen/', 'ideen.', 'chat/.ideen', 'ideen.lock', 'chat.lock/ideen', '-ideen', 'ideen~1', 'übung', 'a'.repeat(101)].map((name): [Record<string, string>, RegExp] => [{ schreiben: 'branch', schreibBranch: name }, /„schreibBranch“ ist kein gültiger Branch-Name/]),
    ])('Einstellungen %j: der Lauf bricht mit klarer Meldung ab, nichts geschrieben', async (werte, meldung) => {
      gilt({ wert: 'geplant' });
      erfassungen = [neueErfassung];
      await expect(lauf(mitEinstellungen(werte as Record<string, string>))).rejects.toThrow(meldung);
      expect(anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
      expect(await zeile()).toMatchObject({ entscheidung: null });
    });
  });

  describe('Ticketstatus aus Jira', () => {
    const CLOUD = '11111111-2222-3333-4444-555555555555';
    const mitJira = mitEinstellungen({ jiraCloudId: CLOUD });
    delete (mitJira.nodes.find((k) => k.name === 'Tickets in Jira lesen') as { disabled?: boolean } | undefined)?.disabled;

    /** Was Jira je Schlüssel kennt; was fehlt, lässt die Sammelabfrage weg. */
    let bestand: Record<string, [name: string, kategorie: string]>;
    const inJira = (): Anfrage[] => anfragen.filter((a) => a.url.hostname === 'api.atlassian.com');
    const tickets = async (): Promise<unknown[]> => (await pool.query('SELECT schluessel, status, fertig, fertig_seit IS NOT NULL AS seit FROM wissen.ticket ORDER BY schluessel')).rows;
    const stand = async (): Promise<unknown> => (await pool.query<{ stand: string }>("SELECT stand FROM wissen.v_modul_wissen_idee WHERE id = 'suche'")).rows[0]?.stand;
    const meldungen = async (): Promise<number> => (await pool.query("SELECT 1 FROM wissen.meldung WHERE schluessel LIKE 'tickets-gestoert:%'")).rowCount ?? 0;

    beforeEach(() => {
      auftraege = () => antwort({ auftraege: [] });
      dateien = new Map([['ideen/suche.md', '---\ntitle: Suche\nstatus: planned\ntickets: [ABC-1, ABC-2]\n---\n\nText.\n']]);
      bestand = { 'ABC-1': ['Fertig', 'done'], 'ABC-2': ['In Arbeit', 'indeterminate'] };
      jira = (anfrage) => {
        const { issueIdsOrKeys } = JSON.parse(anfrage.rumpf ?? '{}') as { issueIdsOrKeys: string[] };
        const issues = issueIdsOrKeys.flatMap((key) => {
          const t = bestand[key];
          return t === undefined ? [] : [{ key, fields: { status: { name: t[0], statusCategory: { key: t[1] } } } }];
        });
        return antwort({ issues, issueErrors: [] });
      };
    });

    it('ab Werk aus: keine Anfrage, kein Ticket', async () => {
      await lauf();
      expect([inJira(), await tickets(), await stand()]).toEqual([[], [], 'Geplant']);
    });

    it('eine Anfrage für alle Tickets; ist das letzte fertig, fragt das Cockpit „Umgesetzt?“, ohne die Idee zu ändern', async () => {
      await lauf(mitJira);
      expect(inJira().map((a) => [a.methode, a.url.href, a.zugang, JSON.parse(a.rumpf ?? '') as unknown])).toEqual([
        ['POST', `https://api.atlassian.com/ex/jira/${CLOUD}/rest/api/3/issue/bulkfetch`, 'Jira wissen-sync', { issueIdsOrKeys: ['ABC-1', 'ABC-2'], fields: ['status'] }],
      ]);
      expect(await tickets()).toEqual([
        { schluessel: 'ABC-1', status: 'Fertig', fertig: true, seit: true },
        { schluessel: 'ABC-2', status: 'In Arbeit', fertig: false, seit: false },
      ]);
      const idee = async (): Promise<unknown> => (await pool.query('SELECT * FROM wissen.idee')).rows;
      const vorher = await idee();
      expect(await stand()).toBe('Geplant');
      bestand['ABC-2'] = ['Fertig', 'done'];
      await lauf(mitJira);
      expect(await stand()).toBe('Umgesetzt?');
      expect(await idee()).toEqual(vorher);
      expect(gesendet('/repos/').filter((a) => a.methode === 'POST')).toEqual([]);
    });

    it('„fertig seit“ bleibt über weitere Läufe und Lücken; wieder geöffnet und erneut fertig zählt neu', async () => {
      const seit = async (): Promise<number> => (await pool.query<{ t: Date | null }>("SELECT fertig_seit AS t FROM wissen.ticket WHERE schluessel = 'ABC-1'")).rows[0]?.t?.getTime() ?? 0;
      const offen = bestand['ABC-2'] ?? ['', ''];
      await lauf(mitJira);
      const erst = await seit();
      await lauf(mitJira);
      expect(await seit()).toBe(erst);
      bestand = { 'ABC-2': offen };
      await lauf(mitJira);
      expect((await tickets())[0]).toEqual({ schluessel: 'ABC-1', status: null, fertig: false, seit: true });
      bestand = { 'ABC-1': ['Fertig', 'done'], 'ABC-2': offen };
      await lauf(mitJira);
      expect(await seit()).toBe(erst);
      bestand['ABC-1'] = ['In Arbeit', 'indeterminate'];
      await lauf(mitJira);
      expect(await seit()).toBe(0);
      bestand['ABC-1'] = ['Fertig', 'done'];
      await lauf(mitJira);
      expect(await seit()).toBeGreaterThan(erst);
    });

    it.each<[string, () => Antwort]>([
      ['HTTP 401', () => antwort({}, 401)],
      ['HTTP 500', () => antwort({}, 500)],
      ['ohne Liste', () => antwort({ fehler: 'x' })],
      ['kein einziges Ticket, Zugang ohne Rechte', () => antwort({ issues: [], issueErrors: [] })],
      ['keine Verbindung', () => { throw new Error('getaddrinfo'); }],
    ])('Jira gestört (%s): der letzte Stand bleibt, der Lauf ist grün, gemeldet wird einmal nach 24 Stunden', async (_, gestoert) => {
      await lauf(mitJira);
      const vorher = await tickets();
      const heil = jira;
      jira = gestoert;
      await lauf(mitJira);
      expect([await tickets(), await meldungen()]).toEqual([vorher, 0]);
      await pool.query("UPDATE wissen.ticket SET gestoert_seit = gestoert_seit - interval '25 hours'");
      await lauf(mitJira);
      await lauf(mitJira);
      expect([await tickets(), await meldungen()]).toEqual([vorher, 1]);
      expect(gesendet('/intern/ereignis').map((a) => (JSON.parse(a.rumpf ?? '') as { schluessel: string }).schluessel)).toEqual(['wissen.tickets-gestoert']);
      jira = heil;
      await lauf(mitJira);
      expect(await meldungen()).toBe(1);
    });

    it('von Anfang an gestört: auch das meldet das Cockpit nach 24 Stunden', async () => {
      jira = () => antwort({}, 401);
      await lauf(mitJira);
      expect(await tickets()).toEqual(['ABC-1', 'ABC-2'].map((schluessel) => ({ schluessel, status: null, fertig: false, seit: false })));
      expect((await pool.query('SELECT tickets FROM wissen.v_modul_wissen_idee')).rows).toEqual([{ tickets: 'ABC-1, ABC-2' }]);
      await pool.query("UPDATE wissen.ticket SET gestoert_seit = gestoert_seit - interval '25 hours'");
      await lauf(mitJira);
      expect(await meldungen()).toBe(1);
    });

    it('gezählt wird ab der ersten Störung, nicht ab der letzten Antwort; eine Antwort beendet sie für alle Tickets', async () => {
      const heil = jira;
      const gestoert = (): Antwort => antwort({}, 503);
      await lauf(mitJira);
      await pool.query("UPDATE wissen.ticket SET geprueft_am = now() - interval '3 days', angelegt_am = now() - interval '3 days'");
      jira = gestoert;
      await lauf(mitJira);
      expect(await meldungen()).toBe(0);
      // Ein Ticket, nach dem niemand mehr fragt, trägt die alte Störung nicht weiter.
      await pool.query("INSERT INTO wissen.ticket (schluessel, gestoert_seit) VALUES ('ABC-9', now() - interval '3 days')");
      jira = heil;
      await lauf(mitJira);
      expect((await pool.query('SELECT 1 FROM wissen.ticket WHERE gestoert_seit IS NOT NULL')).rowCount).toBe(0);
    });

    it('Teilfehler von Jira (issueErrors): was fehlt, behält seinen Stand', async () => {
      await lauf(mitJira);
      const vorher = await tickets();
      jira = () => antwort({ issues: [{ key: 'ABC-2', fields: { status: { name: 'In Arbeit', statusCategory: { key: 'indeterminate' } } } }], issueErrors: [{ id: '10001', errorMessage: 'x' }] });
      await lauf(mitJira);
      expect(await tickets()).toEqual(vorher);
    });

    it('fragt nicht nach Tickets erledigter, verworfener und gelöschter Ideen', async () => {
      dateien.set('ideen/fertig.md', '---\ntitle: Fertig\nstatus: done\ntickets: [ABC-3]\n---\n');
      dateien.set('ideen/weg.md', '---\ntitle: Weg\nstatus: dropped\ntickets: [ABC-4]\n---\n');
      dateien.set('ideen/geloescht.md', '---\ntitle: Gelöscht\nstatus: planned\ntickets: [ABC-5]\n---\n');
      await lauf();
      dateien.delete('ideen/geloescht.md');
      await lauf(mitJira);
      expect(JSON.parse(inJira()[0]?.rumpf ?? '')).toMatchObject({ issueIdsOrKeys: ['ABC-1', 'ABC-2'] });
    });

    it('im Cockpit geplant, im Repo verworfen: die Idee gilt als geplant, also fragt es weiter', async () => {
      await lauf();
      await pool.query("UPDATE wissen.idee SET entscheidung = 'geplant', entschieden_am = now(), status = 'verworfen'");
      expect((await pool.query<{ schluessel: string[] }>(readFileSync('vorlagen/sql/tickets-lesen.sql', 'utf8'))).rows[0]?.schluessel).toEqual(['ABC-1', 'ABC-2']);
    });

    it('ohne Tickets keine Anfrage', async () => {
      dateien = new Map([['ideen/suche.md', '---\ntitle: Suche\nstatus: planned\n---\n']]);
      await lauf(mitJira);
      expect(inJira()).toEqual([]);
    });

    it('eine ungültige Cloud-ID bricht mit klarer Meldung ab, der übrige Abgleich ist gelaufen', async () => {
      await expect(lauf(mitEinstellungen({ jiraCloudId: 'x/../y' }))).rejects.toThrow(/Einstellung „jiraCloudId“/);
      expect([inJira(), await stand()]).toEqual([[], 'Geplant']);
    });

    it('Cloud-ID gesetzt, Knoten noch abgeschaltet: wie eine Störung', async () => {
      await lauf(mitEinstellungen({ jiraCloudId: CLOUD }));
      expect([inJira(), await stand()]).toEqual([[], 'Geplant']);
    });
  });
});
