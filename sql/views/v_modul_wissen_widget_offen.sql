-- Modul „Wissen“: das Widget „Ideen warten auf Entscheidung“ (`widgets[0]` im Manifest). Der Kern liest
-- `SELECT titel, wert, einheit, hinweis, stand … LIMIT 6` und zeigt jede Zeile als Kennzahl; diese View liefert genau eine.
--
-- Gezählt wird, was in `v_modul_wissen_idee` rot ist: nicht gelöscht, keine geltende Entscheidung und im Repo `offen`,
-- dazu „Umgesetzt?“ (wartet, seit das letzte Ticket fertig ist; Regel wie in `v_modul_wissen_idee`).
-- Nicht ausgereifte Ideen warten auf ihren Ersteller, nicht auf eine Entscheidung, und zählen nicht.
CREATE VIEW wissen.v_modul_wissen_widget_offen AS
SELECT 'Ohne Entscheidung'::text AS titel,
       count(*)::int AS wert,
       CASE WHEN count(*) = 1 THEN 'Idee' ELSE 'Ideen' END AS einheit,
       'Älteste wartet seit ' || to_char(min(x.seit) AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY') AS hinweis,
       NULL::text AS stand
  FROM (
       SELECT CASE WHEN i.status = 'offen' AND i.entscheidung IS NULL THEN i.erstellt_am
                   WHEN i.status <> 'erledigt' AND coalesce(i.entscheidung, i.status) = 'geplant'
                        AND t.fertig_seit > coalesce(i.entschieden_am, '-infinity') THEN t.fertig_seit END AS seit
         FROM wissen.idee i
         LEFT JOIN LATERAL (
              SELECT CASE WHEN bool_and(coalesce(t.fertig, false)) THEN max(t.fertig_seit) END AS fertig_seit
                FROM regexp_split_to_table(i.tickets, ', ') AS k (schluessel)
                LEFT JOIN wissen.ticket t ON t.schluessel = k.schluessel
         ) t ON true
        WHERE i.geloescht_am IS NULL
  ) x
 WHERE x.seit IS NOT NULL;
