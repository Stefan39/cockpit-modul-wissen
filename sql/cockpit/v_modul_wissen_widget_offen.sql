-- Modul „Wissen“ (COPI-260): das Widget „Ideen warten auf Entscheidung“ (`widgets[0]` im Manifest). Der Kern liest
-- `SELECT titel, wert, einheit, hinweis, stand … LIMIT 6` und zeigt jede Zeile als Kennzahl; diese View liefert genau eine.
--
-- Gezählt wird, was in `v_modul_wissen_idee` rot ist: nicht gelöscht, keine geltende Entscheidung im Cockpit und im Repo
-- `offen` (dieselbe Regel wie dort: eine Entscheidung mit einem Wert, den das Manifest nicht mehr kennt, zählt nicht). Nicht ausgereifte Ideen warten auf ihren Ersteller, nicht auf eine Entscheidung, und zählen nicht.
--
-- Bewusst nicht auf `v_modul_wissen_idee` aufgebaut: auch diese View sehen Kundenrollen, also direkt auf Tabellen (Vertrag).
-- Eigentümer ist die Rolle `cockpit`, wie bei der Modul-View.
CREATE OR REPLACE VIEW cockpit.v_modul_wissen_widget_offen AS
SELECT 'Ohne Entscheidung'::text AS titel,
       count(*)::int AS wert,
       CASE WHEN count(*) = 1 THEN 'Idee' ELSE 'Ideen' END AS einheit,
       'Älteste wartet seit ' || to_char(min(i.erstellt_am) AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY') AS hinweis,
       NULL::text AS stand
  FROM wissen.idee i
  LEFT JOIN LATERAL (
       SELECT d.wert
         FROM cockpit.entscheidung d
        WHERE d.modul_kennung = 'wissen' AND d.vorgang_id = i.id AND d.zurueckgenommen_am IS NULL
        ORDER BY d.id DESC
        LIMIT 1
  ) e ON true
 WHERE i.geloescht_am IS NULL
   AND i.status = 'offen'
   AND (e.wert IS NULL OR e.wert NOT IN ('geplant', 'nicht_ausgereift', 'verworfen'));

ALTER VIEW cockpit.v_modul_wissen_widget_offen OWNER TO cockpit;
