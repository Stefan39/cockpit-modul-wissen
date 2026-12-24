/**
 * Das Modul gegen eine echte PostgreSQL mit den Kern-Migrationen: Fachmigration, Views, Einspielen über das
 * Server-Kommando `modul-einspielen` des Kerns, die Stände der View, das Widget und die Rechte der Rolle `cockpit`.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`); ohne die Variable übersprungen, und das zählt nicht als grün.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Rolle, Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { cliAusfuehren } from '@stefan39/cockpit/cli/befehle';
import { buildApp } from '@stefan39/cockpit/server/app';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { auftrag, DEMO_DATEI, entscheiden, idee, KONTO, kontoAnlegen, MANIFEST_DATEI, rolleCockpitVorbereiten, wissenNeuEinspielen } from './hilfen.js';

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
  let pool: pg.Pool;
  let lauf = 0;

  /** Wie auf dem Server; je Aufruf eine neue Herkunft, sonst wäre ein zweiter Aufruf mit gleichem Text „unverändert“ und prüfte nichts. */
  async function einspielen(): Promise<{ code: number; fehler: string }> {
    const fehler: string[] = [];
    lauf += 1;
    const code = await cliAusfuehren(['modul-einspielen', '--herkunft', `cockpit-modul-wissen@test${String(lauf)}:cockpit-modul.yaml`], {
      pool,
      basisUrl: 'https://cockpit.example.org',
      ausgabe: () => undefined,
      fehlerausgabe: (text) => fehler.push(text),
      eingabeLesen: () => Promise.resolve(readFileSync(MANIFEST_DATEI, 'utf8')),
    });
    return { code, fehler: fehler.join('\n') };
  }

  async function zeilen(): Promise<Zeile[]> {
    return (await pool.query<Zeile>('SELECT id, status, stand FROM cockpit.v_modul_wissen_idee ORDER BY id')).rows;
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
    return (await pool.query<WidgetZeile>('SELECT titel, wert, einheit, hinweis, stand FROM cockpit.v_modul_wissen_widget_offen LIMIT 6')).rows;
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatenbankUrl });
    await rolleCockpitVorbereiten(pool);
    await kontoAnlegen(pool);
  });

  beforeEach(async () => {
    await wissenNeuEinspielen(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('Einspielen', () => {
    it('modul-einspielen nimmt das Manifest an: Schema, Kernversion, Fachmigration und View-Vertrag', async () => {
      const ergebnis = await einspielen();
      expect(ergebnis).toEqual({ code: 0, fehler: '' });
      const modul = await pool.query<{ manifest_version: string }>("SELECT manifest ->> 'version' AS manifest_version FROM cockpit.modul WHERE kennung = 'wissen' AND aktiv");
      expect(modul.rows[0]?.manifest_version).toBe('0.2.0');
    });

    it('lehnt ab, solange die Fachmigration fehlt', async () => {
      await pool.query('DROP VIEW cockpit.v_modul_wissen_idee, cockpit.v_modul_wissen_widget_offen');
      await pool.query('DROP SCHEMA wissen CASCADE');
      const ergebnis = await einspielen();
      expect(ergebnis.code).toBe(1);
      expect(ergebnis.fehler).toContain('wissen._migration fehlt');
    });

    it('bucht die Fachmigrationen 0001 und 0002 und lässt sie nicht doppelt laufen', async () => {
      const gebucht = await pool.query<{ version: number; herkunft: string }>('SELECT version, herkunft FROM wissen._migration ORDER BY version');
      expect(gebucht.rows).toEqual([
        { version: 1, herkunft: 'test:wissen/0001_idee.sql' },
        { version: 2, herkunft: 'test:wissen/0002_abgleich.sql' },
      ]);
      for (const datei of ['sql/wissen/0001_idee.sql', 'sql/wissen/0002_abgleich.sql']) {
        const client = await pool.connect();
        try {
          await expect(client.query(readFileSync(datei, 'utf8'))).rejects.toThrow(/schon eingespielt/);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      }
    });
  });

  describe('Status aus Repo-Stand und geltender Entscheidung', () => {
    it('offen ohne Entscheidung ist rot, nicht ausgereift gelb, geplant und verworfen grün', async () => {
      await idee(pool, 'a-offen');
      await idee(pool, 'b-unreif');
      await idee(pool, 'c-geplant');
      await idee(pool, 'd-verworfen');
      await entscheiden(pool, 'b-unreif', 'nicht_ausgereift');
      await entscheiden(pool, 'c-geplant', 'geplant');
      await entscheiden(pool, 'd-verworfen', 'verworfen');
      expect(await zeilen()).toEqual([
        { id: 'a-offen', status: 'rot', stand: 'Offen' },
        { id: 'b-unreif', status: 'gelb', stand: 'Nicht ausgereift' },
        { id: 'c-geplant', status: 'gruen', stand: 'Geplant' },
        { id: 'd-verworfen', status: 'gruen', stand: 'Verworfen' },
      ]);
    });

    it('es gilt die jüngste nicht zurückgenommene Entscheidung', async () => {
      await idee(pool, 'a-zurueck');
      await idee(pool, 'b-neu');
      await entscheiden(pool, 'a-zurueck', 'verworfen', true);
      await entscheiden(pool, 'b-neu', 'nicht_ausgereift');
      await entscheiden(pool, 'b-neu', 'geplant');
      expect(await zeilen()).toEqual([
        { id: 'a-zurueck', status: 'rot', stand: 'Offen' },
        { id: 'b-neu', status: 'gruen', stand: 'Geplant' },
      ]);
    });

    it('ohne Entscheidung zählt der Stand aus dem Repo; „erledigt“ im Repo geht jeder Entscheidung vor', async () => {
      await idee(pool, 'a-repo-geplant', { status: 'geplant' });
      await idee(pool, 'b-repo-unreif', { status: 'nicht_ausgereift' });
      await idee(pool, 'c-erledigt', { status: 'erledigt' });
      await entscheiden(pool, 'c-erledigt', 'geplant');
      expect(await zeilen()).toEqual([
        { id: 'a-repo-geplant', status: 'gruen', stand: 'Geplant' },
        { id: 'b-repo-unreif', status: 'gelb', stand: 'Nicht ausgereift' },
        { id: 'c-erledigt', status: 'gruen', stand: 'Erledigt' },
      ]);
    });

    it('Entscheidungen anderer Module zählen nicht', async () => {
      await idee(pool, 'a-fremd');
      await pool.query(`INSERT INTO cockpit.entscheidung (modul_kennung, vorgang_id, wert, entschieden_von) VALUES ('auswahl', 'a-fremd', 'geplant', 'konto-wissen-test')`);
      try {
        expect(await zeilen()).toEqual([{ id: 'a-fremd', status: 'rot', stand: 'Offen' }]);
      } finally {
        await pool.query("DELETE FROM cockpit.entscheidung WHERE modul_kennung = 'auswahl' AND vorgang_id = 'a-fremd'");
      }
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

    it('zeigt den Bereich mit deutschem Wort und aktualisiert_am als jüngste Änderung', async () => {
      await idee(pool, 'a-bereich', { bereich: 'vertrieb', vor: '2 days' });
      await idee(pool, 'b-ohne', { bereich: null, vor: '2 days' });
      await entscheiden(pool, 'a-bereich', 'geplant');
      const gelesen = await pool.query<{ id: string; bereich: string | null; frisch: boolean }>(
        "SELECT id, bereich, aktualisiert_am > now() - interval '1 minute' AS frisch FROM cockpit.v_modul_wissen_idee ORDER BY id",
      );
      expect(gelesen.rows).toEqual([
        { id: 'a-bereich', bereich: 'Vertrieb', frisch: true },
        { id: 'b-ohne', bereich: null, frisch: false },
      ]);
    });
  });

  describe('Spalte „ticket“', () => {
    it('zeigt den Link eines erledigten Auftrags, sonst nichts', async () => {
      for (const id of ['a-erledigt', 'b-offen', 'c-angenommen', 'd-zurueckgezogen', 'e-ohne', 'f-fremd', 'g-andere-kennung', 'h-erneut']) {
        await idee(pool, id, { status: 'geplant' });
      }
      await auftrag(pool, 'a-erledigt', { schluessel: 'ABC-7' });
      await auftrag(pool, 'b-offen', { weg: 'offen' });
      await auftrag(pool, 'c-angenommen', { weg: 'angenommen' });
      await auftrag(pool, 'd-zurueckgezogen', { weg: 'zurueckgezogen' });
      await auftrag(pool, 'f-fremd', { von: 'auswahl' });
      await auftrag(pool, 'g-andere-kennung', { kennung: 'anderes' });
      await auftrag(pool, 'h-erneut', { weg: 'zurueckgezogen' });
      await auftrag(pool, 'h-erneut', { schluessel: 'ABC-8' });
      const gelesen = await pool.query<{ id: string; ticket: string | null }>('SELECT id, ticket FROM cockpit.v_modul_wissen_idee ORDER BY id');
      expect(gelesen.rows.map((zeile) => [zeile.id, zeile.ticket])).toEqual([
        ['a-erledigt', 'https://beispiel.atlassian.net/browse/ABC-7'],
        ['b-offen', null],
        ['c-angenommen', null],
        ['d-zurueckgezogen', null],
        ['e-ohne', null],
        ['f-fremd', null],
        ['g-andere-kennung', null],
        ['h-erneut', 'https://beispiel.atlassian.net/browse/ABC-8'],
      ]);
    });
  });

  describe('Widget „Ideen warten auf Entscheidung“', () => {
    it('zählt nur Ideen ohne geltende Entscheidung, ohne gelöschte', async () => {
      await idee(pool, 'a-offen', { vor: '3 days' });
      await idee(pool, 'b-offen');
      await idee(pool, 'c-geplant');
      await idee(pool, 'd-unreif');
      await idee(pool, 'e-zurueckgenommen');
      await idee(pool, 'f-geloescht', { geloescht: true });
      await idee(pool, 'g-repo-geplant', { status: 'geplant' });
      await entscheiden(pool, 'c-geplant', 'geplant');
      await entscheiden(pool, 'd-unreif', 'nicht_ausgereift');
      await entscheiden(pool, 'e-zurueckgenommen', 'verworfen', true);
      const [zeile, ...rest] = await widget();
      expect(rest).toEqual([]);
      expect(zeile?.titel).toBe('Ohne Entscheidung');
      expect(zeile?.wert).toBe(3);
      expect(zeile?.einheit).toBe('Ideen');
      expect(zeile?.hinweis).toMatch(/^Älteste wartet seit \d{2}\.\d{2}\.\d{4}$/);
    });

    it('zeigt ohne offene Ideen eine Zeile mit 0', async () => {
      await idee(pool, 'a-geplant');
      await entscheiden(pool, 'a-geplant', 'geplant');
      expect(await widget()).toEqual([{ titel: 'Ohne Entscheidung', wert: 0, einheit: 'Ideen', hinweis: null, stand: null }]);
    });

    it('sagt „Idee“ bei genau einer', async () => {
      await idee(pool, 'a-offen');
      expect((await widget())[0]?.einheit).toBe('Idee');
    });
  });

  describe('Rechte und Löschsperre', () => {
    it('die Rolle cockpit liest beide Views und die Buchführung, schreibt aber nichts in wissen', async () => {
      await idee(pool, 'a-offen');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE cockpit');
        expect((await client.query('SELECT id FROM cockpit.v_modul_wissen_idee')).rowCount).toBe(1);
        expect((await client.query('SELECT wert FROM cockpit.v_modul_wissen_widget_offen')).rowCount).toBe(1);
        expect((await client.query('SELECT version FROM wissen._migration')).rowCount).toBe(2);
        expect((await client.query('SELECT id FROM cockpit.auftrag')).rowCount).toBe(0);
        await expect(client.query("UPDATE wissen.idee SET titel = 'x'")).rejects.toThrow(/permission denied/);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('die Views gehören der Rolle cockpit', async () => {
      const eigner = await pool.query<{ viewname: string; viewowner: string }>(
        "SELECT viewname, viewowner FROM pg_views WHERE schemaname = 'cockpit' AND viewname LIKE 'v_modul_wissen_%' ORDER BY viewname",
      );
      expect(eigner.rows).toEqual([
        { viewname: 'v_modul_wissen_idee', viewowner: 'cockpit' },
        { viewname: 'v_modul_wissen_widget_offen', viewowner: 'cockpit' },
      ]);
    });

    it('Ideen und Buchführung werden nie gelöscht, nur markiert', async () => {
      await idee(pool, 'a-offen');
      await expect(pool.query("DELETE FROM wissen.idee WHERE id = 'a-offen'")).rejects.toThrow(/nie_loeschen/);
      await expect(pool.query('DELETE FROM wissen._migration')).rejects.toThrow(/nie_loeschen/);
      await expect(
        pool.query("UPDATE wissen.idee SET geloescht_am = now() WHERE id = 'a-offen'"),
      ).rejects.toThrow(/idee_loeschmarke_vollstaendig/);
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
    async function seite(rolle: Rolle, url: string): Promise<{ status: number; html: string }> {
      const zugang: Zugang = { angemeldet: true, rolle, zweiterFaktorAktiv: true, benutzerId: KONTO };
      const app = buildApp({ nodeEnv: 'test' }, { pool, jetzt: () => new Date(), sitzungLesen: MIT_FAKTOR, zugangLesen: () => Promise.resolve(zugang) });
      try {
        await app.ready();
        const antwort = await app.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
        return { status: antwort.statusCode, html: antwort.body };
      } finally {
        await app.close();
      }
    }

    beforeEach(async () => {
      expect((await einspielen()).code).toBe(0);
      await idee(pool, 'a-offen', { titel: 'Suche <b>besser</b> machen', beschreibung: '## Nutzen\n* <script>x</script>' });
    });

    it('der Betriebs-Admin sieht die Liste mit Knopf „Idee erfassen“, alles maskiert', async () => {
      const { status, html } = await seite('betriebs_admin', '/module/wissen');
      expect(status).toBe(200);
      expect(html).toContain('Suche &lt;b&gt;besser&lt;/b&gt; machen');
      expect(html).not.toContain('<b>besser</b>');
      expect(html).toContain('Idee erfassen');
    });

    it('die Detailseite zeigt Stand, Beschreibung und die Entscheidungskarte mit drei Optionen', async () => {
      const { status, html } = await seite('betriebs_admin', '/module/wissen/a-offen');
      expect(status).toBe(200);
      expect(html).toContain('Nicht ausgereift – zur Überarbeitung');
      expect(html).toContain('Verwerfen');
      expect(html).toContain('Planen');
      expect(html).not.toContain('<script>x</script>');
    });

    it('die Liste filtert nach Stand und Bereich', async () => {
      await idee(pool, 'b-geplant', { titel: 'Geplante Sache', status: 'geplant', bereich: 'betrieb' });
      const nachStand = await seite('betriebs_admin', '/module/wissen?f_stand=Geplant');
      expect(nachStand.html).toContain('Filtern');
      expect(nachStand.html).toContain('Geplante Sache');
      expect(nachStand.html).not.toContain('Suche &lt;b&gt;');
      const nachBereich = await seite('betriebs_admin', '/module/wissen?f_bereich=Technik');
      expect(nachBereich.html).toContain('Suche &lt;b&gt;');
      expect(nachBereich.html).not.toContain('Geplante Sache');
    });

    it('„Ticket erzeugen“ steht nur an geplanten Ideen, solange das Modul Tickets die Fähigkeit anbietet', async () => {
      await idee(pool, 'b-geplant', { status: 'geplant' });
      expect((await seite('betriebs_admin', '/module/wissen/b-geplant')).html).not.toContain('Ticket erzeugen');
      await ticketsModulEinspielen();
      try {
        expect((await seite('betriebs_admin', '/module/wissen/b-geplant')).html).toContain('Ticket erzeugen');
        expect((await seite('betriebs_admin', '/module/wissen/a-offen')).html).not.toContain('Ticket erzeugen');
        expect((await seite('betrieb_mitarbeiter', '/module/wissen/b-geplant')).html).not.toContain('Ticket erzeugen');
      } finally {
        await pool.query("UPDATE cockpit.modul SET aktiv = false, aktiv_seit = NULL WHERE kennung = 'tickets' AND aktiv");
      }
    });

    it('die Detailseite verlinkt das Ticket eines erledigten Auftrags in neuem Tab', async () => {
      await idee(pool, 'b-geplant', { status: 'geplant' });
      await auftrag(pool, 'b-geplant', { schluessel: 'ABC-9' });
      const { html } = await seite('betriebs_admin', '/module/wissen/b-geplant');
      expect(html).toContain('href="https://beispiel.atlassian.net/browse/ABC-9"');
      expect(html).toContain('noopener noreferrer');
    });

    it('ein Mitarbeiter ohne eigene Rolle sieht die Ideen, aber weder Erfassen noch Entscheiden', async () => {
      const liste = await seite('betrieb_mitarbeiter', '/module/wissen');
      expect(liste.status).toBe(200);
      expect(liste.html).toContain('Suche &lt;b&gt;besser&lt;/b&gt; machen');
      expect(liste.html).not.toContain('Idee erfassen');
      const detail = await seite('betrieb_mitarbeiter', '/module/wissen/a-offen');
      expect(detail.status).toBe(200);
      expect(detail.html).not.toContain('Nicht ausgereift – zur Überarbeitung');
    });
  });

  describe('Demo-Daten', () => {
    it('lassen sich einspielen und erscheinen in der View', async () => {
      await pool.query(readFileSync(DEMO_DATEI, 'utf8'));
      const stände = (await zeilen()).map((zeile) => zeile.stand);
      expect(stände.length).toBeGreaterThanOrEqual(5);
      expect(new Set(stände)).toEqual(new Set(['Offen', 'Nicht ausgereift', 'Geplant', 'Verworfen', 'Erledigt']));
    });
  });
});
