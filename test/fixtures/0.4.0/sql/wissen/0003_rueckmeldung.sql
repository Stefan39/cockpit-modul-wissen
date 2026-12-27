-- Modul „Wissen“, Fachmigration 0003 (COPI-261): was im Cockpit über eine Idee entschieden und beauftragt wurde.
--
-- Die Views eines installierten Moduls lesen nichts im Schema `cockpit`. Der Agent `wissen-sync` holt Entscheidungen und
-- erledigte Aufträge über die Agenten-API ab und schreibt sie hierher (Modul-Manifest im Kern, „Entscheidungen und Aufträge
-- im eigenen Schema“):
--
--   * `entscheidung`, `entschieden_am`: die geltende Entscheidung, beide gesetzt oder beide leer. Eine zurückgenommene setzt
--     der Agent zurück. Sie steht neben `status` (Stand im Repo), weil bei einem Konflikt nichts ins Repo geschrieben wird.
--   * `ticket_url`: der Link des erledigten Auftrags „Ticket erzeugen“.
--
-- Vorhandene Zeilen bleiben ohne Werte gültig; der erste Lauf des Agenten füllt sie.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM wissen._migration WHERE version = 3) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0003 ist schon eingespielt';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wissen._migration WHERE version = 2) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0003 braucht 0002';
    END IF;
END;
$$;

ALTER TABLE wissen.idee
    ADD COLUMN entscheidung text,
    ADD COLUMN entschieden_am timestamptz,
    ADD COLUMN ticket_url text,
    ADD CONSTRAINT idee_entscheidung_bekannt CHECK (entscheidung IN ('geplant', 'nicht_ausgereift', 'verworfen')),
    ADD CONSTRAINT idee_entscheidung_vollstaendig CHECK ((entscheidung IS NULL) = (entschieden_am IS NULL)),
    ADD CONSTRAINT idee_ticket_url_form CHECK (ticket_url ~ '^https://' AND char_length(ticket_url) <= 2000);

INSERT INTO wissen._migration (version, herkunft)
VALUES (3, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
