/**
 * Installation und Umstieg gegen eine echte PostgreSQL 16, mit dem echten Installer des Kerns: das Paket aus dem
 * Arbeitsbaum, neu in eine leere Datenbank und über den von Hand eingerichteten Stand 0.2.1 (`fixtures/0.2.1/`, Commit
 * fe298a6). Der Agent läuft als n8n-Vorlage (alt und neu) gegen die echte Agenten-API des Kerns; nur Forgejo ist nachgestellt.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { buildApp } from '@stefan39/cockpit/server/app';
import { fachMigrationenEinspielen } from '@stefan39/cockpit/testen/fach-migrationen';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';
import { antwort, forgejo } from './forgejo.js';
import { auftrag, entscheiden, idee, kontoAnlegen, KONTO, zuruecknehmen } from './hilfen.js';
import { adresseAls, instanzAnlegen, KENNUNG, psqlEinsetzen, type Instanz } from './instanz.js';
import { ausfuehren, type Anfrage, type Antwort, type Workflow } from './n8n.js';
import { COMMIT, paketLesen } from './paket.js';

const ALT = 'test/fixtures/0.2.1';
const VIEWS = ['v_modul_wissen_idee', 'v_modul_wissen_widget_offen'];
const HANDBUCH = 'docs/handbuch/betreuer/wissen.md';
const NEU = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;
const ALTE_VORLAGE = JSON.parse(readFileSync(`${ALT}/vorlagen/wissen-sync.n8n.json`, 'utf8')) as Workflow;
/** Die Spalten, die es vor 0003 schon gab. */
const ALTE_SPALTEN =
  'id, pfad, titel, beschreibung, bereich, status, verlauf, erstellt_von_konto, blob_sha, erstellt_am, aktualisiert_am, geloescht_am, geloescht_von, konflikt';

type Zeile = Record<string, unknown> & { id: string };

