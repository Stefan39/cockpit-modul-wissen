-- n8n-Knoten „Tickets lesen“ (Vorlage wissen-sync): die Ticketschlüssel aller Ideen, über die das Cockpit noch etwas fragen
-- könnte, als eine Zeile. Nicht für erledigte, verworfene und gelöschte Ideen. Höchstens 1000 (Grenze der Sammelabfrage von
-- Jira), am längsten nicht geprüfte zuerst.
SELECT coalesce(jsonb_agg(s.schluessel ORDER BY s.schluessel), '[]') AS schluessel
  FROM (SELECT k.schluessel
          FROM wissen.idee i
         CROSS JOIN LATERAL regexp_split_to_table(i.tickets, ', ') AS k (schluessel)
          LEFT JOIN wissen.ticket t ON t.schluessel = k.schluessel
         WHERE i.geloescht_am IS NULL
           AND i.status <> 'erledigt'
           AND coalesce(i.entscheidung, i.status) NOT IN ('erledigt', 'verworfen')
           AND k.schluessel ~ '^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$'
         GROUP BY k.schluessel, t.geprueft_am
         ORDER BY t.geprueft_am NULLS FIRST, k.schluessel
         LIMIT 1000) s;
