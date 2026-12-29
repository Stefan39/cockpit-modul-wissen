-- n8n-Knoten „Ticketstatus speichern“ (Vorlage wissen-sync): `ticketstatusAus` als JSON im ersten Parameter (Base64):
-- `gefragt` (alle Schlüssel), `gelesen` (`schluessel`, `status`, `fertig`; `status` leer = Jira kennt es nicht) und `gestoert`.
-- Was nicht gelesen wurde, behält seinen Stand; ein neuer Schlüssel bekommt trotzdem eine Zeile.
-- `fertig_seit` ist der erste Lauf, der das Ticket fertig sah; wieder geöffnet wird es leer.
-- `gestoert_seit` ist der erste gestörte Lauf; jede brauchbare Antwort leert es überall. Nach 24 Stunden Störung eine Meldung je
-- Ausfall. Der nächste Lauf sendet sie.
WITH eingabe AS (
    SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j
), geschrieben AS (
    INSERT INTO wissen.ticket AS t (schluessel, status, fertig, fertig_seit, geprueft_am, gestoert_seit)
    SELECT g.schluessel, l.status, coalesce(l.fertig, false), CASE WHEN l.fertig THEN now() END, CASE WHEN l.schluessel IS NOT NULL THEN now() END,
           CASE WHEN (j ->> 'gestoert')::boolean THEN now() END
      FROM eingabe
     CROSS JOIN LATERAL jsonb_array_elements_text(j -> 'gefragt') AS g (schluessel)
      LEFT JOIN LATERAL jsonb_to_recordset(j -> 'gelesen') AS l (schluessel text, status text, fertig boolean) ON l.schluessel = g.schluessel
    ON CONFLICT (schluessel) DO UPDATE
       SET status = EXCLUDED.status,
           fertig = EXCLUDED.fertig,
           fertig_seit = CASE WHEN EXCLUDED.status IS NULL THEN t.fertig_seit
                              WHEN EXCLUDED.fertig THEN coalesce(t.fertig_seit, EXCLUDED.fertig_seit) END,
           geprueft_am = EXCLUDED.geprueft_am,
           gestoert_seit = NULL
     WHERE EXCLUDED.geprueft_am IS NOT NULL
    RETURNING t.schluessel
), stoerung AS (
    -- Nie eine Zeile, die `geschrieben` ändert: gestört ist nichts gelesen, sonst fallen die gelesenen hier heraus.
    UPDATE wissen.ticket t
       SET gestoert_seit = CASE WHEN (j ->> 'gestoert')::boolean THEN now() END
      FROM eingabe
     WHERE CASE WHEN (j ->> 'gestoert')::boolean THEN t.gestoert_seit IS NULL AND j -> 'gefragt' ? t.schluessel
                ELSE t.gestoert_seit IS NOT NULL AND NOT j -> 'gelesen' @> jsonb_build_array(jsonb_build_object('schluessel', t.schluessel)) END
), gemeldet AS (
    INSERT INTO wissen.meldung (schluessel, rumpf)
    SELECT 'tickets-gestoert:' || to_char(s.seit AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           '{"schluessel": "wissen.tickets-gestoert", "daten": {"titel": "Ticketstatus seit über 24 Stunden nicht abrufbar"}}'
      FROM eingabe, (SELECT min(gestoert_seit) AS seit FROM wissen.ticket) s
     WHERE (j ->> 'gestoert')::boolean
       AND s.seit < now() - interval '24 hours'
    ON CONFLICT (schluessel) DO NOTHING
)
SELECT count(*)::int AS geschrieben FROM geschrieben;
