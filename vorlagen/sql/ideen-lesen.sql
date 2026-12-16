-- n8n-Knoten „Ideen lesen“ (Vorlage wissen-sync): der Stand des letzten Abgleichs, gelöschte Zeilen eingeschlossen (sie
-- halten Pfad und Kennung fest). Zeitpunkte als ISO-Text in UTC, wie `planen` sie erwartet.
SELECT id,
       pfad,
       titel,
       beschreibung,
       bereich,
       status,
       verlauf,
       erstellt_von_konto,
       blob_sha,
       konflikt,
       to_char(geloescht_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS geloescht_am,
       geloescht_von
  FROM wissen.idee
 ORDER BY pfad;
