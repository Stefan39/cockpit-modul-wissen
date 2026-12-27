-- Modul „Wissen“: das Widget „Ideen warten auf Entscheidung“ (`widgets[0]` im Manifest). Der Kern liest
-- `SELECT titel, wert, einheit, hinweis, stand … LIMIT 6` und zeigt jede Zeile als Kennzahl; diese View liefert genau eine.
--
-- Gezählt wird, was in `v_modul_wissen_idee` rot ist: nicht gelöscht, keine geltende Entscheidung und im Repo `offen`.
-- Nicht ausgereifte Ideen warten auf ihren Ersteller, nicht auf eine Entscheidung, und zählen nicht.
CREATE VIEW wissen.v_modul_wissen_widget_offen AS
SELECT 'Ohne Entscheidung'::text AS titel,
       count(*)::int AS wert,
       CASE WHEN count(*) = 1 THEN 'Idee' ELSE 'Ideen' END AS einheit,
       'Älteste wartet seit ' || to_char(min(i.erstellt_am) AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY') AS hinweis,
       NULL::text AS stand
  FROM wissen.idee i
 WHERE i.geloescht_am IS NULL
   AND i.status = 'offen'
   AND i.entscheidung IS NULL;
