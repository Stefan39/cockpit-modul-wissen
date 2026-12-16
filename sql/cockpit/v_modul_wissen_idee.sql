-- Modul „Wissen“ (COPI-260): die Modul-View über `wissen.idee` (Fachmigration 0001) und `cockpit.entscheidung`, zur
-- `ansicht` in `cockpit-modul.yaml` (Liste+Detail mit Erfassen und Entscheiden).
--
-- **Welcher Stand gilt** (`stand`, daraus `status`):
--   1. `erledigt` aus dem Repo geht allem vor: erledigt wird eine Idee nur im Repo, nach der Umsetzung.
--   2. Sonst die geltende Entscheidung im Cockpit: die jüngste nicht zurückgenommene dieses Moduls für die `id`.
--   3. Ohne Entscheidung der Stand aus dem Repo (`wissen.idee.status`, vom Agenten abgeglichen).
-- `status`: offen → `rot` (wartet auf Entscheidung), nicht ausgereift → `gelb` (beim Ersteller), geplant, verworfen und
-- erledigt → `gruen`. Das Wort zeigt die Spalte `stand`; `statuswoerter` im Manifest benennt die Farben.
--
-- **Fenster:** gelöschte Ideen nie; verworfene und erledigte 90 Tage nach der letzten Änderung, alles andere immer (die
-- Liste zeigt höchstens 200 Zeilen).
--
-- `ticket` bleibt leer, bis Ideen mit Tickets verknüpft werden (Etappe 3b).
--
-- Direkt auf Tabellen (Vertrag: für Kundenrollen keine Zwischen-View). Eigentümer ist die Rolle `cockpit`; sie braucht `SELECT`
-- auf `wissen.idee` (Fachmigration 0001) und besitzt `cockpit.entscheidung` ohnehin.
CREATE OR REPLACE VIEW cockpit.v_modul_wissen_idee AS
SELECT x.id,
       x.titel,
       CASE x.wirksam WHEN 'offen' THEN 'rot' WHEN 'nicht_ausgereift' THEN 'gelb' ELSE 'gruen' END AS status,
       x.aktualisiert_am,
       CASE x.wirksam
            WHEN 'offen' THEN 'Offen'
            WHEN 'geplant' THEN 'Geplant'
            WHEN 'nicht_ausgereift' THEN 'Nicht ausgereift'
            WHEN 'verworfen' THEN 'Verworfen'
            WHEN 'erledigt' THEN 'Erledigt' END AS stand,
       CASE x.bereich
            WHEN 'produkt' THEN 'Produkt'
            WHEN 'betrieb' THEN 'Betrieb'
            WHEN 'vertrieb' THEN 'Vertrieb'
            WHEN 'technik' THEN 'Technik'
            WHEN 'sonstiges' THEN 'Sonstiges'
            ELSE x.bereich END AS bereich,
       x.beschreibung,
       x.verlauf,
       NULL::text AS ticket,
       x.pfad,
       x.erstellt_am
  FROM (
       SELECT i.id,
              i.titel,
              i.pfad,
              i.bereich,
              i.beschreibung,
              i.verlauf,
              i.erstellt_am,
              CASE WHEN i.status = 'erledigt' THEN 'erledigt'
                   WHEN e.wert IN ('geplant', 'nicht_ausgereift', 'verworfen') THEN e.wert
                   ELSE i.status END AS wirksam,
              greatest(i.aktualisiert_am, a.zuletzt) AS aktualisiert_am
         FROM wissen.idee i
         LEFT JOIN LATERAL (
              SELECT d.wert
                FROM cockpit.entscheidung d
               WHERE d.modul_kennung = 'wissen' AND d.vorgang_id = i.id AND d.zurueckgenommen_am IS NULL
               ORDER BY d.id DESC
               LIMIT 1
         ) e ON true
         LEFT JOIN LATERAL (
              SELECT max(coalesce(d.zurueckgenommen_am, d.entschieden_am)) AS zuletzt
                FROM cockpit.entscheidung d
               WHERE d.modul_kennung = 'wissen' AND d.vorgang_id = i.id
         ) a ON true
        WHERE i.geloescht_am IS NULL
  ) x
 WHERE x.wirksam NOT IN ('verworfen', 'erledigt')
    OR x.aktualisiert_am > now() - interval '90 days';

ALTER VIEW cockpit.v_modul_wissen_idee OWNER TO cockpit;
