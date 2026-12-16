-- Erfundene Ideen für eine Demo-Instanz des Moduls „Wissen“ (keine echten Daten, keine Namen). Nach der Fachmigration 0001
-- einspielen; der Agent schreibt so, wie es hier steht. Entscheidungen gibt es in der Demo nur über das Repo (`status`), weil
-- eine Entscheidung im Cockpit ein Konto braucht.
INSERT INTO wissen.idee (id, pfad, titel, beschreibung, bereich, status, verlauf, erstellt_am, aktualisiert_am)
VALUES
  ('suche-im-wissen', 'ideen/suche-im-wissen.md', 'Volltextsuche über alle Notizen',
   'Eine Suche, die auch Anhänge und alte Protokolle findet.' || E'\n\n' || '## Nutzen' || E'\n' || '* schneller Einstieg für Neue' || E'\n' || '* weniger doppelte Notizen',
   'technik', 'offen', NULL, now() - interval '6 days', now() - interval '6 days'),
  ('angebot-vorlagen', 'ideen/angebot-vorlagen.md', 'Bausteine für Angebote',
   'Wiederkehrende Abschnitte von Angeboten als Vorlage pflegen.',
   'vertrieb', 'offen', NULL, now() - interval '2 days', now() - interval '2 days'),
  ('wartungsfenster-kalender', 'ideen/wartungsfenster-kalender.md', 'Wartungsfenster im Kalender zeigen',
   'Geplante Wartungen als Termine, damit niemand überrascht wird.',
   'betrieb', 'nicht_ausgereift', '## Verlauf' || E'\n' || '* Nicht ausgereift: Welche Kalender sind gemeint? Bitte ergänzen.',
   now() - interval '20 days', now() - interval '9 days'),
  ('onboarding-pfad', 'ideen/onboarding-pfad.md', 'Geführter Einstieg für neue Kolleginnen und Kollegen',
   'Eine Liste der ersten zehn Dokumente, in sinnvoller Reihenfolge.',
   'produkt', 'geplant', '## Verlauf' || E'\n' || '* Geplant.',
   now() - interval '40 days', now() - interval '12 days'),
  ('fax-anbindung', 'ideen/fax-anbindung.md', 'Faxe automatisch ablegen',
   'Eingehende Faxe als PDF in die Ablage legen.',
   'sonstiges', 'verworfen', '## Verlauf' || E'\n' || '* Verworfen: Es kommen kaum noch Faxe.',
   now() - interval '50 days', now() - interval '30 days'),
  ('backup-bericht', 'ideen/backup-bericht.md', 'Wöchentlicher Bericht über Sicherungen',
   'Eine kurze Übersicht, welche Sicherungen gelaufen sind.',
   'betrieb', 'erledigt', '## Verlauf' || E'\n' || '* Geplant.' || E'\n' || '* Erledigt.',
   now() - interval '60 days', now() - interval '3 days');
