-- Modul „Wissen“: die Modul-View über `wissen.idee`, zur `ansicht` in `cockpit-modul.yaml` (Liste+Detail mit Erfassen,
-- Entscheiden und Beauftragen). Der Installer legt sie an.
--
-- **Welcher Stand gilt** (`stand`, daraus `status`):
--   1. `erledigt` aus dem Repo geht allem vor: erledigt wird eine Idee nur im Repo, nach der Umsetzung.
--   2. Sonst die geltende Entscheidung im Cockpit (`entscheidung`, vom Agenten übertragen).
--   3. Ohne Entscheidung der Stand aus dem Repo (`status`).
-- `status`: offen → `rot` (wartet auf Entscheidung), nicht ausgereift → `gelb` (beim Ersteller), geplant, verworfen und
-- erledigt → `gruen`. Das Wort zeigt die Spalte `stand`; `statuswoerter` im Manifest benennt die Farben.
--
-- `aktualisiert_am` ist die jüngere Zeit aus letzter Änderung der Zeile und Entscheidung. Der Kern lässt eine Aufgabe unter
-- „Freigaben“ weg, solange die Zeile nicht jünger ist als die Entscheidung.
--
-- **Fenster:** gelöschte Ideen nie; verworfene und erledigte 90 Tage nach `aktualisiert_am`, alles andere immer (die Liste
-- zeigt höchstens 200 Zeilen).
--
-- `ticket` ist der Link des erledigten Auftrags „Ticket erzeugen“, sonst leer; `tickets` sind die Schlüssel aus der Datei.
CREATE VIEW wissen.v_modul_wissen_idee AS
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
       x.ticket_url AS ticket,
       x.tickets,
       x.pfad,
       x.erstellt_am
  FROM (
       SELECT i.id,
              i.titel,
              i.pfad,
              i.bereich,
              i.beschreibung,
              i.verlauf,
              i.ticket_url,
              i.tickets,
              i.erstellt_am,
              CASE WHEN i.status = 'erledigt' THEN 'erledigt'
                   ELSE coalesce(i.entscheidung, i.status) END AS wirksam,
              greatest(i.aktualisiert_am, i.entschieden_am) AS aktualisiert_am
         FROM wissen.idee i
        WHERE i.geloescht_am IS NULL
  ) x
 WHERE x.wirksam NOT IN ('verworfen', 'erledigt')
    OR x.aktualisiert_am > now() - interval '90 days';
