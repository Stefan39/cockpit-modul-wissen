/**
 * Die SQL der n8n-Vorlage gegen eine echte PostgreSQL: `ideen-lesen.sql` liefert, was `planen` erwartet, `idee-speichern.sql`
 * und `rueckmeldung-speichern.sql` schreiben, was `planen` plant, `meldungen-lesen.sql` und `meldung-festhalten.sql` führen Buch über die Meldungen; alles mit dem Zugang von `wissen_agent` am installierten Modul.
 * Ein zweiter Lauf über die Datenbank hat nichts mehr zu tun.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { blobSha, planen, textNachBase64, upsertParameter } from '../vorlagen/abgleich.js';
import type { Eingabe, Meldung, IdeeZeile, Plan, RepoDatei, Rueckmeldung } from '../vorlagen/abgleich.js';
import { ideenLeeren } from './hilfen.js';
import { instanzAnlegen, type Instanz } from './instanz.js';
import { paketLesen } from './paket.js';

const LESEN = readFileSync('vorlagen/sql/ideen-lesen.sql', 'utf8');
const SPEICHERN = readFileSync('vorlagen/sql/idee-speichern.sql', 'utf8');
const MELDEN = readFileSync('vorlagen/sql/rueckmeldung-speichern.sql', 'utf8');
const MELDUNGEN = readFileSync('vorlagen/sql/meldungen-lesen.sql', 'utf8');
const FESTHALTEN = readFileSync('vorlagen/sql/meldung-festhalten.sql', 'utf8');

describe.skipIf(!testDatenbankUrl)('SQL der Vorlage (echte Datenbank)', () => {
  let instanz: Instanz;
  let pool: pg.Pool;
  let agent: pg.Pool;

  /** Wie der Postgres-Knoten: ein Eintrag je Aufruf als Base64-JSON-Parameter, mit dem Zugang des Agenten. */
  async function schreiben(sql: string, eintrag: IdeeZeile | Rueckmeldung | null): Promise<number> {
    return (await agent.query<{ geschrieben: number }>(sql, [upsertParameter(eintrag)])).rows[0]?.geschrieben ?? -1;
  }

  const speichern = (upsert: IdeeZeile | null): Promise<number> => schreiben(SPEICHERN, upsert);
  const melden = (meldung: Rueckmeldung | null): Promise<number> => schreiben(MELDEN, meldung);

  async function lesen(): Promise<IdeeZeile[]> {
    return (await pool.query<IdeeZeile>(LESEN)).rows;
  }

  async function ausfuehren(plan: Plan): Promise<void> {
    for (const meldung of plan.rueckmeldungen) {
      await melden(meldung);
    }
    for (const upsert of plan.upserts) {
      await speichern(upsert);
    }
  }

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    expect(await instanz.installieren(paketLesen())).toEqual({ ok: true });
    agent = await instanz.agentZugang();
  });

  beforeEach(async () => {
    await ideenLeeren(pool);
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  it('0002 legt die Konfliktmarke an', async () => {
    const spalte = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'wissen' AND table_name = 'idee' AND column_name = 'konflikt'");
    expect(spalte.rowCount).toBe(1);
    await expect(pool.query("INSERT INTO wissen.idee (id, pfad, titel, konflikt) VALUES ('a', 'ideen/a.md', 'A', repeat('x', 201))")).rejects.toThrow(/idee_konflikt_laenge/);
  });

  it('schreibt Erfassung, Repo-Datei und Löschmarke; ein zweiter Lauf über die Datenbank tut nichts', async () => {
    const inhalt = '---\ntitle: Aus dem Repo\nstatus: planned\narea: Technik\n---\n\nText.\n';
    const repo: RepoDatei = { pfad: 'ideen/aus-dem-repo.md', sha: blobSha(inhalt), inhalt };
    await pool.query("INSERT INTO wissen.idee (id, pfad, titel) VALUES ('weg', 'ideen/weg.md', 'Weg')");
    const start: Eingabe = {
      repoDateien: [repo],
      ideen: await lesen(),
      erfassungen: [{ id: '7', werte: { titel: 'Neue Idee „mit“ Zeichen', beschreibung: 'Zeile 1\n# Zeile 2', bereich: 'Vertrieb' }, von: { id: 'konto-1', name: 'Anna' }, am: '2026-12-16T09:00:00.000Z' }],
      entscheidungen: [],
      jetzt: '2026-12-16T10:00:00.000Z',
    };
    const erster = planen(start);
    expect(erster.upserts).toHaveLength(3);
    await ausfuehren(erster);

    const zeilen = await lesen();
    expect(zeilen.map((z) => [z.id, z.status, z.bereich, z.erstellt_von_konto, z.geloescht_am === null])).toEqual([
      ['aus-dem-repo', 'geplant', 'technik', null, true],
      ['neue-idee-mit-zeichen', 'offen', 'vertrieb', 'konto-1', true],
      ['weg', 'offen', null, null, false],
    ]);
    expect(zeilen.find((z) => z.id === 'weg')?.geloescht_von).toBe('wissen-sync');

    const neu = erster.commits[0];
    if (neu === undefined) throw new Error('kein Commit');
    const zweiter = planen({ ...start, repoDateien: [repo, { pfad: neu.pfad, sha: neu.neuer_sha, inhalt: neu.inhalt }], ideen: zeilen, erfassungen: [] });
    expect(zweiter).toEqual({ upserts: [], commits: [], quittungen: [], ereignisse: [], konflikte: [], rueckmeldungen: [], hinweise: [] });
  });

  it('eine gelöschte Zeile hält ihren Pfad nicht fest: neue Idee am selben Pfad lässt sich speichern', async () => {
    await pool.query("INSERT INTO wissen.idee (id, pfad, titel, geloescht_am, geloescht_von) VALUES ('suche', 'ideen/suche.md', 'Alt', now(), 'wissen-sync')");
    const inhalt = '---\ntitle: Neu\n---\n';
    const plan = planen({ repoDateien: [{ pfad: 'ideen/suche.md', sha: blobSha(inhalt), inhalt }], ideen: await lesen(), jetzt: '2026-12-16T10:00:00.000Z' });
    expect(plan.upserts.map((u) => u.id)).toEqual(['suche-2']);
    await ausfuehren(plan);
    expect((await lesen()).map((z) => [z.id, z.pfad, z.geloescht_am === null])).toEqual([['suche', 'ideen/suche.md', false], ['suche-2', 'ideen/suche.md', true]]);
    await expect(pool.query("INSERT INTO wissen.idee (id, pfad, titel) VALUES ('dritte', 'ideen/suche.md', 'X')")).rejects.toThrow(/idee_pfad_lebend/);
  });

  it('ein unveränderter Upsert schreibt nichts und lässt aktualisiert_am stehen; null tut nichts', async () => {
    const inhalt = '---\ntitle: A\n---\n';
    const plan = planen({ repoDateien: [{ pfad: 'ideen/a.md', sha: blobSha(inhalt), inhalt }], jetzt: '2026-12-16T10:00:00.000Z' });
    const upsert = plan.upserts[0] ?? null;
    expect(await speichern(upsert)).toBe(1);
    const vorher = await pool.query<{ aktualisiert_am: Date }>("SELECT aktualisiert_am FROM wissen.idee WHERE id = 'a'");
    expect(await speichern(upsert)).toBe(0);
    expect(await speichern(null)).toBe(0);
    const nachher = await pool.query<{ aktualisiert_am: Date }>("SELECT aktualisiert_am FROM wissen.idee WHERE id = 'a'");
    expect(nachher.rows[0]?.aktualisiert_am).toEqual(vorher.rows[0]?.aktualisiert_am);
  });

  it('behält Ersteller und ersten Löschzeitpunkt, hebt die Löschmarke bei Wiederkehr auf', async () => {
    await pool.query("INSERT INTO wissen.idee (id, pfad, titel, erstellt_von_konto, geloescht_am, geloescht_von) VALUES ('a', 'ideen/a.md', 'A', 'konto-1', '2026-12-01T00:00:00Z', 'wissen-sync')");
    const [zeile] = await lesen();
    if (zeile === undefined) throw new Error('keine Zeile');
    expect(zeile.geloescht_am).toBe('2026-12-01T00:00:00.000Z');
    await speichern({ ...zeile, erstellt_von_konto: null, geloescht_am: '2026-12-16T10:00:00.000Z' });
    expect((await lesen())[0]).toMatchObject({ erstellt_von_konto: 'konto-1', geloescht_am: '2026-12-01T00:00:00.000Z' });
    await speichern({ ...zeile, geloescht_am: null, geloescht_von: null });
    expect((await lesen())[0]).toMatchObject({ geloescht_am: null, geloescht_von: null });
  });

  const AM = '2026-12-16T09:30:00.000Z';
  const zeit = async (): Promise<unknown> => (await pool.query<{ aktualisiert_am: Date }>('SELECT aktualisiert_am FROM wissen.idee')).rows[0]?.aktualisiert_am;

  it('die Rückmeldung schreibt Entscheidung und Link, ändert aktualisiert_am nicht und leert keinen Link', async () => {
    await pool.query("INSERT INTO wissen.idee (id, pfad, titel, aktualisiert_am) VALUES ('a', 'ideen/a.md', 'A', '2026-12-01T00:00:00Z')");
    const vorher = await zeit();
    const meldung: Rueckmeldung = { id: 'a', entscheidung: 'geplant', entschieden_am: AM, ticket_url: 'https://beispiel.atlassian.net/browse/A-1' };
    expect(await melden(meldung)).toBe(1);
    expect(await melden(meldung)).toBe(0);
    expect(await melden(null)).toBe(0);
    expect((await lesen())[0]).toMatchObject({ entscheidung: 'geplant', entschieden_am: AM, ticket_url: meldung.ticket_url });
    expect(await melden({ id: 'a', entscheidung: null, entschieden_am: null, ticket_url: null })).toBe(1);
    expect((await lesen())[0]).toMatchObject({ entscheidung: null, entschieden_am: null, ticket_url: meldung.ticket_url });
    expect(await zeit()).toEqual(vorher);
  });

  it('der Upsert legt Entscheidung und Link nur bei neuen Zeilen an; mit „still“ bleibt aktualisiert_am', async () => {
    const zeile: IdeeZeile = {
      id: 'a', pfad: 'ideen/a.md', titel: 'A', beschreibung: null, bereich: null, status: 'offen', verlauf: null, erstellt_von_konto: null,
      blob_sha: null, konflikt: null, geloescht_am: null, geloescht_von: null, entscheidung: 'geplant', entschieden_am: AM, ticket_url: 'https://x.example/1',
    };
    expect(await speichern(zeile)).toBe(1);
    expect((await lesen())[0]).toMatchObject({ entscheidung: 'geplant', entschieden_am: AM, ticket_url: 'https://x.example/1' });
    await pool.query("UPDATE wissen.idee SET aktualisiert_am = '2026-12-01T00:00:00Z'");
    const vorher = await zeit();
    expect(await speichern({ ...zeile, status: 'geplant', entscheidung: null, entschieden_am: null, ticket_url: null, still: true })).toBe(1);
    expect(await zeit()).toEqual(vorher);
    expect((await lesen())[0]).toMatchObject({ status: 'geplant', entscheidung: 'geplant', ticket_url: 'https://x.example/1' });
    expect(await speichern({ ...zeile, titel: 'B' })).toBe(1);
    expect(await zeit()).not.toEqual(vorher);
  });

  describe('Meldungen', () => {
    const meldung = (schluessel: string): Meldung => ({ schluessel, rumpf: { schluessel: 'wissen.idee-neu', daten: { titel: 'Titel, mit Komma', idee: 'a' } } });
    const zeile = (teil: Partial<IdeeZeile> = {}): IdeeZeile => ({
      id: 'a', pfad: 'ideen/a.md', titel: 'A', beschreibung: null, bereich: null, status: 'offen', verlauf: null, erstellt_von_konto: null,
      blob_sha: null, konflikt: null, geloescht_am: null, geloescht_von: null, ...teil,
    });
    const speichernMit = async (eintrag: object): Promise<unknown> => (await agent.query(SPEICHERN, [textNachBase64(JSON.stringify(eintrag))])).rows;
    const offen = async (): Promise<{ offen: { id: number; rumpf: unknown }[]; liegengeblieben: string[] }> =>
      (await agent.query<{ offen: { id: number; rumpf: unknown }[]; liegengeblieben: string[] }>(MELDUNGEN)).rows[0] ?? { offen: [], liegengeblieben: [] };
    const festhalten = async (id: number, status: number): Promise<unknown> => (await agent.query(FESTHALTEN, [String(id), String(status)])).rows;
    const stand = async (): Promise<unknown[]> => (await pool.query('SELECT schluessel, gesendet_am IS NOT NULL AS gesendet, versuche FROM wissen.meldung ORDER BY id')).rows;

    it('entsteht mit der Idee in einer Anweisung: scheitert die Zeile, gibt es auch keine Meldung', async () => {
      await expect(speichernMit({ ...zeile({ status: 'quatsch' }), meldungen: [meldung('idee-neu:a')] })).rejects.toThrow(/idee_status_bekannt/);
      expect(await stand()).toEqual([]);
      expect(await speichernMit({ ...zeile(), meldungen: [meldung('idee-neu:a')] })).toEqual([{ geschrieben: 1 }]);
      expect((await offen()).offen.map((m) => m.rumpf)).toEqual([meldung('').rumpf]);
    });

    it('derselbe Schlüssel entsteht nicht doppelt, auch nicht nach dem Senden', async () => {
      await speichernMit({ ...zeile(), meldungen: [meldung('idee-neu:a'), meldung('idee-neu:a')] });
      const [erste] = (await offen()).offen;
      await festhalten(erste?.id ?? 0, 201);
      expect(await speichernMit({ ...zeile({ titel: 'B' }), meldungen: [meldung('idee-neu:a')] })).toEqual([{ geschrieben: 1 }]);
      expect(await stand()).toEqual([{ schluessel: 'idee-neu:a', gesendet: true, versuche: 0 }]);
      expect((await offen()).offen).toEqual([]);
    });

    it('ohne Idee nur die Meldung, ohne beides nichts', async () => {
      expect(await speichernMit({ meldungen: [meldung('speichern-haengt:c')] })).toEqual([{ geschrieben: 0 }]);
      expect(await speichern(null)).toBe(0);
      expect(await lesen()).toEqual([]);
      expect(await stand()).toHaveLength(1);
    });

    it('nur 201 gilt als gesendet; 401 und 403 zählen nicht; nach 10 Versuchen bleibt sie liegen', async () => {
      await speichernMit({ meldungen: [meldung('idee-neu:a')] });
      const id = (await offen()).offen[0]?.id ?? 0;
      for (const status of [401, 403]) expect(await festhalten(id, status)).toEqual([{ festgehalten: 0 }]);
      for (const status of [500, 422, 429, 408, 404, 0, 200, 302, 503]) await festhalten(id, status);
      expect(await stand()).toEqual([{ schluessel: 'idee-neu:a', gesendet: false, versuche: 9 }]);
      expect(await offen()).toMatchObject({ offen: [{ id }], liegengeblieben: [] });
      expect(await festhalten(id, 500)).toEqual([{ festgehalten: 1 }]);
      expect(await offen()).toEqual({ offen: [], liegengeblieben: ['idee-neu:a'] });
    });

    it('liest höchstens 100, die mit den wenigsten Versuchen zuerst', async () => {
      await pool.query("INSERT INTO wissen.meldung (schluessel, rumpf, versuche) SELECT 'idee-neu:' || i, jsonb_build_object('nr', i), CASE WHEN i <= 100 THEN 1 ELSE 0 END FROM generate_series(1, 120) i");
      const nummern = (await offen()).offen.map((m) => (m.rumpf as { nr: number }).nr);
      expect(nummern).toHaveLength(100);
      expect(nummern.slice(0, 22)).toEqual([...Array.from({ length: 20 }, (_, i) => 101 + i), 1, 2]);
    });
  });

  it('die Tickets aus der Datei werden gespeichert; eine still gefüllte Zeile wird nicht jünger', async () => {
    const inhalt = '---\ntitle: A\ntickets: [JAC-1, COPI-2]\n---\n';
    const repoDateien = [{ pfad: 'ideen/a.md', sha: blobSha(inhalt), inhalt }];
    await ausfuehren(planen({ repoDateien, jetzt: '2026-12-16T10:00:00.000Z' }));
    expect((await lesen())[0]?.tickets).toBe('JAC-1, COPI-2');
    await pool.query("UPDATE wissen.idee SET tickets = NULL, aktualisiert_am = '2026-12-01T00:00:00Z'");
    const vorher = await zeit();
    const plan = planen({ repoDateien, ideen: await lesen(), jetzt: '2026-12-16T10:00:00.000Z' });
    await ausfuehren(plan);
    expect((await lesen())[0]?.tickets).toBe('JAC-1, COPI-2');
    expect(await zeit()).toEqual(vorher);
  });

  it.each([[''], ['x']])('ein gekappter Verlauf lässt sich speichern, wo auch immer der Schnitt in die Emojis fällt (Ende %j)', async (ende) => {
    const inhalt = `---\ntitle: A\n---\n\n## Verlauf\n\n- ${'😀'.repeat(6000)}${ende}`;
    const start = { repoDateien: [{ pfad: 'ideen/a.md', sha: blobSha(inhalt), inhalt }], jetzt: '2026-12-16T10:00:00.000Z' };
    await ausfuehren(planen(start));
    const ideen = await lesen();
    expect(ideen[0]?.verlauf).toMatch(ende === '' ? /^…(😀)+$/u : /^…(😀)+x$/u);
    expect(planen({ ...start, ideen }).upserts).toEqual([]);
  });
});
