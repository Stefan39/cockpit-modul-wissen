-- Modul „Wissen“, Fachmigration 0001 (COPI-260): die Ideen, wie sie der Agent `wissen-sync` aus dem Git-Repo abgleicht.
-- Eine Idee ist eine Datei `ideen/<slug>.md`; eine Zeile hier ist ihr Stand beim letzten Abgleich. Die Views in
-- `sql/cockpit/` lesen daraus.
--
-- **Wer schreibt:** nur der Agent (eigene Rolle mit Schreibrecht auf `wissen`, siehe Handbuch Betreuer). Was ein Mensch im
-- Cockpit erfasst oder entscheidet, steht in `cockpit.erfassung` und `cockpit.entscheidung`, nie hier — das Cockpit schreibt
-- keine Fachtabellen. Die Rolle `cockpit` bekommt nur Leserechte.
--
-- **Status** ist der Stand aus dem Repo (Frontmatter `status`, englisch dort, hier deutsch abgebildet): `offen`, `geplant`,
-- `nicht_ausgereift`, `verworfen`, `erledigt`. Was davon im Cockpit gilt, entscheidet die View (geltende Entscheidung geht vor,
-- `erledigt` im Repo geht allem vor).
--
-- **Nie löschen:** Ist die Datei im Repo verschwunden, markiert der Agent die Zeile (`geloescht_am`, `geloescht_von`).
--
-- Voraussetzung: die Rolle `cockpit` (die des Cockpits, `docs/installation.md` im Kern). Fehlt sie, scheitert die Datei am GRANT
-- und rollt ganz zurück.
BEGIN;

CREATE SCHEMA IF NOT EXISTS wissen;

CREATE OR REPLACE FUNCTION wissen.nie_loeschen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'nie_loeschen: In % wird nie geloescht', TG_TABLE_NAME;
END;
$$;

CREATE TABLE IF NOT EXISTS wissen._migration (
    version        int         PRIMARY KEY,
    herkunft       text        NOT NULL,
    angewendet_am  timestamptz NOT NULL DEFAULT now(),
    angewendet_von text        NOT NULL DEFAULT current_user
);

DROP TRIGGER IF EXISTS migration_nie_loeschen ON wissen._migration;
CREATE TRIGGER migration_nie_loeschen BEFORE DELETE ON wissen._migration
    FOR EACH ROW EXECUTE FUNCTION wissen.nie_loeschen();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM wissen._migration WHERE version = 1) THEN
        RAISE EXCEPTION 'fach_migration: wissen 0001 ist schon eingespielt';
    END IF;
END;
$$;

CREATE TABLE wissen.idee (
    -- Stabile Kennung (Frontmatter `cockpit_id`), zugleich die `id` der Zeile in der Modul-View und die Vorgangs-ID von
    -- Entscheidungen. Höchstens 40 Zeichen, damit sie als Kennung in `daten` eines Ereignisses passt; `erfassen` ist im
    -- Cockpit reserviert.
    id                  text        PRIMARY KEY,
    -- Die Datei im Repo, relativ zur Wurzel.
    pfad                text        NOT NULL,
    titel               text        NOT NULL,
    beschreibung        text,
    -- Schlüssel des Bereichs (Frontmatter `area`), etwa `technik`; die View zeigt das deutsche Wort.
    bereich             text,
    status              text        NOT NULL DEFAULT 'offen',
    -- Der Abschnitt `## Verlauf` der Datei: Entscheidungen mit Begründung und Änderungen, gepflegt vom Agenten.
    verlauf             text,
    -- Das Cockpit-Konto, das die Idee erfasst hat (für Ereignisse an den Ersteller); NULL bei Ideen aus dem Repo.
    erstellt_von_konto  text,
    -- Blob-SHA der Datei beim letzten Abgleich (Konflikterkennung, E9).
    blob_sha            text,
    erstellt_am         timestamptz NOT NULL DEFAULT now(),
    aktualisiert_am     timestamptz NOT NULL DEFAULT now(),
    geloescht_am        timestamptz,
    geloescht_von       text,
    CONSTRAINT idee_pfad_key UNIQUE (pfad),
    CONSTRAINT idee_id_form CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,39}$' AND id <> 'erfassen'),
    CONSTRAINT idee_pfad_form CHECK (pfad ~ '^ideen/[A-Za-z0-9][A-Za-z0-9._-]*\.md$' AND char_length(pfad) <= 300),
    CONSTRAINT idee_titel_laenge CHECK (char_length(titel) BETWEEN 1 AND 200),
    CONSTRAINT idee_beschreibung_laenge CHECK (char_length(beschreibung) <= 10000),
    CONSTRAINT idee_bereich_form CHECK (bereich ~ '^[a-z][a-z0-9_-]{0,39}$'),
    CONSTRAINT idee_status_bekannt CHECK (status IN ('offen', 'geplant', 'nicht_ausgereift', 'verworfen', 'erledigt')),
    CONSTRAINT idee_verlauf_laenge CHECK (char_length(verlauf) <= 10000),
    CONSTRAINT idee_konto_laenge CHECK (char_length(erstellt_von_konto) BETWEEN 1 AND 200),
    CONSTRAINT idee_blob_sha_form CHECK (blob_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
    CONSTRAINT idee_loeschmarke_vollstaendig CHECK ((geloescht_am IS NULL) = (geloescht_von IS NULL))
);

CREATE INDEX idee_aktualisiert ON wissen.idee (aktualisiert_am DESC) WHERE geloescht_am IS NULL;

CREATE TRIGGER idee_nie_loeschen BEFORE DELETE ON wissen.idee
    FOR EACH ROW EXECUTE FUNCTION wissen.nie_loeschen();

-- Die Rolle des Cockpits liest, schreibt nie (die Views gehören ihr und lesen mit ihren Rechten).
GRANT USAGE ON SCHEMA wissen TO cockpit;
GRANT SELECT ON wissen.idee, wissen._migration TO cockpit;

INSERT INTO wissen._migration (version, herkunft)
VALUES (1, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;
