-- n8n-Knoten „Rückmeldung speichern“ (Vorlage wissen-sync): was im Cockpit über eine vorhandene Idee entschieden und
-- beauftragt wurde, ein Eintrag aus `planen` als JSON im ersten Parameter (Base64), oder `null`: nichts zu tun.
-- `entscheidung` und `entschieden_am` gelten so, wie sie kommen (leer = zurückgenommen); ein fehlender Link lässt den
-- vorhandenen stehen. `aktualisiert_am` bleibt: Übertragen ist keine Änderung der Idee.
WITH eingabe AS (
    SELECT j FROM (SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j) e WHERE jsonb_typeof(j) = 'object'
), geschrieben AS (
    UPDATE wissen.idee AS i
       SET entscheidung = e.j ->> 'entscheidung',
           entschieden_am = (e.j ->> 'entschieden_am')::timestamptz,
           ticket_url = coalesce(e.j ->> 'ticket_url', i.ticket_url)
      FROM eingabe e
     WHERE i.id = e.j ->> 'id'
       AND (i.entscheidung, i.entschieden_am, i.ticket_url)
           IS DISTINCT FROM
           (e.j ->> 'entscheidung', (e.j ->> 'entschieden_am')::timestamptz, coalesce(e.j ->> 'ticket_url', i.ticket_url))
    RETURNING i.id
)
SELECT count(*)::int AS geschrieben FROM geschrieben;
