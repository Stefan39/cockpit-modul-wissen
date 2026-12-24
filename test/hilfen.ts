/**
 * Gemeinsame Hilfen der Datenbank-Tests: Fachschema `wissen` frisch einspielen, Views anlegen, Ideen und Entscheidungen
 * schreiben. Kein Testfall.
 *
 * **Rolle `cockpit`:** Die Fachmigration gibt ihr Leserechte, die Views gehören ihr (wie auf einer Instanz). In der
 * Testdatenbank gehören die Tabellen des Kerns aber dem Testbenutzer; damit die View wie im Betrieb mit den Rechten von
 * `cockpit` liest, bekommt die Rolle hier, was sie auf einer Instanz als Eigentümerin von `cockpit.*` ohnehin hat.
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { fachMigrationenEinspielen } from '@stefan39/cockpit/testen/fach-migrationen';

export const MANIFEST_DATEI = 'cockpit-modul.yaml';
export const FACH_ORDNER = 'sql/wissen';
export const VIEW_DATEIEN = ['sql/cockpit/v_modul_wissen_idee.sql', 'sql/cockpit/v_modul_wissen_widget_offen.sql'] as const;
export const DEMO_DATEI = 'demo/ideen.sql';

/** Legt die Rolle `cockpit` an, falls sie fehlt (Cluster-weit, gleichzeitige Worker eingeschlossen), und gibt ihr die Kernrechte. */
export async function rolleCockpitVorbereiten(pool: pg.Pool): Promise<void> {
  await pool.query(`DO $$
    BEGIN
      CREATE ROLE cockpit NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      NULL;
    END;
  $$`);
  await pool.query('GRANT USAGE ON SCHEMA cockpit TO cockpit');
  await pool.query('GRANT SELECT ON cockpit.entscheidung, cockpit.auftrag TO cockpit');
}

/** Entfernt Views und Schema `wissen` (nur in der Testdatenbank), spielt die Fachmigrationen und die Views neu ein. */
export async function wissenNeuEinspielen(pool: pg.Pool): Promise<void> {
  await pool.query('DROP VIEW IF EXISTS cockpit.v_modul_wissen_idee, cockpit.v_modul_wissen_widget_offen');
  await pool.query('DROP SCHEMA IF EXISTS wissen CASCADE');
  await pool.query("DELETE FROM cockpit.entscheidung WHERE modul_kennung = 'wissen'");
  // Aufträge lassen sich nicht löschen (Trigger); `TRUNCATE` geht daran vorbei, nur in der Testdatenbank.
  await pool.query('TRUNCATE cockpit.auftrag');
  await fachMigrationenEinspielen(pool, FACH_ORDNER, 'test');
  for (const datei of VIEW_DATEIEN) {
    await pool.query(readFileSync(datei, 'utf8'));
  }
}

export interface IdeeWunsch {
  readonly titel?: string;
  readonly status?: string;
  readonly bereich?: string | null;
  readonly beschreibung?: string | null;
  /** Vor wie langer Zeit zuletzt geändert, als Postgres-Intervall. */
  readonly vor?: string;
  readonly geloescht?: boolean;
}

/** Schreibt eine Idee, wie es der Agent täte; `id` ist zugleich der Slug der Datei. */
export async function idee(pool: pg.Pool, id: string, wunsch: IdeeWunsch = {}): Promise<void> {
  await pool.query(
    `INSERT INTO wissen.idee (id, pfad, titel, beschreibung, bereich, status, aktualisiert_am, erstellt_am, geloescht_am, geloescht_von)
     VALUES ($1, 'ideen/' || $1 || '.md', $2, $3, $4, $5, now() - $6::interval, now() - $6::interval,
             CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN 'wissen-sync' END)`,
    [id, wunsch.titel ?? `Idee ${id}`, wunsch.beschreibung === undefined ? 'Worum es geht.' : wunsch.beschreibung, wunsch.bereich === undefined ? 'technik' : wunsch.bereich, wunsch.status ?? 'offen', wunsch.vor ?? '1 minute', wunsch.geloescht === true],
  );
}

export const KONTO = 'konto-wissen-test';

/** Ein Konto für Entscheidungen (Fremdschlüssel `entschieden_von`). */
export async function kontoAnlegen(pool: pg.Pool): Promise<void> {
  await pool.query(
    `INSERT INTO cockpit."user" (id, name, email, "emailVerified", rolle) VALUES ($1, 'Erika Beispiel', $2, true, 'betriebs_admin')
     ON CONFLICT (id) DO NOTHING`,
    [KONTO, `${KONTO}@example.org`],
  );
}

/** Eine Entscheidung im Cockpit, wie sie die Karte speichert; mit `zurueck` gleich wieder zurückgenommen. */
export async function entscheiden(pool: pg.Pool, vorgang: string, wert: string, zurueck = false): Promise<void> {
  await pool.query(
    `INSERT INTO cockpit.entscheidung (modul_kennung, vorgang_id, wert, entschieden_von, zurueckgenommen_von, zurueckgenommen_am)
     VALUES ('wissen', $1, $2, $3, CASE WHEN $4 THEN $3 END, CASE WHEN $4 THEN now() END)`,
    [vorgang, wert, KONTO, zurueck],
  );
}

export interface AuftragWunsch {
  readonly von?: string;
  readonly kennung?: string;
  /** Wie weit der Auftrag gegangen ist. */
  readonly weg?: 'offen' | 'angenommen' | 'erledigt' | 'zurueckgezogen';
  readonly schluessel?: string;
}

/** Ein Auftrag an das Modul „Tickets“, über dieselben Übergänge wie im Cockpit (der Trigger lässt nur diese zu). */
export async function auftrag(pool: pg.Pool, vorgang: string, wunsch: AuftragWunsch = {}): Promise<void> {
  const weg = wunsch.weg ?? 'erledigt';
  const schluessel = wunsch.schluessel ?? 'ABC-1';
  const angelegt = await pool.query<{ id: string }>(
    `INSERT INTO cockpit.auftrag (von_modul, vorgang_id, kennung, an_modul, faehigkeit, inhalt, domains, beauftragt_von)
     VALUES ($1, $2, $3, 'tickets', 'ticket', '{"titel": "Titel", "beschreibung": null}', '{atlassian.net}', $4) RETURNING id`,
    [wunsch.von ?? 'wissen', vorgang, wunsch.kennung ?? 'ticket', KONTO],
  );
  const id = angelegt.rows[0]?.id;
  if (weg === 'zurueckgezogen') {
    await pool.query('UPDATE cockpit.auftrag SET geloescht_am = now(), geloescht_von = $2 WHERE id = $1', [id, KONTO]);
  }
  if (weg === 'angenommen' || weg === 'erledigt') {
    await pool.query('UPDATE cockpit.auftrag SET angenommen_am = now() WHERE id = $1', [id]);
  }
  if (weg === 'erledigt') {
    await pool.query('UPDATE cockpit.auftrag SET erledigt_am = now(), ergebnis_schluessel = $2, ergebnis_url = $3 WHERE id = $1', [
      id,
      schluessel,
      `https://beispiel.atlassian.net/browse/${schluessel}`,
    ]);
  }
}
