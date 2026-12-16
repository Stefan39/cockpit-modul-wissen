# Ideen (Modul „Wissen“)

Unter **Wissen → Ideen** stehen die Ideen Ihres Betriebs. Jede Idee ist eine Datei in einem Git-Repo; das Cockpit zeigt sie
an, nimmt neue entgegen und hält fest, wie über sie entschieden wurde. Ein Assistent (der Agent „Wissen-Abgleich“) gleicht
Repo und Cockpit alle paar Minuten ab.

## Die Liste

Die Liste zeigt je Idee Titel, Bereich und Stand, oben die, über die noch niemand entschieden hat.

| Punkt | Stand | Bedeutung |
| --- | --- | --- |
| rot | **Offen** | Neu, wartet auf eine Entscheidung |
| gelb | **Nicht ausgereift** | Zur Überarbeitung beim Ersteller; danach wird erneut entschieden |
| grün | **Geplant** | Aufgenommen, wird umgesetzt |
| grün | **Verworfen** | Wird nicht weiterverfolgt |
| grün | **Erledigt** | Umgesetzt (das wird im Repo vermerkt, nicht im Cockpit) |

Verworfene und erledigte Ideen verschwinden 90 Tage nach ihrer letzten Änderung aus der Liste; im Repo bleiben sie. Hat eine
Idee eine Entscheidung, steht neben ihr die Marke „Geplant · Vorname“ (oder das Wort der jeweiligen Entscheidung).

Auf der Detailseite stehen Beschreibung, Verlauf aus dem Repo, die Datei im Repo und die Entscheidungen mit Person, Zeit und
Begründung, auch zurückgenommene. Beschreibung und Verlauf sind Text von außen: Links darin sind nicht anklickbar.

## Eine Idee erfassen

Mit dem Recht „Ideen erfassen“ steht über der Liste der Knopf **Idee erfassen**. Das Formular fragt:

- **Titel**: eine Zeile, höchstens 200 Zeichen;
- **Beschreibung**: worum es geht und was es bringt, höchstens 10.000 Zeichen;
- **Bereich**: Produkt, Betrieb, Vertrieb, Technik oder Sonstiges.

Nach dem Absenden steht die Idee unter „Erfasst, wird übernommen“. Sobald der Assistent sie ins Repo geschrieben hat, steht
sie in der Liste mit dem Stand „Offen“, und der Kasten ist leer. Ändern oder löschen lässt sich eine Erfassung im Cockpit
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
protokolliert, die Begründung steht im Verlauf der Idee und kommt mit dem nächsten Abgleich auch in die Datei im Repo.

Offene Ideen stehen für Sie außerdem als Aufgabe unter **Freigaben**, und das Widget **Ideen warten auf Entscheidung** auf der
Übersicht zählt sie.

## Wer was sieht

- Die Liste sehen Betriebs-Admins und Mitarbeiter.
- Erfassen und Entscheiden hängen an den beiden Rechten. Ein Betriebs-Admin hat beide; ein Mitarbeiter bekommt sie über eine
  eigene Rolle, die ein Betriebs-Admin vergibt. Ohne das Recht fehlen Knopf und Entscheidungskarte; Verlauf und Begründungen
  sieht trotzdem jeder, der die Idee sieht.
