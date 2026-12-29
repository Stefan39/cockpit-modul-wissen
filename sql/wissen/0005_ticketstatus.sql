-- Modul „Wissen“, Fachmigration 0005 (COPI-281): Status der Tickets und die Entscheidung „erledigt“.
--
--   * `wissen.ticket`: je Ticketschlüssel aus den Ideen der Stand, den der Agent zuletzt in Jira sah. Eine eigene Tabelle, damit
--     ein neuer Ticketstatus keine Idee anfasst (sie würde sonst jünger und sähe überarbeitet aus). `status` leer heißt: noch
--     nie geprüft, oder (mit `geprueft_am`) Jira kennt das Ticket nicht bzw. zeigt es dem Zugang nicht.
--   * `entscheidung` darf `erledigt` sein.
--
-- Vorhandene Zeilen bleiben, wie sie sind.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM wissen._migration WHERE version = 5) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0005 ist schon eingespielt';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wissen._migration WHERE version = 4) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0005 braucht 0004';
    END IF;
END;
$$;

ALTER TABLE wissen.idee
    DROP CONSTRAINT idee_entscheidung_bekannt,
    ADD CONSTRAINT idee_entscheidung_bekannt CHECK (entscheidung IN ('geplant', 'nicht_ausgereift', 'verworfen', 'erledigt'));

CREATE TABLE wissen.ticket (
    schluessel   text        PRIMARY KEY,
    -- Der Name des Status in Jira, etwa „In Arbeit“.
    status       text,
    -- Statuskategorie „Fertig“.
    fertig       boolean     NOT NULL DEFAULT false,
    -- Seit wann der Agent es fertig sieht. Wieder geöffnet: leer. Bleibt stehen, solange Jira das Ticket nicht kennt.
    fertig_seit  timestamptz,
    -- Die letzte brauchbare Antwort von Jira.
    geprueft_am  timestamptz,
    -- Seit wann Jira ohne Unterbrechung nicht brauchbar antwortet; NULL = keine Störung.
    gestoert_seit timestamptz,
    angelegt_am  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ticket_schluessel_form CHECK (schluessel ~ '^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$'),
    CONSTRAINT ticket_status_laenge CHECK (char_length(status) BETWEEN 1 AND 100),
    CONSTRAINT ticket_fertig_mit_zeitpunkt CHECK (NOT fertig OR fertig_seit IS NOT NULL)
);

CREATE TRIGGER ticket_nie_loeschen BEFORE DELETE ON wissen.ticket
    FOR EACH ROW EXECUTE FUNCTION wissen.nie_loeschen();

INSERT INTO wissen._migration (version, herkunft)
VALUES (5, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
