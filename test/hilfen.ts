/**
 * Gemeinsame Hilfen der Tests: Dateinamen, Ideen schreiben (wie der Agent) und, was ein Mensch im Cockpit tut: entscheiden,
 * beauftragen. Kein Testfall. Installiert wird in `instanz.ts`.
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';

export const MANIFEST_DATEI = 'cockpit-modul.yaml';
export const VIEW_DATEIEN = ['sql/views/v_modul_wissen_idee.sql', 'sql/views/v_modul_wissen_widget_offen.sql'] as const;
export const DEMO_DATEI = 'demo/ideen.sql';

export const KERN_VERSION = (JSON.parse(readFileSync('node_modules/@stefan39/cockpit/package.json', 'utf8')) as { version: string }).version;

/** Leert die Fachtabellen (nur in der Testdatenbank; die Löschsperre gilt für DELETE, nicht für TRUNCATE). */
export async function ideenLeeren(pool: pg.Pool): Promise<void> {
  await pool.query('TRUNCATE wissen.idee, wissen.meldung, wissen.ticket');
}

export interface IdeeWunsch {
  readonly titel?: string;
  readonly status?: string;
  readonly bereich?: string | null;
  readonly beschreibung?: string | null;
  /** Die übertragene Entscheidung; ohne `entschiedenVor` gerade eben. */
  readonly entscheidung?: string;
  /** Vor wie langer Zeit entschieden, als Postgres-Intervall. */
  readonly entschiedenVor?: string;
  readonly ticketUrl?: string;
  /** Die Schlüssel aus der Datei. */
  readonly tickets?: string;
  /** Vor wie langer Zeit zuletzt geändert, als Postgres-Intervall. */
  readonly vor?: string;
  readonly geloescht?: boolean;
}

/** Schreibt eine Idee, wie es der Agent täte; `id` ist zugleich der Slug der Datei. */
export async function idee(pool: pg.Pool, id: string, wunsch: IdeeWunsch = {}): Promise<void> {
  await pool.query(
    `INSERT INTO wissen.idee (id, pfad, titel, beschreibung, bereich, status, aktualisiert_am, erstellt_am, geloescht_am, geloescht_von,
                              entscheidung, entschieden_am, ticket_url, tickets)
     VALUES ($1, 'ideen/' || $1 || '.md', $2, $3, $4, $5, now() - $6::interval, now() - $6::interval,
             CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN 'wissen-sync' END,
             $8, CASE WHEN $8::text IS NOT NULL THEN now() - $9::interval END, $10, $11)`,
    [
      id,
      wunsch.titel ?? `Idee ${id}`,
      wunsch.beschreibung === undefined ? 'Worum es geht.' : wunsch.beschreibung,
      wunsch.bereich === undefined ? 'technik' : wunsch.bereich,
      wunsch.status ?? 'offen',
      wunsch.vor ?? '1 minute',
      wunsch.geloescht === true,
      wunsch.entscheidung ?? null,
      wunsch.entschiedenVor ?? '0 seconds',
      wunsch.ticketUrl ?? null,
      wunsch.tickets ?? null,
    ],
  );
}

/** Ein Ticket, wie der Agent es zuletzt in Jira sah. `status: null` = Jira kennt es nicht. */
export async function ticket(pool: pg.Pool, schluessel: string, status: string | null, fertigVor?: string): Promise<void> {
  await pool.query(
    `INSERT INTO wissen.ticket (schluessel, status, fertig, fertig_seit, geprueft_am) VALUES ($1, $2, $3::text IS NOT NULL, now() - $3::interval, now())
     ON CONFLICT (schluessel) DO UPDATE SET status = EXCLUDED.status, fertig = EXCLUDED.fertig, fertig_seit = EXCLUDED.fertig_seit`,
    [schluessel, status, fertigVor ?? null],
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

/** Eine Entscheidung im Cockpit, wie sie die Karte speichert, auf Wunsch mit Begründung. */
export async function entscheiden(pool: pg.Pool, vorgang: string, wert: string, begruendung?: string): Promise<void> {
  const angelegt = await pool.query<{ id: string }>(
    `INSERT INTO cockpit.entscheidung (modul_kennung, vorgang_id, wert, entschieden_von) VALUES ('wissen', $1, $2, $3) RETURNING id`,
    [vorgang, wert, KONTO],
  );
  if (begruendung !== undefined) {
    await pool.query('INSERT INTO cockpit.entscheidung_begruendung (entscheidung_id, text) VALUES ($1, $2)', [angelegt.rows[0]?.id, begruendung]);
  }
}

/** Nimmt die geltende Entscheidung zurück, wie der Knopf im Cockpit. */
export async function zuruecknehmen(pool: pg.Pool, vorgang: string): Promise<void> {
  await pool.query(
    `UPDATE cockpit.entscheidung SET zurueckgenommen_von = $2, zurueckgenommen_am = now()
      WHERE id = (SELECT max(id) FROM cockpit.entscheidung WHERE modul_kennung = 'wissen' AND vorgang_id = $1 AND zurueckgenommen_am IS NULL)`,
    [vorgang, KONTO],
  );
}

export interface AuftragWunsch {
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
     VALUES ('wissen', $1, 'ticket', 'tickets', 'ticket', '{"titel": "Titel", "beschreibung": null}', '{atlassian.net}', $2) RETURNING id`,
    [vorgang, KONTO],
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
