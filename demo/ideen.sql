-- Erfundene Ideen für eine Demo-Instanz des Moduls „Wissen“ (keine echten Daten, keine Namen). Nach der Installation des Moduls
-- einspielen; `verlauf` hat die Form, die der Agent schreibt (Inhalt des Abschnitts `## Verlauf` ohne Überschrift).
-- Die Namen in den Einträgen sind erfunden. Entscheidungen gibt es in der Demo nur über das Repo (`status`), weil
-- eine Entscheidung im Cockpit ein Konto braucht.
INSERT INTO wissen.idee (id, pfad, titel, beschreibung, bereich, status, verlauf, tickets, erstellt_am, aktualisiert_am)
VALUES
  ('suche-im-wissen', 'ideen/suche-im-wissen.md', 'Volltextsuche über alle Notizen',
   'Eine Suche, die auch Anhänge und alte Protokolle findet.' || E'\n\n' || '## Nutzen' || E'\n' || '* schneller Einstieg für Neue' || E'\n' || '* weniger doppelte Notizen',
   'technik', 'offen', NULL, NULL, now() - interval '6 days', now() - interval '6 days'),
  ('angebot-vorlagen', 'ideen/angebot-vorlagen.md', 'Bausteine für Angebote',
   'Wiederkehrende Abschnitte von Angeboten als Vorlage pflegen.',
   'vertrieb', 'offen', NULL, NULL, now() - interval '2 days', now() - interval '2 days'),
  ('wartungsfenster-kalender', 'ideen/wartungsfenster-kalender.md', 'Wartungsfenster im Kalender zeigen',
   'Geplante Wartungen als Termine, damit niemand überrascht wird.',
   'betrieb', 'nicht_ausgereift', '- 2026-12-07T09:00:00.000Z · Entscheidung: nicht_ausgereift · Erika Beispiel' || E'\n' || '  > Welche Kalender sind gemeint? Bitte ergänzen.',
   NULL, now() - interval '20 days', now() - interval '9 days'),
  ('onboarding-pfad', 'ideen/onboarding-pfad.md', 'Geführter Einstieg für neue Kolleginnen und Kollegen',
   'Eine Liste der ersten zehn Dokumente, in sinnvoller Reihenfolge.',
   'produkt', 'geplant', '- 2026-12-04T09:00:00.000Z · Entscheidung: geplant · Erika Beispiel',
   'DEMO-12, DEMO-15', now() - interval '40 days', now() - interval '12 days'),
  ('fax-anbindung', 'ideen/fax-anbindung.md', 'Faxe automatisch ablegen',
   'Eingehende Faxe als PDF in die Ablage legen.',
   'sonstiges', 'verworfen', '- 2026-11-20T09:00:00.000Z · Entscheidung: verworfen · Erika Beispiel' || E'\n' || '  > Es kommen kaum noch Faxe.',
   NULL, now() - interval '50 days', now() - interval '30 days'),
  ('backup-bericht', 'ideen/backup-bericht.md', 'Wöchentlicher Bericht über Sicherungen',
   'Eine kurze Übersicht, welche Sicherungen gelaufen sind.',
   'betrieb', 'erledigt', '- 2026-10-01T09:00:00.000Z · Entscheidung: geplant · Erika Beispiel',
   'DEMO-3', now() - interval '60 days', now() - interval '3 days');
