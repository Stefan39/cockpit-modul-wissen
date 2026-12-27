-- n8n-Knoten „Meldungen lesen“ (Vorlage wissen-sync): was das Cockpit noch nicht angenommen hat, nach allem Speichern gelesen,
-- also auch, was frühere Läufe nicht losgeworden sind. Genau eine Zeile: `offen` (höchstens 100, wenig versuchte zuerst) und
-- `liegengeblieben`, die Schlüssel der Meldungen nach 10 gescheiterten Versuchen.
SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'rumpf', m.rumpf) ORDER BY m.versuche, m.id)
                   FROM (SELECT id, rumpf, versuche FROM wissen.meldung
                          WHERE gesendet_am IS NULL AND versuche < 10
                          ORDER BY versuche, id LIMIT 100) m), '[]') AS offen,
       coalesce((SELECT jsonb_agg(m.schluessel ORDER BY m.id)
                   FROM wissen.meldung m
                  WHERE m.gesendet_am IS NULL AND m.versuche >= 10), '[]') AS liegengeblieben;
