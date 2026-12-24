/**
 * Die ganze n8n-Vorlage gegen eine echte PostgreSQL, mit nachgestelltem Forgejo und Cockpit: der Ticketschlüssel landet im
 * Repo, und Teilfehler (Abruf der Aufträge, Datenbank beim Speichern) schreiben oder quittieren nichts Falsches.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { base64NachText, blobSha, frontmatterLesen, textNachBase64 } from '../vorlagen/abgleich.js';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';
import { rolleCockpitVorbereiten, wissenNeuEinspielen } from './hilfen.js';
import { ausfuehren, type Anfrage, type Antwort, type Workflow } from './n8n.js';

const workflow = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;
const antwort = (body: unknown, statusCode = 200): Antwort => ({ statusCode, headers: {}, body });

describe.skipIf(!testDatenbankUrl)('Ablauf der Vorlage wissen-sync', () => {
  let pool: pg.Pool;
  let dateien: Map<string, string>;
  let erfassungen: unknown[];
  let auftraege: () => Antwort;
  let anfragen: Anfrage[];
  let wirftGanz: string | undefined;
  let sqlFehler: ((query: string, parameter: unknown[]) => boolean) | undefined;

  function forgejo(anfrage: Anfrage): Antwort {
    const pfad = anfrage.url.pathname;
    if (anfrage.methode === 'POST') {
      const rumpf = JSON.parse(anfrage.rumpf ?? '') as { files: { path: string; content: string }[] };
      for (const d of rumpf.files) dateien.set(d.path, base64NachText(d.content));
      return antwort({}, 201);
    }
    if (pfad.endsWith('/contents/ideen')) return antwort([...dateien.keys()].map((path) => ({ type: 'file', path })));
    const path = pfad.slice(pfad.indexOf('/contents/') + '/contents/'.length);
    const inhalt = dateien.get(path);
    return inhalt === undefined ? antwort({}, 404) : antwort({ type: 'file', path, sha: blobSha(inhalt), content: textNachBase64(inhalt) });
  }

  function http(anfrage: Anfrage): Promise<Antwort> {
    anfragen.push(anfrage);
    const pfad = anfrage.url.pathname;
    return Promise.resolve().then(() => {
      if (anfrage.url.hostname === 'forgejo.example') return forgejo(anfrage);
      if (pfad === '/intern/vorgaenge/erfassungen') return antwort({ erfassungen });
      if (pfad === '/intern/vorgaenge/entscheidungen') return antwort({ entscheidungen: [] });
      if (pfad === '/intern/vorgaenge/auftraege') return auftraege();
      return antwort({ id: '1' }, pfad === '/intern/ereignis' ? 201 : 200);
    });
  }

  async function sql(query: string, parameter: unknown[]): Promise<Record<string, unknown>[]> {
    if (sqlFehler?.(query, parameter) === true) throw new Error('permission denied for table idee');
    return (await pool.query<Record<string, unknown>>(query, parameter)).rows;
  }

  const lauf = (): Promise<Set<string>> =>
    ausfuehren(workflow, { http, sql, lauf: '1', wirftGanz });
  const gesendet = (teil: string): Anfrage[] => anfragen.filter((a) => a.url.pathname.includes(teil));

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatenbankUrl });
    await rolleCockpitVorbereiten(pool);
  });

  beforeEach(async () => {
    await wissenNeuEinspielen(pool);
    dateien = new Map([['ideen/suche.md', '---\ntitle: Suche\nstatus: planned\n---\n\nText.\n']]);
    erfassungen = [];
    anfragen = [];
    wirftGanz = undefined;
    sqlFehler = undefined;
    auftraege = () =>
      antwort({ auftraege: [{ id: '7', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url: 'https://beispiel.atlassian.net/browse/ABC-7', erledigt_am: '2026-12-24T09:00:00.000Z' }] });
  });

  afterAll(async () => {
    await pool.end();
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
});
