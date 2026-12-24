/**
 * Die ganze n8n-Vorlage gegen eine echte PostgreSQL, mit nachgestelltem Forgejo und Cockpit: der Ticketschlüssel landet im
 * Repo, und Teilfehler (Abruf der Aufträge, Datenbank beim Speichern) schreiben oder quittieren nichts Falsches.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { frontmatterLesen } from '../vorlagen/abgleich.js';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';
import { antwort, forgejo } from './forgejo.js';
import { ideenLeeren } from './hilfen.js';
import { instanzAnlegen, type Instanz } from './instanz.js';
import { ausfuehren, type Anfrage, type Antwort, type Workflow } from './n8n.js';
import { paketLesen } from './paket.js';

const workflow = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;

describe.skipIf(!testDatenbankUrl)('Ablauf der Vorlage wissen-sync', () => {
  let instanz: Instanz;
  let pool: pg.Pool;
  let agent: pg.Pool;
  let entscheidungen: () => Antwort;
  let commitAbgelehnt: boolean;
  let antwortVerloren: boolean;
  let vorDemSchreiben: (() => void) | undefined;
  let dateien: Map<string, string>;
  let erfassungen: unknown[];
  let auftraege: () => Antwort;
  let anfragen: Anfrage[];
  let wirftGanz: string | undefined;
  let sqlFehler: ((query: string, parameter: unknown[]) => boolean) | undefined;

  function http(anfrage: Anfrage): Promise<Antwort> {
    anfragen.push(anfrage);
    const pfad = anfrage.url.pathname;
    return Promise.resolve().then(() => {
      if (anfrage.url.hostname === 'forgejo.example') {
        if (anfrage.methode !== 'POST') return forgejo(dateien, anfrage);
        if (commitAbgelehnt) return antwort({}, 409);
        vorDemSchreiben?.();
        const geschrieben = forgejo(dateien, anfrage);
        // Der Commit ist im Repo, die Antwort kommt nicht an.
        return antwortVerloren ? antwort({}, 502) : geschrieben;
      }
      if (pfad === '/intern/vorgaenge/erfassungen') return antwort({ erfassungen });
      if (pfad === '/intern/vorgaenge/entscheidungen') return entscheidungen();
      if (pfad === '/intern/vorgaenge/auftraege') return auftraege();
      return antwort({ id: '1' }, pfad === '/intern/ereignis' ? 201 : 200);
    });
  }

  async function sql(query: string, parameter: unknown[]): Promise<Record<string, unknown>[]> {
    if (sqlFehler?.(query, parameter) === true) throw new Error('permission denied for table idee');
    return (await agent.query<Record<string, unknown>>(query, parameter)).rows;
  }

  const lauf = (): Promise<Set<string>> =>
    ausfuehren(workflow, { http, sql, lauf: '1', wirftGanz });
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
    dateien = new Map([['ideen/suche.md', '---\ntitle: Suche\nstatus: planned\n---\n\nText.\n']]);
    erfassungen = [];
    anfragen = [];
    wirftGanz = undefined;
    sqlFehler = undefined;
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

  it('„Idee speichern“ scheitert an der Datenbank (Fehlerausgang): der Lauf endet als gestört, der nächste holt Quittung und Meldung nach', async () => {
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

  it('scheitert nur eine von zwei Ideen, wird die andere fertig, bevor der Lauf als gestört endet', async () => {
    erfassungen = [neueErfassung, { ...neueErfassung, id: '4', werte: { titel: 'Kaputt', bereich: 'Technik' } }];
    sqlFehler = (query, parameter) => query.includes('INSERT INTO wissen.idee') && Buffer.from(String(parameter[0]), 'base64').toString('utf8').includes('Kaputt');
    await expect(lauf()).rejects.toThrow(/Idee speichern/);
    expect(gesendet('/uebernommen').map((a) => a.url.pathname)).toEqual(['/intern/vorgaenge/erfassungen/3/uebernommen']);
    expect(gesendet('/intern/ereignis')).toHaveLength(1);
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
});
