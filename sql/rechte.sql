-- Rechte der Agentenrolle `wissen_agent` (n8n-Vorlage `wissen-sync`, Anweisungen in `vorlagen/sql/`). Der Installer führt die
-- Datei bei jeder Installation aus, sie ist wiederholbar. Die Rolle legt er an (Manifest: `datenbank: true`); ihr Passwort
-- setzt `agent-zugang wissen`.
--
-- Kein DELETE (die Tabellen lehnen es ohnehin ab), kein CREATE, nichts außerhalb des Schemas.
GRANT USAGE ON SCHEMA wissen TO wissen_agent;
GRANT SELECT, INSERT, UPDATE ON wissen.idee, wissen.meldung, wissen.ticket TO wissen_agent;
