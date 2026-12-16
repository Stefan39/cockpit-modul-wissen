/**
 * Die SQL der n8n-Vorlage gegen eine echte PostgreSQL: `vorlagen/sql/ideen-lesen.sql` liefert, was `planen` erwartet, und
 * `vorlagen/sql/idee-speichern.sql` schreibt jeden Upsert von `planen` — mit den Rechten der Agentenrolle aus dem
 * Betreuer-Handbuch. Ein zweiter Lauf über die Datenbank hat nichts mehr zu tun.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { blobSha, planen, upsertParameter } from '../vorlagen/abgleich.js';
import type { Eingabe, IdeeZeile, Plan, RepoDatei } from '../vorlagen/abgleich.js';
import { rolleCockpitVorbereiten, wissenNeuEinspielen } from './hilfen.js';

const LESEN = readFileSync('vorlagen/sql/ideen-lesen.sql', 'utf8');
const SPEICHERN = readFileSync('vorlagen/sql/idee-speichern.sql', 'utf8');
const ROLLE = 'wissen_agent_test';

describe.skipIf(!testDatenbankUrl)('SQL der Vorlage (echte Datenbank)', () => {
  let pool: pg.Pool;

  /** Wie der Postgres-Knoten: ein Upsert je Aufruf als Base64-JSON-Parameter (`upsertParameter`), mit den Rechten der Agentenrolle. */
  async function speichern(upsert: IdeeZeile | null): Promise<number> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${ROLLE}`);
      const ergebnis = await client.query<{ geschrieben: number }>(SPEICHERN, [upsertParameter(upsert)]);
      await client.query('COMMIT');
      return ergebnis.rows[0]?.geschrieben ?? -1;
    } catch (fehler) {
      await client.query('ROLLBACK');
      throw fehler;
    } finally {
      client.release();
    }
  }

  async function lesen(): Promise<IdeeZeile[]> {
    return (await pool.query<IdeeZeile>(LESEN)).rows;
  }

  async function ausfuehren(plan: Plan): Promise<void> {
    for (const upsert of plan.upserts) {
      await speichern(upsert);
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatenbankUrl });
    await rolleCockpitVorbereiten(pool);
    await pool.query(`DO $$
      BEGIN
        CREATE ROLE ${ROLLE} NOLOGIN;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN
        NULL;
      END;
    $$`);
  });

  beforeEach(async () => {
    await wissenNeuEinspielen(pool);
    // Genau die Rechte aus docs/handbuch/betreuer/wissen.md, Abschnitt „Rolle für den Agenten“.
    await pool.query(`GRANT USAGE ON SCHEMA wissen TO ${ROLLE}`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE ON wissen.idee TO ${ROLLE}`);
    await pool.query(`GRANT SELECT ON wissen._migration TO ${ROLLE}`);
  });

  afterAll(async () => {
    await pool.end();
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
    expect(zweiter).toEqual({ upserts: [], commits: [], quittungen: [], ereignisse: [], konflikte: [], hinweise: [] });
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

  it('die Agentenrolle kann nicht löschen und nichts im Cockpit-Schema ändern', async () => {
    for (const sql of ['DELETE FROM wissen.idee', 'UPDATE cockpit.entscheidung SET wert = wert', 'CREATE TABLE wissen.fremd (x int)']) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE ${ROLLE}`);
        await expect(client.query(sql)).rejects.toThrow(/permission denied/);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }
  });
});
