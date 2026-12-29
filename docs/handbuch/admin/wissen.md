# Modul „Wissen“ verwalten (Betriebs-Admin)

Das Modul ist ein **Fachmodul**: die Ideen sind Daten Ihres Betriebs. Die Betreuung sieht es nur, wenn Sie es unter
Verwaltung → Betreuung freigeben (wie jedes Fachmodul).

## Rechte

Das Modul bringt drei eigene Rechte mit:

| Recht | Erlaubt |
| --- | --- |
| `wissen.ideen_erfassen` („Ideen erfassen“) | Knopf und Formular „Idee erfassen“ |
| `wissen.ideen_entscheiden` („Über Ideen entscheiden“) | Planen, „Nicht ausgereift“, Verwerfen, „Erledigt“, Zurücknehmen; Aufgaben unter „Freigaben“; das Widget „Ideen warten auf Entscheidung“; die Meldung „Neue Idee wartet auf Entscheidung“ |
| `wissen.ticket_erzeugen` („Ticket erzeugen“) | Knopf „Ticket erzeugen“ an geplanten Ideen und den Auftrag zurückziehen |

- **Betriebs-Admins** haben alle drei Rechte, ohne eigene Rolle.
- **Mitarbeiter** sehen die Liste, bekommen die Rechte aber nur über eine eigene Rolle (Verwaltung → System → Rollen), etwa
  eine Rolle „Ideen“ mit `wissen.ideen_erfassen` für alle und eine Rolle „Ideen entscheiden“ für die, die entscheiden.
- **Betreuung**: mit der Freigabe „Lesen und entscheiden“ alle drei Rechte, mit „Lesen“ keines.

## Installieren

Ihr Betreuer richtet den Installer ein; installiert wird unter Verwaltung → Module (Handbuch für Betreuer). Nach einer
Entscheidung folgen Stand, Widget und der Knopf „Ticket erzeugen“ mit dem nächsten Abgleich (höchstens rund 5 Minuten).

## Ticketsystem einstellen

Unter **Verwaltung → Module** beim Modul „Wissen“ auf **Einrichten** steht das Feld **„Domain des Ticketsystems“**.
Tragen Sie dort die Adresse ein, unter der Ihr Ticketsystem erreichbar ist, nur den Namen, etwa `atlassian.net` (so ist es vorbelegt) oder `jira.ihre-firma.example`: ohne `https://` und ohne alles hinter dem Schrägstrich.
Mehrere trennen Sie durch Komma.

- Nur Ticket-Links, die dorthin führen, lassen sich anklicken. Andere stehen als reiner Text da. Das schützt davor, dass ein
  Link auf eine fremde Seite führt.
- Eine Änderung wirkt sofort. Ein schon erteilter Auftrag „Ticket erzeugen“ behält die Adresse, die beim Klick galt. Stellen
  Sie das Feld deshalb ein, bevor jemand das erste Ticket erzeugt: sonst kann der Auftrag auf „In Arbeit“ stehen bleiben.
- Das Modul „Tickets“ hat ab Version 0.3.0 eine eigene Einstellung für das Ticketsystem. Tragen Sie in beiden dasselbe ein.

## Ticket erzeugen

Voraussetzung ist das Modul **„Tickets“**: eingerichtet, aktiv und mit laufendem Abgleich. Ohne es fehlt nur der Knopf; schon
erzeugte Links bleiben. Zurückziehen lässt sich ein Auftrag, bis der Agent des Moduls „Tickets“ ihn angenommen hat.

**Filter:** Die Liste lässt sich nach Stand und Bereich filtern.

## Erfassungen verwerfen

Erfasst jemand etwas, das nicht ins Repo soll (doppelt, aus Versehen), sehen Sie es auf der Modulseite im Kasten „Offene
Erfassungen anderer“ und können es **verwerfen**, solange der Assistent es noch nicht übernommen hat. Es wird markiert, nicht
gelöscht, und protokolliert. Lässt Ihr Betrieb Änderungen am Repo vorher prüfen, kann die Datei schon unterwegs sein, solange die
Erfassung noch im Kasten steht: dann erscheint die Idee trotzdem in der Liste, und Sie löschen die Datei im Repo.

## Meldungen

| Ereignis | Schwere | Wer es bekommt |
| --- | --- | --- |
| Neue Idee wartet auf Entscheidung | Achtung | Konten mit `wissen.ideen_entscheiden` |
| Idee zur Überarbeitung zurück | Achtung | der Ersteller der Idee, wenn er ein Konto hat |
| Konflikt im Abgleich der Ideen | Störung | alle, die das Modul sehen |
| Ideen konnten nicht gespeichert werden | Störung | alle, die das Modul sehen |
| Ticketstatus nicht abrufbar | Störung | alle, die das Modul sehen |

Achtung und Störung stehen 7 Tage in der Glocke; über Verwaltung → Kanäle lassen sie sich zusätzlich an Mail, Slack oder
Telegram leiten. Kanäle nennen nur die Art der Meldung, nie den Titel der Idee.

**Konflikt:** Wurde eine Datei im Repo geändert und liegt im Cockpit zugleich eine neuere Entscheidung vor, schreibt der
Assistent nichts und meldet den Konflikt einmal, bis jemand die Datei angleicht. Es geht nichts verloren; nach dem Angleichen
läuft der Abgleich von selbst weiter. Angleichen heißt: im Repo den Status auf die Entscheidung setzen, die Änderung im Repo
zurücknehmen oder die Entscheidung im Cockpit zurücknehmen (Einzelheiten im Handbuch für Betreuer).

**Ideen konnten nicht gespeichert werden:** Lässt Ihr Betrieb Änderungen am Repo vorher prüfen, warten sie dort seit über 30 Minuten
auf die Übernahme. Bis dahin kommt nichts Neues aus dem Cockpit ins Repo; verloren geht nichts. Geben Sie Ihrem Betreuer Bescheid.
Liegt es an einem Text aus dem Cockpit, etwa einem Passwort in einer Begründung, können Sie selbst helfen: die Entscheidung
zurücknehmen (mit dem Recht „Über Ideen entscheiden“) oder die Erfassung **verwerfen**. Neu entscheiden oder erfassen Sie erst, wenn
Ihr Betreuer die abgelehnte Änderung im Repo entfernt hat.

**Ticketstatus nicht abrufbar:** Jira antwortet seit über 24 Stunden nicht oder lehnt den Zugang ab. Die Ideen werden weiter
abgeglichen, nur die Frage „Umgesetzt?“ bleibt aus. Geben Sie Ihrem Betreuer Bescheid.

Ist das Cockpit kurz nicht erreichbar, kommt eine Meldung mit einem der nächsten Abgleiche. In seltenen Fällen kommt sie doppelt an.

## Widget

„Ideen warten auf Entscheidung“ (2×1) zählt offene Ideen ohne geltende Entscheidung und nennt, seit wann die älteste wartet.
Nicht ausgereifte Ideen zählen nicht: sie warten auf den Ersteller. Sie fügen es unter Dashboards hinzu; es erscheint nur
Konten mit `wissen.ideen_entscheiden`.
