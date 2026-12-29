-- Modul „Wissen“: die Modul-View über `wissen.idee`, zur `ansicht` in `cockpit-modul.yaml` (Liste+Detail mit Erfassen,
-- Entscheiden und Beauftragen). Der Installer legt sie an.
--
-- **Welcher Stand gilt** (`stand`, daraus `status`):
--   1. `erledigt` aus dem Repo geht allem vor.
--   2. Sonst die geltende Entscheidung im Cockpit (`entscheidung`, vom Agenten übertragen).
--   3. Ohne Entscheidung der Stand aus dem Repo (`status`).
--   Eine geplante Idee steht auf „Umgesetzt?“, wenn alle ihre Tickets fertig sind und das letzte fertig wurde, nachdem zuletzt
--   entschieden wurde: „geplant lassen“ gilt also, bis wieder eines fertig wird. Dieselbe Regel steht in
--   `v_modul_wissen_widget_offen` (Modul-Views dürfen nicht aufeinander aufbauen).
-- `status`: offen → `rot` (wartet auf Entscheidung), nicht ausgereift (beim Ersteller) und „Umgesetzt?“ → `gelb`, geplant,
-- verworfen und erledigt → `gruen`. Das Wort zeigt die Spalte `stand`; `statuswoerter` im Manifest benennt die Farben.
--
-- `aktualisiert_am` ist die jüngste Zeit aus letzter Änderung der Zeile, Entscheidung und, bei „Umgesetzt?“, dem letzten fertigen
-- Ticket. Der Kern lässt eine Aufgabe unter „Freigaben“ weg, solange die Zeile nicht jünger ist als die Entscheidung.
--
-- **Fenster:** gelöschte Ideen nie; verworfene und erledigte 90 Tage nach `aktualisiert_am`, alles andere immer (die Liste
-- zeigt höchstens 200 Zeilen).
--
-- `ticket` ist der Link des erledigten Auftrags „Ticket erzeugen“, sonst leer; `tickets` sind die Schlüssel aus der Datei,
-- mit ihrem Status, sobald der Agent ihn kennt.
CREATE VIEW wissen.v_modul_wissen_idee AS
SELECT x.id,
       x.titel,
       CASE x.wirksam WHEN 'offen' THEN 'rot' WHEN 'nicht_ausgereift' THEN 'gelb' WHEN 'umgesetzt' THEN 'gelb' ELSE 'gruen' END AS status,
       CASE x.wirksam WHEN 'umgesetzt' THEN greatest(x.geaendert_am, x.fertig_seit) ELSE x.geaendert_am END AS aktualisiert_am,
       CASE x.wirksam
            WHEN 'offen' THEN 'Offen'
            WHEN 'geplant' THEN 'Geplant'
            WHEN 'umgesetzt' THEN 'Umgesetzt?'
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
              t.anzeige AS tickets,
              i.erstellt_am,
              CASE WHEN i.status <> 'erledigt' AND coalesce(i.entscheidung, i.status) = 'geplant'
                        AND t.fertig_seit > coalesce(i.entschieden_am, '-infinity') THEN 'umgesetzt'
                   WHEN i.status = 'erledigt' THEN 'erledigt'
                   ELSE coalesce(i.entscheidung, i.status) END AS wirksam,
              greatest(i.aktualisiert_am, i.entschieden_am) AS geaendert_am,
              t.fertig_seit
         FROM wissen.idee i
         LEFT JOIN LATERAL (
              SELECT string_agg(k.schluessel || CASE WHEN t.status IS NOT NULL THEN ' (' || t.status || ')'
                                                     WHEN t.geprueft_am IS NOT NULL THEN ' (unbekannt)'
                                                     ELSE '' END, ', ' ORDER BY k.nr) AS anzeige,
                     CASE WHEN bool_and(coalesce(t.fertig, false)) THEN max(t.fertig_seit) END AS fertig_seit
                FROM regexp_split_to_table(i.tickets, ', ') WITH ORDINALITY AS k (schluessel, nr)
                LEFT JOIN wissen.ticket t ON t.schluessel = k.schluessel
         ) t ON true
        WHERE i.geloescht_am IS NULL
  ) x
 WHERE x.wirksam NOT IN ('verworfen', 'erledigt')
    OR x.geaendert_am > now() - interval '90 days';
