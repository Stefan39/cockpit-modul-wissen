-- n8n-Knoten „Ideen lesen“ (Vorlage wissen-sync): der Stand des letzten Abgleichs, gelöschte Zeilen eingeschlossen (sie
-- halten Pfad und Kennung fest). Zeitpunkte als ISO-Text in UTC, wie `planen` sie erwartet. Die Spalten aus 0003 und 0004
-- stehen hier mit: gegen ein älteres Schema endet der Lauf an diesem Knoten, bevor irgendetwas geschrieben wird.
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
       geloescht_von,
       entscheidung,
       to_char(entschieden_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS entschieden_am,
       ticket_url,
       tickets
  FROM wissen.idee
 ORDER BY pfad;