describe.skipIf(!testDatenbankUrl)('Installation (echte Datenbank, Installer des Kerns)', () => {
  let instanz: Instanz;
  let pool: pg.Pool;
  let dateien: Map<string, string>;
  let token: string;

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    await kontoAnlegen(pool);
  });

  beforeEach(async () => {
    await instanz.zuruecksetzen();
    dateien = new Map();
    token = '';
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  async function installieren(): Promise<void> {
    expect(await instanz.installieren(paketLesen())).toEqual({ ok: true });
  }

  const app = (): ReturnType<typeof buildApp> => {
    const zugang: Zugang = { angemeldet: true, rolle: 'betriebs_admin', zweiterFaktorAktiv: true, benutzerId: KONTO };
    const sitzungLesen: SitzungLesen = () => Promise.resolve({ sitzungVorhanden: true, zweiterFaktorAktiv: true });
    return buildApp({ nodeEnv: 'test' }, { pool, leser: instanz.leser, jetzt: () => new Date(), sitzungLesen, zugangLesen: () => Promise.resolve(zugang) });
  };

  async function seite(url: string): Promise<{ status: number; html: string }> {
    const server = app();
    try {
      await server.ready();
      const gelesen = await server.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
      return { status: gelesen.statusCode, html: gelesen.body };
    } finally {
      await server.close();
    }
  }

  /** Die echte Agenten-API des Kerns, mit einem echten Token. */
  async function api(anfrage: Anfrage): Promise<Antwort> {
    if (token === '') {
      const erzeugt = await instanz.befehl(['api-token-erzeugen', '--name', `wissen-sync-${String(Date.now())}`, '--scope', 'vorgang_lesen', '--scope', 'modul_schreiben']);
      token = /cpk_[A-Za-z0-9_-]+/.exec(erzeugt.ausgabe)?.[0] ?? '';
      expect([erzeugt.code, token === '']).toEqual([0, false]);
    }
    const server = app();
    try {
      await server.ready();
      const gelesen = await server.inject({
        method: anfrage.methode as 'GET' | 'POST',
        url: anfrage.url.pathname + anfrage.url.search,
        headers: { host: 'cockpit.example.org', authorization: `Bearer ${token}`, ...(anfrage.rumpf === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(anfrage.rumpf === undefined ? {} : { payload: anfrage.rumpf }),
      });
      return antwort(gelesen.json(), gelesen.statusCode);
    } finally {
      await server.close();
    }
  }

  async function lauf(vorlage: Workflow, agent: pg.Pool | pg.Client): Promise<void> {
    await ausfuehren(vorlage, {
      lauf: '1',
      http: (anfrage) => (anfrage.url.hostname === 'forgejo.example' ? Promise.resolve(forgejo(dateien, anfrage)) : api(anfrage)),
      sql: async (query, parameter) => (await agent.query<Record<string, unknown>>(query, parameter)).rows,
    });
  }

  /** Liste und Widget, wie sie in diesem Schema stehen. */
  async function inhalte(db: pg.Pool | pg.PoolClient, schema: 'cockpit' | 'wissen'): Promise<[Zeile[], Record<string, unknown>[]]> {
    const liste = (await db.query<Zeile>(`SELECT * FROM ${schema}.v_modul_wissen_idee ORDER BY id`)).rows;
    return [liste, (await db.query<Record<string, unknown>>(`SELECT * FROM ${schema}.v_modul_wissen_widget_offen`)).rows];
  }

  /** Die alten Views mit den Rechten der Rolle `cockpit`, wie das Cockpit sie las. */
  async function alteInhalte(): Promise<[Zeile[], Record<string, unknown>[]]> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE cockpit');
      return await inhalte(client, 'cockpit');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  const zeilenAlt = async (): Promise<Zeile[]> => (await pool.query<Zeile>(`SELECT ${ALTE_SPALTEN} FROM wissen.idee ORDER BY id`)).rows;

  const modulZeile = async (): Promise<unknown[]> =>
    (await pool.query('SELECT version::int, aktiv, paket_version, view_schema, herkunft FROM cockpit.modul WHERE kennung = $1 ORDER BY version', [KENNUNG])).rows;

  const passwortPruefwert = async (): Promise<unknown> =>
    (await pool.query<{ rolpassword: string | null; rolcanlogin: boolean }>("SELECT rolpassword, rolcanlogin FROM pg_authid WHERE rolname = 'wissen_agent'")).rows[0];

  /** Alles, was eine Installation ändern könnte. */
  async function stand(): Promise<unknown[]> {
    const abfragen = [
      `SELECT c.relname, c.relkind, pg_get_userbyid(c.relowner) AS eigner, c.relacl::text AS rechte, CASE WHEN c.relkind = 'v' THEN pg_get_viewdef(c.oid) END AS view
         FROM pg_class c WHERE c.relnamespace = 'wissen'::regnamespace ORDER BY 1`,
      `SELECT pg_get_userbyid(nspowner) AS eigner, nspacl::text AS rechte FROM pg_namespace WHERE nspname = 'wissen'`,
      'SELECT * FROM wissen._migration ORDER BY version',
      'SELECT * FROM wissen.idee ORDER BY id',
      'SELECT kennung, version, aktiv, pruefsumme, herkunft, paket_version, inhalt_summe FROM cockpit.modul ORDER BY version',
    ];
    const gelesen: unknown[] = [await passwortPruefwert()];
    for (const abfrage of abfragen) {
      gelesen.push((await pool.query<Record<string, unknown>>(abfrage)).rows);
    }
    return gelesen;
  }

  describe('in eine leere Datenbank', () => {
    it('installiert Schema, Migrationen, Views und Registry; die Seiten des Kerns zeigen das Modul', async () => {
      await installieren();
      await idee(pool, 'a-offen', { titel: 'Erste Idee' });
      expect(await modulZeile()).toEqual([
        { version: 1, aktiv: true, paket_version: '0.3.0', view_schema: 'wissen', herkunft: `github.com/Stefan39/cockpit-modul-wissen@${COMMIT}` },
      ]);
      const gebucht = await pool.query('SELECT version, herkunft, angewendet_von FROM wissen._migration ORDER BY version');
      expect(gebucht.rows).toEqual([1, 2, 3].map((version) => ({ version, herkunft: `github.com/Stefan39/cockpit-modul-wissen@${COMMIT}`, angewendet_von: 'wissen_modul' })));
      for (const datei of ['0001_idee', '0002_abgleich', '0003_rueckmeldung']) {
        const client = await pool.connect();
        try {
          await expect(client.query(readFileSync(`sql/wissen/${datei}.sql`, 'utf8'))).rejects.toThrow(/schon eingespielt/);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      }
      for (const url of ['/module/wissen', '/module/wissen/a-offen', '/widget/wissen.offen']) {
        const { status, html } = await seite(url);
        expect([url, status]).toEqual([url, 200]);
        expect(html).toContain(url.startsWith('/widget') ? 'Ohne Entscheidung' : 'Erste Idee');
      }
    });

    it('die Leserolle liest genau die beiden Views, sie gehören wissen_modul', async () => {
      await installieren();
      await idee(pool, 'a-offen');
      expect((await inhalte(instanz.leser as pg.Pool, 'wissen')).map((zeilen) => zeilen.length)).toEqual([1, 1]);
      for (const tabelle of ['idee', '_migration']) {
        await expect(instanz.leser.query(`SELECT * FROM wissen.${tabelle}`)).rejects.toThrow(/permission denied/);
      }
      const eigner = await pool.query<{ viewname: string; viewowner: string }>("SELECT viewname, viewowner FROM pg_views WHERE viewname LIKE 'v_modul_wissen_%' ORDER BY 1");
      expect(eigner.rows).toEqual(VIEWS.map((viewname) => ({ viewname, viewowner: 'wissen_modul' })));
    });

    it('die Agentenrolle bekommt genau die Rechte, die die Anweisungen der Vorlage brauchen', async () => {
      await installieren();
      expect(await passwortPruefwert()).toEqual({ rolpassword: null, rolcanlogin: false });
      expect(readdirSync('vorlagen/sql').sort()).toEqual(['idee-speichern.sql', 'ideen-lesen.sql', 'rueckmeldung-speichern.sql']);
      const agent = await instanz.agentZugang();
      const rechte = await pool.query<{ objekt: string; rechte: string }>(
        `SELECT n.nspname || '.' || c.relname AS objekt, string_agg(p.recht, ',' ORDER BY p.stelle) AS rechte
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) WITH ORDINALITY AS p(recht, stelle)
          WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
            AND has_schema_privilege('wissen_agent', n.oid, 'USAGE')
            AND CASE WHEN p.recht IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') THEN has_any_column_privilege('wissen_agent', c.oid, p.recht)
                     ELSE has_table_privilege('wissen_agent', c.oid, p.recht) END
          GROUP BY 1 ORDER BY 1`,
      );
      expect(rechte.rows).toEqual([{ objekt: 'wissen.idee', rechte: 'SELECT,INSERT,UPDATE' }]);
      for (const sql of ['DELETE FROM wissen.idee', 'SELECT id FROM cockpit."user"', 'CREATE TABLE wissen.fremd (x int)', 'SELECT * FROM wissen.v_modul_wissen_idee']) {
        await expect(agent.query(sql)).rejects.toThrow(/permission denied/);
      }
    });

    it('dieselbe Version noch einmal ändert nichts, auch nicht das Passwort des Agenten', async () => {
      await installieren();
      await instanz.agentZugang();
      await idee(pool, 'a-offen');
      const vorher = await stand();
      await installieren();
      expect(await stand()).toEqual(vorher);
    });
  });

  describe('Umstieg von 0.2.1 (von Hand eingerichtet)', () => {
    const PASSWORT = 'altes-passwort-des-agenten';
    let agent: pg.Client;

    async function vonHandEinrichten(): Promise<void> {
      await pool.query(`DO $$ BEGIN CREATE ROLE cockpit NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END; $$`);
      await pool.query('GRANT USAGE ON SCHEMA cockpit TO cockpit');
      await pool.query('GRANT SELECT ON cockpit.entscheidung, cockpit.auftrag TO cockpit');
      // 0.2.1 legte das Schema in 0001 selbst an.
      await fachMigrationenEinspielen(pool, `${ALT}/sql/wissen`, 'hand');
      for (const view of VIEWS) {
        await pool.query(readFileSync(`${ALT}/sql/cockpit/${view}.sql`, 'utf8'));
      }
      await pool.query(psqlEinsetzen(readFileSync(`${ALT}/rolle.sql`, 'utf8'), { agent_passwort: PASSWORT }));
      const eingespielt = await instanz.befehl(['modul-einspielen', '--herkunft', 'hand@fe298a6:cockpit-modul.yaml'], readFileSync(`${ALT}/cockpit-modul.yaml`, 'utf8'));
      expect([eingespielt.code, eingespielt.fehler]).toEqual([0, '']);
    }

    async function alsAltemAgenten(arbeit: () => Promise<void>): Promise<void> {
      agent = new pg.Client({ connectionString: adresseAls(testDatenbankUrl ?? '', 'wissen_agent', PASSWORT) });
      await agent.connect();
      try {
        await arbeit();
      } finally {
        await agent.end();
      }
    }

    const datei = (titel: string, status = 'open'): string => `---\ntitle: ${titel}\nstatus: ${status}\n---\n\nText zu ${titel}.\n`;

    async function erfassen(titel: string): Promise<void> {
      await pool.query(`INSERT INTO cockpit.erfassung (modul_kennung, werte, erfasst_von) VALUES ('wissen', $1, $2)`, [JSON.stringify({ titel, bereich: 'Technik' }), KONTO]);
    }

    /** Der Bestand, wie ihn die alte Vorlage in mehreren Läufen hinterlässt, mit noch nicht Übernommenem am Ende. */
    async function datenAnlegen(): Promise<void> {
      for (const name of ['offen', 'geplant', 'unreif', 'verworfen', 'zurueck', 'wieder', 'spaet', 'konflikt', 'repo-geplant', 'weg']) {
        dateien.set(`ideen/${name}.md`, datei(name, name === 'repo-geplant' ? 'planned' : 'open'));
      }
      dateien.set('ideen/erledigt.md', datei('erledigt', 'done'));
      await erfassen('Erfasst');
      await alsAltemAgenten(async () => {
        await lauf(ALTE_VORLAGE, agent);
        await entscheiden(pool, 'geplant', 'geplant');
        await entscheiden(pool, 'unreif', 'nicht_ausgereift');
        await entscheiden(pool, 'verworfen', 'verworfen');
        await entscheiden(pool, 'zurueck', 'verworfen');
        await entscheiden(pool, 'wieder', 'geplant');
        await lauf(ALTE_VORLAGE, agent);
        await entscheiden(pool, 'wieder', 'verworfen');
        await lauf(ALTE_VORLAGE, agent);
        await zuruecknehmen(pool, 'wieder');
        await zuruecknehmen(pool, 'zurueck');
        await lauf(ALTE_VORLAGE, agent);
        await auftrag(pool, 'geplant', { schluessel: 'ABC-7' });
        await auftrag(pool, 'repo-geplant', { weg: 'zurueckgezogen' });
        await auftrag(pool, 'repo-geplant', { schluessel: 'ABC-8' });
        await auftrag(pool, 'wieder', { weg: 'angenommen' });
        dateien.delete('ideen/weg.md');
        await lauf(ALTE_VORLAGE, agent);
        await lauf(ALTE_VORLAGE, agent);
      });
      // Nach dem letzten Lauf der alten Vorlage: noch nicht übertragen.
      await entscheiden(pool, 'spaet', 'geplant');
      await entscheiden(pool, 'erledigt', 'geplant');
      dateien.set('ideen/konflikt.md', `${dateien.get('ideen/konflikt.md') ?? ''}\nVon Hand ergänzt.\n`);
      await entscheiden(pool, 'konflikt', 'verworfen');
    }

    async function umsteigen(): Promise<void> {
      await instanz.einrichten(['wissen']);
      await installieren();
    }

    const spalten = (zeilen: Zeile[], ...namen: string[]): unknown[] => zeilen.map((z) => namen.map((n) => z[n]));

    it('ohne installer-sql --schema wissen lehnt der Installer ab und ändert nichts', async () => {
      await vonHandEinrichten();
      const ergebnis = await instanz.installieren(paketLesen());
      expect(ergebnis).toEqual({ ok: false, grund: expect.stringContaining('installer-sql --schema wissen') as string });
      expect(await modulZeile()).toEqual([expect.objectContaining({ aktiv: true, view_schema: null })]);
    });

    it('zwischen installer-sql und Installation: das alte Modul bleibt lesbar, der alte Agent schreibt weiter', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      const vorher = await alteInhalte();
      await instanz.einrichten(['wissen']);
      expect(await alteInhalte()).toEqual(vorher);
      expect((await seite('/module/wissen')).html).toContain('repo-geplant');
      dateien.set('ideen/neu-danach.md', datei('neu danach'));
      await alsAltemAgenten(() => lauf(ALTE_VORLAGE, agent));
      expect((await alteInhalte())[0].map((z) => z.id)).toContain('neu-danach');
    });

    it('die Installation ändert keine Zeile; die alte Vorlage läuft danach fehlerfrei weiter', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      const zeilen = await zeilenAlt();
      const pruefwert = await passwortPruefwert();

      await umsteigen();

      expect(await zeilenAlt()).toEqual(zeilen);
      expect((await pool.query('SELECT count(*)::int AS n FROM wissen.idee WHERE entscheidung IS NOT NULL OR entschieden_am IS NOT NULL OR ticket_url IS NOT NULL')).rows).toEqual([{ n: 0 }]);
      expect(await passwortPruefwert()).toEqual(pruefwert);
      expect((await pool.query('SELECT version, herkunft FROM wissen._migration WHERE version < 3 ORDER BY version')).rows).toEqual([
        { version: 1, herkunft: 'hand:wissen/0001_idee.sql' },
        { version: 2, herkunft: 'hand:wissen/0002_abgleich.sql' },
      ]);
      expect(await modulZeile()).toEqual([
        expect.objectContaining({ version: 1, aktiv: false, view_schema: null }),
        expect.objectContaining({ version: 2, aktiv: true, paket_version: '0.3.0', view_schema: 'wissen' }),
      ]);
      dateien.set('ideen/neu-danach.md', datei('neu danach'));
      await erfassen('Noch eine');
      await alsAltemAgenten(() => lauf(ALTE_VORLAGE, agent));
      expect((await inhalte(instanz.leser as pg.Pool, 'wissen'))[0].map((z) => z.id)).toEqual(expect.arrayContaining(['neu-danach', 'noch-eine']));
    });

    it('nach dem ersten Lauf der neuen Vorlage gleichen Liste und Widget den alten Views, Spalte für Spalte', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      const [vorher, widgetVorher] = await alteInhalte();
      expect(vorher.map((z) => z.id)).toContain('spaet');
      expect(vorher.filter((z) => z.ticket !== null).map((z) => z.id)).toEqual(['geplant', 'repo-geplant']);

      await umsteigen();
      await alsAltemAgenten(() => lauf(NEU, agent));

      const [liste, widget] = await inhalte(instanz.leser as pg.Pool, 'wissen');
      const [alt, widgetAlt] = await alteInhalte();
      expect(liste).toEqual(alt);
      expect(widget).toEqual(widgetAlt);
      // Auch gegenüber dem Stand vor dem Umstieg: Übertragen macht keine Zeile jünger. Der Konflikt wird jetzt gemeldet.
      expect(spalten(liste, 'id', 'status', 'stand', 'ticket')).toEqual(spalten(vorher, 'id', 'status', 'stand', 'ticket'));
      const ohneKonflikt = (z: Zeile[]): Zeile[] => z.filter((zeile) => zeile.id !== 'konflikt');
      expect(spalten(ohneKonflikt(liste), 'id', 'aktualisiert_am')).toEqual(spalten(ohneKonflikt(vorher), 'id', 'aktualisiert_am'));
      expect(widget).toEqual(widgetVorher);
      expect(dateien.get('ideen/spaet.md')).toContain('Entscheidung: geplant');
      expect(dateien.get('ideen/konflikt.md')).not.toContain('Entscheidung:');
      // Jetzt erst übertragen und nicht jünger als die Entscheidung: nicht mehr unter „Freigaben“. (Was die alte Vorlage schon
      // übertragen hatte, ist seither jünger, wie vor dem Umstieg auch.)
      const jung = await pool.query(
        `SELECT i.id FROM wissen.v_modul_wissen_idee i JOIN cockpit.entscheidung d ON d.vorgang_id = i.id AND d.zurueckgenommen_am IS NULL
          WHERE i.id IN ('spaet', 'erledigt') AND i.aktualisiert_am > d.entschieden_am`,
      );
      expect(jung.rows).toEqual([]);

      dateien.delete('ideen/konflikt.md');
      await alsAltemAgenten(() => lauf(NEU, agent));
      const danach = await zeilenAlt();
      await alsAltemAgenten(() => lauf(NEU, agent));
      expect(await zeilenAlt()).toEqual(danach);
      await installieren();
      expect((await seite('/module/wissen/geplant')).html).toContain('href="https://beispiel.atlassian.net/browse/ABC-7"');
    });

    it('eine zurückgenommene Entscheidung, die der Agent nie sah, verjüngt die Zeile nicht mehr (Grenze der API)', async () => {
      await vonHandEinrichten();
      dateien.set('ideen/fluechtig.md', datei('flüchtig'));
      await alsAltemAgenten(() => lauf(ALTE_VORLAGE, agent));
      await entscheiden(pool, 'fluechtig', 'verworfen');
      await zuruecknehmen(pool, 'fluechtig');
      const [vorher] = await alteInhalte();
      await umsteigen();
      await alsAltemAgenten(() => lauf(NEU, agent));
      const [liste] = await inhalte(instanz.leser as pg.Pool, 'wissen');
      expect(spalten(liste, 'id', 'status', 'stand', 'ticket')).toEqual(spalten(vorher, 'id', 'status', 'stand', 'ticket'));
      expect((liste[0]?.aktualisiert_am as Date) < (vorher[0]?.aktualisiert_am as Date)).toBe(true);
    });

    it('die alten Views und Rechte entfernen die Anweisungen aus dem Handbuch; das Modul läuft weiter', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      await umsteigen();
      const handbuch = readFileSync(HANDBUCH, 'utf8');
      for (const muster of [/DROP VIEW cockpit\.[^;]+;/, /REVOKE ALL ON wissen\.[^;]+;/, /REVOKE ALL ON SCHEMA wissen[^;]+;/]) {
        const anweisung = muster.exec(handbuch)?.[0];
        expect(anweisung).toBeDefined();
        await pool.query(anweisung ?? '');
      }
      expect((await pool.query("SELECT viewname FROM pg_views WHERE schemaname = 'cockpit' AND viewname LIKE 'v_modul_wissen_%'")).rows).toEqual([]);
      const rechte = await pool.query(
        `SELECT has_schema_privilege('cockpit', 'wissen', 'USAGE') AS schema, has_table_privilege('cockpit', 'wissen.idee', 'SELECT') AS idee,
                has_table_privilege('cockpit', 'wissen._migration', 'SELECT') AS migration`,
      );
      expect(rechte.rows).toEqual([{ schema: false, idee: false, migration: false }]);
      await alsAltemAgenten(() => lauf(NEU, agent));
      await installieren();
      expect((await seite('/module/wissen')).html).toContain('repo-geplant');
    });
  });

  it('die neue Vorlage scheitert laut an einem Schema ohne 0003 und schreibt nichts', async () => {
    await pool.query('CREATE SCHEMA wissen');
    await fachMigrationenEinspielen(pool, `${ALT}/sql/wissen`, 'hand');
    dateien.set('ideen/a.md', '---\ntitle: A\n---\n');
    const vorher = [...dateien];
    await expect(lauf(NEU, pool)).rejects.toThrow(/column "entscheidung" does not exist/);
    expect([...dateien]).toEqual(vorher);
    expect((await pool.query('SELECT id FROM wissen.idee')).rowCount).toBe(0);
  });
});
