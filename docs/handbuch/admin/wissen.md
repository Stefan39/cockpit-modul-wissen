# Modul „Wissen“ verwalten (Betriebs-Admin)

Das Modul ist ein **Fachmodul**: die Ideen sind Daten Ihres Betriebs. Die Betreuung sieht es nur, wenn Sie es unter
Verwaltung → Betreuung freigeben (wie jedes Fachmodul).

## Rechte

Das Modul bringt drei eigene Rechte mit:

| Recht | Erlaubt |
| --- | --- |
| `wissen.ideen_erfassen` („Ideen erfassen“) | Knopf und Formular „Idee erfassen“ |
| `wissen.ideen_entscheiden` („Über Ideen entscheiden“) | Planen, „Nicht ausgereift“, Verwerfen, Zurücknehmen; Aufgaben unter „Freigaben“; das Widget „Ideen warten auf Entscheidung“; die Meldung „Neue Idee wartet auf Entscheidung“ |
| `wissen.ticket_erzeugen` („Ticket erzeugen“) | Knopf „Ticket erzeugen“ an geplanten Ideen und den Auftrag zurückziehen |

- **Betriebs-Admins** haben alle drei Rechte, ohne eigene Rolle.
- **Mitarbeiter** sehen die Liste, bekommen die Rechte aber nur über eine eigene Rolle (Verwaltung → System → Rollen), etwa
  eine Rolle „Ideen“ mit `wissen.ideen_erfassen` für alle und eine Rolle „Ideen entscheiden“ für die, die entscheiden.
- **Betreuung**: mit der Freigabe „Lesen und entscheiden“ alle drei Rechte, mit „Lesen“ keines.

## Installieren

Ihr Betreuer richtet den Installer ein; installiert wird unter Verwaltung → Module (Handbuch für Betreuer). Nach einer
Entscheidung folgen Stand, Widget und der Knopf „Ticket erzeugen“ mit dem nächsten Abgleich (höchstens rund 5 Minuten).

## Ticket erzeugen

Voraussetzung ist das Modul **„Tickets“**: eingerichtet, aktiv und mit laufendem Abgleich. Ohne es fehlt nur der Knopf; schon
erzeugte Links bleiben. Zurückziehen lässt sich ein Auftrag, bis der Agent des Moduls „Tickets“ ihn angenommen hat. Der Link
führt nur auf `atlassian.net`.

**Filter:** Die Liste lässt sich nach Stand und Bereich filtern.

## Erfassungen verwerfen

Erfasst jemand etwas, das nicht ins Repo soll (doppelt, aus Versehen), sehen Sie es auf der Modulseite im Kasten „Offene
Erfassungen anderer“ und können es **verwerfen**, solange der Assistent es noch nicht übernommen hat. Es wird markiert, nicht
gelöscht, und protokolliert.

## Meldungen

| Ereignis | Schwere | Wer es bekommt |
| --- | --- | --- |
| Neue Idee wartet auf Entscheidung | Achtung | Konten mit `wissen.ideen_entscheiden` |
| Idee zur Überarbeitung zurück | Achtung | der Ersteller der Idee, wenn er ein Konto hat |
| Konflikt im Abgleich der Ideen | Störung | alle, die das Modul sehen |

Achtung und Störung stehen 7 Tage in der Glocke; über Verwaltung → Kanäle lassen sie sich zusätzlich an Mail, Slack oder
Telegram leiten. Kanäle nennen nur die Art der Meldung, nie den Titel der Idee.

**Konflikt:** Wurde eine Datei im Repo geändert und liegt im Cockpit zugleich eine neuere Entscheidung vor, schreibt der
Assistent nichts und meldet den Konflikt einmal, bis jemand die Datei angleicht. Es geht nichts verloren; nach dem Angleichen
läuft der Abgleich von selbst weiter. Angleichen heißt: im Repo den Status auf die Entscheidung setzen, die Änderung im Repo
zurücknehmen oder die Entscheidung im Cockpit zurücknehmen (Einzelheiten im Handbuch für Betreuer).

## Widget

„Ideen warten auf Entscheidung“ (2×1) zählt offene Ideen ohne geltende Entscheidung und nennt, seit wann die älteste wartet.
Nicht ausgereifte Ideen zählen nicht: sie warten auf den Ersteller. Sie fügen es unter Dashboards hinzu; es erscheint nur
Konten mit `wissen.ideen_entscheiden`.
