-- Modul „Wissen“, Fachmigration 0002 (COPI-260): was der Abgleich (Agent `wissen-sync`) zusätzlich braucht.
--
-- 1. **Konfliktmarke (E9).**
-- Hat ein Mensch eine Datei im Repo geändert, während im Cockpit eine Entscheidung auf sie wartet, schreibt der Agent nichts
-- und meldet `wissen.konflikt`. Damit er das nicht in jedem Lauf (alle 5 Minuten) erneut meldet, merkt er sich hier, welchen
-- Stand er schon gemeldet hat: `<blob_sha der Datei>|<Zeitpunkt der Entscheidung>|<Wert>`. Ist der Konflikt aufgelöst, setzt
-- er die Spalte wieder auf NULL. Kein Mensch und nicht das Cockpit schreibt sie.
--
-- 2. **Pfad eindeutig nur unter lebenden Ideen.** Eine gelöschte Idee (`geloescht_am`) gibt ihren Pfad frei: eine neue Datei
--    am selben Pfad ist eine neue Idee mit eigener Kennung und ohne die Entscheidungen der alten.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM wissen._migration WHERE version = 2) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0002 ist schon eingespielt';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wissen._migration WHERE version = 1) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0002 braucht 0001';
    END IF;
END;
$$;

ALTER TABLE wissen.idee
    ADD COLUMN konflikt text,
    ADD CONSTRAINT idee_konflikt_laenge CHECK (char_length(konflikt) BETWEEN 1 AND 200),
    DROP CONSTRAINT idee_pfad_key;

CREATE UNIQUE INDEX idee_pfad_lebend ON wissen.idee (pfad) WHERE geloescht_am IS NULL;

INSERT INTO wissen._migration (version, herkunft)
VALUES (2, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
