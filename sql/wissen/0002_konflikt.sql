-- Modul „Wissen“, Fachmigration 0002 (COPI-260): Konfliktmarke für den Abgleich (E9).
--
-- Hat ein Mensch eine Datei im Repo geändert, während im Cockpit eine Entscheidung auf sie wartet, schreibt der Agent nichts
-- und meldet `wissen.konflikt`. Damit er das nicht in jedem Lauf (alle 5 Minuten) erneut meldet, merkt er sich hier, welchen
-- Stand er schon gemeldet hat: `<blob_sha der Datei>|<Zeitpunkt der Entscheidung>|<Wert>`. Ist der Konflikt aufgelöst, setzt
-- er die Spalte wieder auf NULL. Kein Mensch und nicht das Cockpit schreibt sie.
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
    ADD CONSTRAINT idee_konflikt_laenge CHECK (char_length(konflikt) BETWEEN 1 AND 200);

INSERT INTO wissen._migration (version, herkunft)
VALUES (2, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
