-- Modul „Wissen“, Fachmigration 0004 (COPI-281): Meldungen, die ankommen, und die Tickets aus der Datei.
--
--   * `wissen.meldung`: was der Agent dem Cockpit meldet (`POST /intern/ereignis`). Er speichert die Meldung in derselben
--     Anweisung wie die Idee und sendet danach, was noch offen ist. So geht keine verloren, wenn das Cockpit gerade nicht
--     antwortet, und `schluessel` verhindert, dass dieselbe zweimal entsteht. Gesendete Zeilen bleiben stehen.
--   * `wissen.idee.tickets`: die Ticketschlüssel aus dem Frontmatter der Datei, durch „, “ getrennt.
--
-- Vorhandene Zeilen bleiben, wie sie sind; der erste Lauf des Agenten füllt `tickets`.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM wissen._migration WHERE version = 4) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0004 ist schon eingespielt';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wissen._migration WHERE version = 3) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0004 braucht 0003';
    END IF;
END;
$$;

ALTER TABLE wissen.idee
    ADD COLUMN tickets text,
    ADD CONSTRAINT idee_tickets_laenge CHECK (char_length(tickets) BETWEEN 1 AND 500);

CREATE TABLE wissen.meldung (
    id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Woran der Agent dieselbe Meldung wiedererkennt, etwa `idee-neu:<id>`. Nicht der Schlüssel der Ereignisart (der steht
    -- im Rumpf).
    schluessel   text        NOT NULL,
    -- Der Rumpf für `POST /intern/ereignis`.
    rumpf        jsonb       NOT NULL,
    angelegt_am  timestamptz NOT NULL DEFAULT now(),
    -- Wann das Cockpit sie angenommen hat; NULL = offen.
    gesendet_am  timestamptz,
    -- Gescheiterte Versuche. Ab 10 sendet der Agent sie nicht mehr.
    versuche     int         NOT NULL DEFAULT 0,
    CONSTRAINT meldung_schluessel_key UNIQUE (schluessel),
    CONSTRAINT meldung_schluessel_laenge CHECK (char_length(schluessel) BETWEEN 1 AND 300),
    CONSTRAINT meldung_rumpf_objekt CHECK (jsonb_typeof(rumpf) = 'object'),
    CONSTRAINT meldung_versuche_positiv CHECK (versuche >= 0)
);

CREATE INDEX meldung_offen ON wissen.meldung (versuche, id) WHERE gesendet_am IS NULL;

CREATE TRIGGER meldung_nie_loeschen BEFORE DELETE ON wissen.meldung
    FOR EACH ROW EXECUTE FUNCTION wissen.nie_loeschen();

INSERT INTO wissen._migration (version, herkunft)
VALUES (4, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
