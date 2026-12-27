-- n8n-Knoten „Ergebnis festhalten“ (Vorlage wissen-sync): die Antwort des Cockpits auf eine Meldung. `$1` ist ihre `id`, `$2` der
-- HTTP-Status, 0 = keine Antwort. 201: angenommen, sie wird nie wieder gesendet. 401 und 403 zählen nicht: da stimmt das Token
-- nicht, die Meldung kann nichts dafür. Alles andere ist ein gescheiterter Versuch.
WITH festgehalten AS (
    UPDATE wissen.meldung
       SET gesendet_am = CASE WHEN $2::int = 201 THEN now() END,
           versuche = versuche + CASE WHEN $2::int = 201 THEN 0 ELSE 1 END
     WHERE id = $1::bigint
       AND gesendet_am IS NULL
       AND $2::int NOT IN (401, 403)
    RETURNING id
)
SELECT count(*)::int AS festgehalten FROM festgehalten;
