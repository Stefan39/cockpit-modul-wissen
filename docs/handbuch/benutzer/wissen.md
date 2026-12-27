# Ideen (Modul „Wissen“)

Unter **Wissen → Ideen** stehen die Ideen Ihres Betriebs. Jede Idee ist eine Datei in einem Git-Repo; das Cockpit zeigt sie
an, nimmt neue entgegen und hält fest, wie über sie entschieden wurde. Ein Assistent (der Agent „Wissen-Abgleich“) gleicht
Repo und Cockpit alle paar Minuten ab.

## Die Liste

Die Liste zeigt je Idee Titel, Bereich und Stand, oben die, über die noch niemand entschieden hat. Über der Liste lässt sie
sich nach **Stand** und **Bereich** filtern: Werte wählen, **Filtern**; **Filter aufheben** zeigt wieder alles.

| Punkt | Stand | Bedeutung |
| --- | --- | --- |
| rot | **Offen** | Neu, wartet auf eine Entscheidung |
| gelb | **Nicht ausgereift** | Zur Überarbeitung beim Ersteller; danach wird erneut entschieden |
| grün | **Geplant** | Aufgenommen, wird umgesetzt |
| grün | **Verworfen** | Wird nicht weiterverfolgt |
| grün | **Erledigt** | Umgesetzt (das wird im Repo vermerkt, nicht im Cockpit) |

Verworfene und erledigte Ideen verschwinden 90 Tage nach ihrer letzten Änderung aus der Liste; im Repo bleiben sie. Hat eine
Idee eine Entscheidung, steht neben ihr die Marke „Geplant · Vorname“ (oder das Wort der jeweiligen Entscheidung).

Auf der Detailseite stehen Beschreibung, Verlauf aus dem Repo, die Tickets und die Datei im Repo und die Entscheidungen mit Person, Zeit und
Begründung, auch zurückgenommene. Beschreibung und Verlauf sind Text von außen: Links darin sind nicht anklickbar.

**Nach einer Entscheidung** zeigt die Detailseite sie sofort, ebenso die Marke in der Liste und „Freigaben“. Stand und Farbe in
der Liste, die Zahl im Widget, der Knopf „Ticket erzeugen“ und die Spalte „Ticket“ folgen mit dem nächsten Abgleich, höchstens
rund 5 Minuten später.

## Eine Idee erfassen

Mit dem Recht „Ideen erfassen“ steht über der Liste der Knopf **Idee erfassen**. Das Formular fragt:

- **Titel**: eine Zeile, höchstens 200 Zeichen;
- **Beschreibung**: worum es geht und was es bringt, höchstens 10.000 Zeichen;
- **Bereich**: Produkt, Betrieb, Vertrieb, Technik oder Sonstiges.

Nach dem Absenden steht die Idee unter „Erfasst, wird übernommen“. Sobald der Assistent sie ins Repo geschrieben hat, steht
sie in der Liste mit dem Stand „Offen“, und der Kasten ist leer. Das dauert einige Minuten, etwas länger, wenn Ihr Betrieb
Änderungen am Repo vorher prüfen lässt. Ändern oder löschen lässt sich eine Erfassung im Cockpit
nicht; Änderungen an einer Idee macht man im Repo.

## Über eine Idee entscheiden

Mit dem Recht „Über Ideen entscheiden“ zeigt die Detailseite die Karte **Entscheidung**, solange im Cockpit noch keine
Entscheidung gilt oder die geltende „Nicht ausgereift“ ist — unabhängig vom Status im Repo. Ist eine Idee im Repo schon
erledigt, hat eine Entscheidung keine Wirkung: erledigt geht vor, die Datei wird nicht geändert.

- **Planen**: die Idee wird aufgenommen.
- **Nicht ausgereift – zur Überarbeitung**: die Idee geht an den Ersteller zurück. Eine **Begründung ist Pflicht**: sagen Sie,
  was fehlt. Der Ersteller bekommt eine Meldung, wenn er ein Konto im Cockpit hat, und überarbeitet die Datei im Repo.
  Danach entscheiden Sie erneut (die Karte bietet dieselben drei Optionen wieder an).
- **Verwerfen**: die Idee wird nicht weiterverfolgt. Auch hier ist eine **Begründung Pflicht**.

Eine Entscheidung lässt sich zurücknehmen; dann gilt wieder die davor (oder die Idee ist wieder offen). Alles wird
protokolliert, die Begründung steht im Verlauf der Idee und kommt kurz darauf auch in die Datei im Repo.

Offene Ideen stehen für Sie außerdem als Aufgabe unter **Freigaben**, und das Widget **Ideen warten auf Entscheidung** auf der
Übersicht zählt sie.

## Ein Ticket erzeugen

An einer Idee mit dem Stand **Geplant** (nach dem Planen mit dem nächsten Abgleich) zeigt die Detailseite den Knopf **Ticket erzeugen**, wenn Sie das Recht „Ticket
erzeugen“ haben und das Modul „Tickets“ eingerichtet ist. Titel und Beschreibung der Idee, wie sie beim Klick sind, werden zum
Ticket. Spätere Änderungen an der Idee ändern das Ticket nicht.

- Das Modul „Tickets“ legt das Ticket an, meist innerhalb weniger Minuten. Der Link steht an der Idee (öffnet in neuem
  Tab), sobald der nächste Abgleich ihn geholt hat; kurz darauf steht der Ticketschlüssel auch in der Datei im Repo.
- **Zurückziehen** geht, solange der Auftrag noch nicht angenommen ist. Danach ist er auch erneut möglich. Nach der Annahme
  lässt er sich nicht mehr zurückziehen; das Ticket schließen Sie dann im Ticketsystem.
- Je Idee gibt es ein Ticket: ist es erzeugt, bleibt der Knopf weg.
- Unter **Tickets im Repo** stehen die Schlüssel, die in der Datei der Idee eingetragen sind, auch von Hand. Stehen dort schon
  welche, brauchen Sie kein neues Ticket.

## Wer was sieht

- Die Liste sehen Betriebs-Admins und Mitarbeiter.
- Erfassen, Entscheiden und „Ticket erzeugen“ hängen an je einem Recht. Ein Betriebs-Admin hat alle drei; ein Mitarbeiter
  bekommt sie über eine eigene Rolle, die ein Betriebs-Admin vergibt. Ohne das Recht fehlen Knopf und Entscheidungskarte;
  Verlauf, Begründungen und den Ticketlink sieht trotzdem jeder, der die Idee sieht.
