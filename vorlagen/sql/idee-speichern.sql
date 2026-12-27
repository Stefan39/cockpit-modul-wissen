-- n8n-Knoten „Idee speichern“ (Vorlage wissen-sync): ein Upsert aus `planen` als JSON im ersten Parameter,
-- Base64-kodiert (`upsertParameter`; so zerlegt n8n ihn nicht an Kommas), oder `null`: nichts zu tun.
-- Schreibt nur, wenn sich etwas ändert (sonst bleibt `aktualisiert_am` stehen), und liefert immer genau eine Zeile, damit der
-- Workflow mit der Quittung weiterläuft. Der Ersteller und der erste Löschzeitpunkt bleiben, wenn sie schon
-- gesetzt sind. Nie DELETE.
-- `entscheidung`, `entschieden_am`, `ticket_url` schreibt die Anweisung nur beim Anlegen (eine neue Zeile gibt es für
-- „Rückmeldung speichern“ noch nicht), sonst nie. Mit `still` überträgt der Upsert nur eine Entscheidung aus dem Cockpit
-- ins Repo: `aktualisiert_am` bleibt, sonst wäre die Zeile jünger als die Entscheidung und wieder eine Aufgabe.
-- `meldungen` (Schlüssel und Rumpf) legt dieselbe Anweisung in `wissen.meldung` ab, jeden Schlüssel nur einmal: entweder steht
-- beides oder nichts. Eine Meldung ohne Idee kommt ohne `id`.
WITH eingabe AS (
    SELECT j FROM (SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j) e WHERE jsonb_typeof(j) = 'object'
), geschrieben AS (
    INSERT INTO wissen.idee AS i
           (id, pfad, titel, beschreibung, bereich, status, verlauf, erstellt_von_konto, blob_sha, konflikt, geloescht_am, geloescht_von,
            tickets, entscheidung, entschieden_am, ticket_url)
    SELECT j ->> 'id', j ->> 'pfad', j ->> 'titel', j ->> 'beschreibung', j ->> 'bereich', j ->> 'status', j ->> 'verlauf',
           j ->> 'erstellt_von_konto', j ->> 'blob_sha', j ->> 'konflikt', (j ->> 'geloescht_am')::timestamptz, j ->> 'geloescht_von',
           j ->> 'tickets', j ->> 'entscheidung', (j ->> 'entschieden_am')::timestamptz, j ->> 'ticket_url'
      FROM eingabe
     WHERE j ->> 'id' IS NOT NULL
    ON CONFLICT (id) DO UPDATE
       SET pfad = EXCLUDED.pfad,
           titel = EXCLUDED.titel,
           beschreibung = EXCLUDED.beschreibung,
           bereich = EXCLUDED.bereich,
           status = EXCLUDED.status,
           verlauf = EXCLUDED.verlauf,
           erstellt_von_konto = coalesce(i.erstellt_von_konto, EXCLUDED.erstellt_von_konto),
           blob_sha = EXCLUDED.blob_sha,
           konflikt = EXCLUDED.konflikt,
           tickets = EXCLUDED.tickets,
           geloescht_am = CASE WHEN EXCLUDED.geloescht_am IS NULL THEN NULL ELSE coalesce(i.geloescht_am, EXCLUDED.geloescht_am) END,
           geloescht_von = CASE WHEN EXCLUDED.geloescht_am IS NULL THEN NULL ELSE coalesce(i.geloescht_von, EXCLUDED.geloescht_von) END,
           aktualisiert_am = CASE WHEN EXISTS (SELECT 1 FROM eingabe WHERE (j ->> 'still')::boolean) THEN i.aktualisiert_am ELSE now() END
     WHERE (i.pfad, i.titel, i.beschreibung, i.bereich, i.status, i.verlauf, i.blob_sha, i.konflikt, i.tickets, i.geloescht_am IS NULL)
           IS DISTINCT FROM
           (EXCLUDED.pfad, EXCLUDED.titel, EXCLUDED.beschreibung, EXCLUDED.bereich, EXCLUDED.status, EXCLUDED.verlauf,
            EXCLUDED.blob_sha, EXCLUDED.konflikt, EXCLUDED.tickets, EXCLUDED.geloescht_am IS NULL)
        OR (i.erstellt_von_konto IS NULL AND EXCLUDED.erstellt_von_konto IS NOT NULL)
    RETURNING i.id
), gemeldet AS (
    INSERT INTO wissen.meldung (schluessel, rumpf)
    SELECT m.wert ->> 'schluessel', m.wert -> 'rumpf'
      FROM eingabe, jsonb_array_elements(coalesce(j -> 'meldungen', '[]')) WITH ORDINALITY AS m (wert, nr)
     ORDER BY m.nr
    ON CONFLICT (schluessel) DO NOTHING
)
SELECT count(*)::int AS geschrieben FROM geschrieben;
