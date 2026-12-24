# Modul „Wissen“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.6.0** oder neuer (`kern: ">=2.6.0"` im Manifest); für „Ticket erzeugen“ zusätzlich das Modul
„Tickets“ (`cockpit-modul-tickets`, Fähigkeit `ticket`). Wer von 0.1.0 kommt, liest zuerst „Umstieg von 0.1.0“.

Das Cockpit spielt weder Fachmigrationen noch
Views ein und schreibt nie in `wissen.*`: das tut der Einrichter, die Daten schreibt der Agent.

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `wissen` (Tabelle `idee`, Buchführung `_migration`) | `sql/wissen/0001_idee.sql`, `0002_abgleich.sql` | der Agent `wissen-sync` |
| Modul-View | `sql/cockpit/v_modul_wissen_idee.sql` | niemand (liest `wissen.idee`, `cockpit.entscheidung` und `cockpit.auftrag`) |
| Widget-View | `sql/cockpit/v_modul_wissen_widget_offen.sql` | niemand |
| Manifest | `cockpit-modul.yaml` | – |
| n8n-Vorlage | `vorlagen/wissen-sync.n8n.json` (erzeugt aus `vorlagen/abgleich.js`, `vorlagen/knoten/`, `vorlagen/sql/`) | – |
| Demo-Daten | `demo/ideen.sql` | nur für eine Demo-Instanz |

Was ein Mensch tut, bleibt im Cockpit: Erfassungen in `cockpit.erfassung`, Entscheidungen samt Begründung in
`cockpit.entscheidung` und `cockpit.entscheidung_begruendung`, Aufträge „Ticket erzeugen“ in `cockpit.auftrag`. Der Agent holt
alles über die Agenten-API ab.

## Welcher Stand gilt

`wissen.idee.status` ist der Stand aus dem Repo (`offen`, `geplant`, `nicht_ausgereift`, `verworfen`, `erledigt`, abgebildet
vom englischen Frontmatter `open`, `planned`, `immature`, `rejected`, `done`). Die Modul-View rechnet daraus den Stand im
Cockpit, in dieser Reihenfolge:

1. **`erledigt` im Repo geht allem vor.** Erledigt wird eine Idee nur im Repo, nach der Umsetzung.
2. **Sonst die geltende Entscheidung im Cockpit**: die jüngste nicht zurückgenommene des Moduls `wissen` für die `id`. Ein
   Wert, den das Manifest nicht mehr kennt, zählt nicht.
3. **Ohne Entscheidung der Stand aus dem Repo.**

Die Farbe: offen rot, nicht ausgereift gelb, geplant, verworfen und erledigt grün. So wirkt eine Entscheidung sofort, auch
bevor der Agent sie ins Repo geschrieben hat; und eine Idee, die im Repo schon `planned` war, als das Modul kam, ist nicht
offen. Das Widget zählt genau die roten Zeilen.

**Fenster:** gelöschte Ideen (`geloescht_am`) nie; verworfene und erledigte 90 Tage nach der letzten Änderung (Repo oder
Entscheidung); alles andere immer.

## Einrichten

Reihenfolge wie bei jedem Fachmodul: Fachmigrationen → Rechte → Views → Manifest. `<pg>` steht für den Postgres-Dienst,
`<db>` für die Datenbank des Cockpits.

### 1. Fachmigrationen

In Nummernfolge, jede Datei genau einmal (eine schon gebuchte bricht mit „schon eingespielt“ ab); die Herkunft kommt über
`PGOPTIONS` in die Buchführung `wissen._migration`. Ein eigenes Werkzeug, das gebuchte Dateien überspringt, tut dasselbe:

```bash
for f in 0001_idee 0002_abgleich; do
  docker compose exec -T -e PGOPTIONS="-c fach.herkunft=cockpit-modul-wissen@<commit>:wissen/$f.sql" <pg> \
    psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/wissen/$f.sql
done
```

0002 legt die Spalte `konflikt` an (welchen Konflikt der Agent schon gemeldet hat, siehe „Abgleich“) und macht den Pfad nur
unter lebenden Ideen eindeutig: eine gelöschte Idee gibt ihren Pfad frei.

### 2. Rolle für den Agenten

Der Agent schreibt nur in `wissen`, nie in `cockpit`. Eine eigene Rolle, angelegt vom Einrichter (nicht von der Migration):

```sql
CREATE ROLE wissen_agent LOGIN PASSWORD '<aus dem Passwortspeicher>';
GRANT USAGE ON SCHEMA wissen TO wissen_agent;
GRANT SELECT, INSERT, UPDATE ON wissen.idee TO wissen_agent;
GRANT SELECT ON wissen._migration TO wissen_agent;
-- kein DELETE (die Tabellen lehnen es ohnehin ab), kein Recht auf cockpit.*, kein CREATE
```

Der Agent markiert verschwundene Dateien (`geloescht_am`, `geloescht_von`), statt zu löschen. Mit dem Cockpit spricht er nur
über die Agenten-API: ein Token mit `vorgang_lesen` (Erfassungen, Entscheidungen und erledigte Aufträge lesen) und `modul_schreiben` (Erfassungen
quittieren, Ereignisse auslösen):

```bash
docker compose exec cockpit node dist/cli/index.js api-token-erzeugen --name wissen-sync --scope vorgang_lesen --scope modul_schreiben
```

Den Token legt der Einrichter in n8n ab, nie im Repo.

### 3. Views

```bash
docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/cockpit/v_modul_wissen_idee.sql
docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/cockpit/v_modul_wissen_widget_offen.sql
```

Beide Dateien übergeben die View am Ende der Rolle `cockpit` (`ALTER VIEW … OWNER TO cockpit`). Beide lesen direkt aus
Tabellen (Vertrag für Kundenrollen), deshalb steht die Regel für den Stand in beiden.

### 4. Manifest

```bash
docker compose exec -T cockpit node dist/cli/index.js modul-einspielen \
  --herkunft "cockpit-modul-wissen@<commit>:cockpit-modul.yaml" < cockpit-modul.yaml
docker compose exec cockpit node dist/cli/index.js module-auflisten
```

`modul-einspielen` prüft Schema und Kernversion, dass `wissen` mindestens bis 0002 eingespielt ist, und die Modul-View gegen
den Vertrag. Die Widget-View prüft der Kern erst beim Lesen; ist sie kaputt, zeigt das Widget den Fehlerzustand und der Grund
steht im Log.

Danach: Rechte an Mitarbeiter vergeben (Handbuch Admin), auf der Betreiber-Instanz die Betreuer-Freigabe setzen.

## Umstieg von 0.2.0 auf 0.2.1

Nur der Workflow ändert sich: Ein Datenbankfehler beim Speichern beendet den Lauf jetzt sichtbar als Fehler, und die Meldung
„Neue Idee“ wird nachgeholt. Das Manifest 0.2.1 einspielen (Schritt 4), dann den Workflow tauschen wie in Schritt 3 unten.

## Umstieg von 0.1.0

Keine neue Fachmigration, keine neuen Rechte für `wissen_agent`, derselbe Token. In dieser Reihenfolge:

1. Cockpit auf 2.6.0 oder neuer bringen.
2. Die Modul-View neu einspielen (Schritt 3 oben) und das Manifest einspielen (Schritt 4).
3. In n8n den alten Workflow deaktivieren, `vorlagen/wissen-sync.n8n.json` neu importieren und im Knoten „Einstellungen“ die
   eigenen Werte eintragen. **Danach an jedem Knoten den Zugang prüfen** (Tabelle unter „Einrichten in n8n“); neu ist
   „Aufträge lesen“. Ein Lauf von Hand, dann aktivieren und den alten Workflow entfernen. Nie beide gleichzeitig aktiv.
4. Mitarbeitern bei Bedarf das Recht `wissen.ticket_erzeugen` geben (Handbuch Admin).

## Abgleich (n8n-Vorlage `wissen-sync`)

Der Agent ist ein n8n-Workflow: `vorlagen/wissen-sync.n8n.json`. Er läuft **alle 5 Minuten** und auf Anstoß über den
Webhook **„Jetzt abgleichen“**. Ein Lauf:

1. liest den Ordner `ideen/` im Repo und jede Datei darin (Forgejo-API),
2. liest `wissen.idee` (Stand des letzten Abgleichs), die offenen Erfassungen, die geltenden Entscheidungen und die
   erledigten Aufträge (`GET /intern/vorgaenge/auftraege?von=wissen`, Agenten-API),
3. plant im Code-Knoten „Plan“ (`planen` aus `vorlagen/abgleich.js`), was zu tun ist,
4. führt je Idee aus: Commit ins Repo → Zeile in `wissen.idee` → Erfassung quittieren → Ereignisse. Scheitert der Commit
   (etwa weil jemand die Datei gerade geändert hat), endet es für diese Idee dort; der nächste Lauf plant neu.

Was wohin geht:

| Im Cockpit / Repo | Der Agent tut |
| --- | --- |
| neue Erfassung | Datei `ideen/<slug des Titels>.md` mit `status: open`, `cockpit_id`, `cockpit_erfassung`; Zeile mit Ersteller (`von.id`); Quittung; Ereignis „Neue Idee“ |
| neue Datei im Repo | Zeile; Ereignis „Neue Idee“, wenn ihr Status `open` ist (eine Datei mit `planned` oder `done` wartet auf nichts). **Erster Lauf** (`wissen.idee` ganz leer, etwa beim Anbinden eines bestehenden Repos): keine Ereignisse für Repo-Dateien, Erfassungen melden weiter |
| neue Datei am Pfad einer gelöschten Idee | eine neue Idee mit eigener Kennung (`<slug>-2` …), ohne die Entscheidungen der alten. Nur mit der `cockpit_id` der alten Idee im Frontmatter wird die alte Zeile wiederbelebt |
| Entscheidung im Cockpit | `status` und `updated` in der Datei, Eintrag im Abschnitt `## Verlauf` mit Zeitpunkt, Wert, Person und Begründung als Zitat; bei „Nicht ausgereift“ Ereignis an den Ersteller, wenn die Idee aus einer Erfassung stammt |
| Entscheidung im Cockpit zurückgenommen | Eintrag `- <Zeitpunkt> · Entscheidung zurückgenommen`, dann die wieder geltende Entscheidung (Status wie sie) oder, wenn keine mehr gilt, Status `open` |
| erledigter Auftrag „Ticket erzeugen“ | Schlüssel in das Frontmatter `tickets` der Datei, siehe „Ticketschlüssel“ |
| Statuswechsel oder Text im Repo | nur die Zeile in `wissen.idee`; das Cockpit selbst schreibt der Agent nie |
| Datei im Repo gelöscht | Zeile markiert (`geloescht_am`, `geloescht_von = wissen-sync`), nie gelöscht |

Status im Repo englisch, im Cockpit deutsch: `open` ↔ offen, `planned` ↔ geplant, `immature` ↔ nicht ausgereift, `rejected`
↔ verworfen, `done` ↔ erledigt. Unbekannte Werte gelten als offen. Commits tragen den Autor `wissen-sync` und die Nachricht
`wissen(ideen): <betreff>` mit Absatz `Warum: …`.

**Woran der Agent eine übernommene Entscheidung erkennt:** am **letzten** Eintrag `- <Zeitpunkt> · Entscheidung: <wert> ·
<Person>` (oder `… · Entscheidung zurückgenommen`) im Abschnitt `## Verlauf` der Datei, ungekürzt (in `wissen.idee.verlauf`
steht er auf 10.000 Zeichen gekappt). Nennt er die geltende Entscheidung nicht, schreibt der Agent sie bzw. die Rücknahme.
Liefert die API die Höchstzahl von 500 Entscheidungen, nimmt der Agent keine Rücknahme ohne Ersatz an (eine fehlende kann
dann auch nur aus der Liste gefallen sein). Diesen Eintrag nicht von Hand ändern; Text von Menschen (Beschreibung, Begründung) kann ihn nicht
vortäuschen, weil der Agent solche Zeilen maskiert (`\`) bzw. als eingerücktes Zitat (`  > `) schreibt.

### Ticketschlüssel

Der Agent ergänzt `tickets: [<schluessel>]` und ändert sonst nichts (auch nicht `status`, `updated` oder den Verlauf).

- Vorhandene Einträge bleiben. Eine Liste in eckigen Klammern und eine Blockliste werden verlängert; ein einzelner Wert oder
  eine Aufzählung mit Kommas wird zur Liste. Steht der Schlüssel schon dort, passiert nichts.
- Jede andere Zeile der Datei bleibt Byte für Byte stehen, auch die Zeilenenden.
- Das Eintragen setzt „Zuletzt geändert“ der Idee im Cockpit neu. Erledigte (und verworfene) Ideen bleiben dadurch länger
  in der Liste: die 90 Tage beginnen von vorn.
- Im Zweifel schreibt er nichts: etwa bei einer Liste in eckigen Klammern über mehrere Zeilen, verschachtelten Einträgen,
  `tickets :` oder `"tickets":`, Leerzeichen hinter einer `---`-Zeile oder einem Frontmatter ohne schließende Zeile. Der
  Schlüssel fehlt dann im Repo, bis jemand die Datei vereinfacht; der Link im Cockpit ist davon unberührt. „Plan“ gibt je
  Lauf einen Hinweis mit Pfad und Grund aus (`console.log`, sichtbar bei manueller Ausführung bzw. im Log von n8n).
- Geschrieben wird nur, was wie ein Jira-Schlüssel aussieht (`ABC-123`).
- Geschrieben wird nur in eine Datei, die seit dem letzten Abgleich unverändert ist. Wurde sie geändert, übernimmt ein Lauf
  die Änderung und der nächste trägt ein. Bei einem Konflikt (E9, unten) wird nichts geschrieben, auch kein Schlüssel.
- Wer den Schlüssel im Repo entfernt, bekommt ihn mit dem nächsten Abgleich zurück: der Auftrag steht weiter im Cockpit.
- Die API liefert die jüngsten 500 erledigten Aufträge.

**Aufträge nicht lesbar** (Cockpit antwortet nicht oder lehnt ab): Der übrige Abgleich läuft durch, danach endet der Lauf in
n8n als Fehler („wissen-sync gestört: Aufträge lesen (HTTP …)“). Der nächste Lauf holt das Eintragen nach. **Datenbank beim
Speichern weg oder ohne Recht:** Der Lauf endet als Fehler, für die betroffenen Ideen ohne Quittung und Meldung. Die Daten
bleiben heil: Der nächste Lauf holt Zeile, Quittung und die Meldung „Neue Idee“ nach. Nur „Idee zur Überarbeitung zurück“
entfällt, wenn die Datei da schon ins Repo geschrieben war.

**Fehlgeschlagene Ausführungen melden lassen:** Die Störungen oben stehen nur in n8n. Richten Sie dort einen Error-Workflow
ein (Workflow → Settings → Error workflow), der fehlgeschlagene Ausführungen meldet.

### Einrichten in n8n

1. **Zugänge anlegen** (n8n → Credentials), genau mit diesen Namen; die Vorlage nennt nur die Namen:

   | Name | Typ | Inhalt |
   | --- | --- | --- |
   | `Forgejo wissen-sync` | Header Auth | Name `Authorization`, Wert `token <Forgejo-Token>`. Token nur für das Ideen-Repo, Recht „repository: read and write“ |
   | `Cockpit wissen-sync` | Header Auth | Name `Authorization`, Wert `Bearer <cpk_…>` aus `api-token-erzeugen` (oben, Scopes `vorgang_lesen` + `modul_schreiben`) |
   | `Cockpit DB wissen-sync` | Postgres | die Rolle `wissen_agent` (oben), Datenbank des Cockpits |
   | `Webhook wissen-sync` | Header Auth | ein selbst gewählter Kopf, etwa Name `X-Wissen-Sync`, Wert ein langes Zufallswort; schützt „Jetzt abgleichen“ |

2. **Importieren:** n8n → Workflows → Import from File → `vorlagen/wissen-sync.n8n.json`. **Danach jeden Knoten mit
   Zugang öffnen und prüfen, dass einer ausgewählt ist.** n8n ordnet die Zugänge beim Import nicht immer über den Namen
   zu, und gerade bei den HTTP-Knoten fehlt dann oft das Warnzeichen (beobachtet: Postgres und Webhook
   zugeordnet, die sieben HTTP-Knoten leer). Ohne Zugang endet der Lauf ohne klare Meldung.

   | Knoten | Zugang |
   | --- | --- |
   | „Forgejo Ordner lesen“, „Datei lesen“, „Forgejo schreiben“ | `Forgejo wissen-sync` |
   | „Erfassungen lesen“, „Entscheidungen lesen“, „Aufträge lesen“, „Quittieren“, „Ereignis senden“ | `Cockpit wissen-sync` |
   | „Ideen lesen“, „Idee speichern“ | `Cockpit DB wissen-sync` |
   | „Jetzt abgleichen“ | `Webhook wissen-sync` |

   Wird die Vorlage ein zweites Mal in dieselbe
   n8n-Instanz importiert (zweites Repo), im Knoten „Jetzt abgleichen“ Pfad (`wissen-sync-jetzt`) und Webhook-ID ändern —
   beide müssen je Instanz eindeutig sein.
3. **Knoten „Einstellungen“** ausfüllen: `forgejoUrl` (ohne `/` am Ende), `repo` als `owner/name`, `zweig`, `cockpitUrl`
   (Domain der Instanz oder `http://cockpit:3000` im selben Docker-Netz), `autorEmail` für die Commits.
4. **Erster Lauf von Hand**, noch nicht aktivieren: unten „Execute workflow“ und als Auslöser „Alle 5 Minuten“ wählen.
   Nicht das Play-Symbol an einem einzelnen Knoten: das führt nur diesen Knoten aus, und ohne Aufruf wartet „Jetzt
   abgleichen“ nur auf den Webhook. Prüfen: jede Datei aus `ideen/` steht in
   `wissen.idee` (`SELECT id, pfad, status FROM wissen.idee`) und in der Liste im Cockpit; offene Erfassungen sind Dateien
   geworden und aus dem Kasten „Erfasst, wird übernommen“ verschwunden. Ein zweiter Lauf von Hand tut nichts mehr (keine
   Commits, keine Ereignisse) — das ist der Normalfall.
5. **Aktivieren.** Anstoßen von außen:
   `curl -X POST -H "X-Wissen-Sync: <Wert>" https://<n8n>/webhook/wissen-sync-jetzt`.

Voraussetzungen: Forgejo mit der API `POST /repos/{owner}/{repo}/contents` (mehrere Dateien in einem Commit; seit Forgejo
1.20). Der Code-Knoten braucht keine erlaubten Module (`crypto`, `Buffer` werden nicht genutzt).

### Konflikte (E9)

Der Agent merkt sich je Datei den Blob-SHA des letzten Abgleichs (`wissen.idee.blob_sha`). **Hat ein Mensch die Datei
seitdem geändert und wartet im Cockpit eine Entscheidung, die noch nicht im Verlauf steht,** schreibt er weder Repo noch
Zeile, meldet einmal „Konflikt im Abgleich der Ideen“ (Glocke, Titel der Idee) und merkt sich den gemeldeten Stand in
`wissen.idee.konflikt`. Jeder weitere Lauf prüft erneut, meldet denselben Konflikt aber nicht noch einmal.

**Provozieren (Probelauf):** eine Idee im Cockpit verwerfen (mit Begründung), **bevor** der nächste Lauf kommt die Datei im Repo
ändern (etwa die Beschreibung), dann „Jetzt abgleichen“. Erwartet: kein Commit, Meldung in der Glocke, `konflikt` gesetzt,
Repo und Entscheidung unverändert.

**Auflösen** — eins davon:

- **Im Repo angleichen:** in der Datei `status` auf den entschiedenen Wert setzen (`rejected` für verworfen, `planned`,
  `immature`). Der nächste Lauf übernimmt die Änderung, der übernächste hängt den Verlaufseintrag mit Begründung an.
- **Änderung zurücknehmen:** die Datei auf den Stand des letzten Abgleichs zurücksetzen (`git revert`); dann schreibt der
  Agent die Entscheidung wie gewohnt.
- **Entscheidung zurücknehmen** im Cockpit, wenn die Änderung im Repo gilt; der Agent übernimmt dann die Datei.

Danach ist `konflikt` wieder leer. Geht ein Commit ins Leere, weil die Datei zwischen Lesen und Schreiben geändert wurde, lehnt
Forgejo ihn wegen des SHA ab — auch dann wird nichts überschrieben.

### Grenzen

- **Dateien müssen gültiges UTF-8 sein.** Andere (etwa Latin-1) rührt der Agent nicht an: nichts wird ins Repo oder nach
  `wissen.idee` geschrieben, eine Entscheidung dazu bleibt unübernommen, „Plan“ gibt einen Hinweis aus. Als UTF-8 speichern.
- Antwortet Forgejo auf den Ordner `ideen/` mit 404 (fehlt, aber auch bei falschem Repo, Zweig oder fehlendem Zugriff),
  gilt das Repo nur als leer, wenn `wissen.idee` keine lebenden Ideen hat; sonst bricht der Lauf ohne Schreiben ab (Fehler
  in der n8n-Ausführung: Einstellungen und Forgejo-Zugang prüfen).

- Eine Datei **ohne** `cockpit_id`, die umbenannt wird, ist für das Cockpit eine neue Idee; die alte Zeile wird als gelöscht
  markiert. Mit `cockpit_id` bleibt sie dieselbe.
- Verwirft ein Betriebs-Admin eine Erfassung genau zwischen Lesen und Quittieren, steht die Datei schon im Repo; sie ist dann
  eine normale Idee und kann im Repo gelöscht werden.
- Ereignisse sind Hinweise: scheitert das Senden, wiederholt der Agent es nicht (die Zeile ist schon geschrieben).
- Je Lauf eine Anfrage je Datei an Forgejo; für einige hundert Ideen reicht der 5-Minuten-Takt.

## Kennungen und Pfade

- `id` (Frontmatter `cockpit_id`): `^[a-z0-9][a-z0-9-]{0,39}$`, nicht `erfassen`. Woher der Agent sie nimmt, in dieser
  Reihenfolge: die Zeile mit demselben `pfad`; sonst eine gültige, noch freie `cockpit_id` aus dem Frontmatter (so bleibt
  eine umbenannte Datei dieselbe Idee); sonst aus dem Dateinamen (Kleinbuchstaben, Umlaute als `ae`/`oe`/`ue`/`ss`, andere
  Zeichen `-`, höchstens 40 Zeichen), bei Kollision mit `-2`, `-3`. Der Agent schreibt eine abgeleitete `id` nicht in die
  Datei zurück; stabil ist sie über die Zeile. Höchstens 40 Zeichen, damit sie als
  Kennung in `daten` eines Ereignisses passt (`{"idee": "<id>"}`). Sie ist die Vorgangs-ID der Entscheidungen; eine geänderte
  `id` ist für das Cockpit eine andere Idee.
- `pfad`: `ideen/<datei>.md`, höchstens 300 Zeichen (längere übergeht der Agent mit einem Hinweis im Plan), eindeutig unter
  lebenden Ideen.
- `bereich`: ein Schlüssel in Kleinbuchstaben. Das Formular bietet „Produkt“, „Betrieb“, „Vertrieb“, „Technik“, „Sonstiges“
  an und liefert genau dieses Wort; der Agent speichert es klein (`technik`). Die View zeigt die fünf bekannten Schlüssel
  deutsch, jeden anderen so, wie er ist.
- `erstellt_von_konto`: `von.id` der Erfassung, damit „Idee zur Überarbeitung zurück“ den Ersteller erreicht
  (`betrifft`).

## Demo

```bash
docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < demo/ideen.sql
```

Sechs erfundene Ideen, je Stand mindestens eine. Entscheidungen bringt die Demo nicht mit (sie brauchen ein Konto); die
Stände kommen aus dem Repo-Status.

## Entwicklung

```bash
npm ci
docker compose -f <kern>/docker/compose.dev.yaml up -d postgres
TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/wissen_modul_test npm test
npm run typecheck && npm run lint && npm run secretscan
npm run vorlage   # nach Änderungen an vorlagen/abgleich.js, vorlagen/knoten/ oder vorlagen/sql/
```

Die Logik des Abgleichs liegt als reines JavaScript in `vorlagen/abgleich.js` (Tests in `test/abgleich.test.ts`), die
SQL der Postgres-Knoten in `vorlagen/sql/` (gegen die Testdatenbank mit den Rechten von `wissen_agent` geprüft,
`test/speichern.test.ts`). `npm run vorlage` baut daraus `vorlagen/wissen-sync.n8n.json`; `test/vorlage.test.ts` schlägt
fehl, wenn die eingecheckte Vorlage nicht dazu passt.

Die Tests legen die Testdatenbank selbst an, migrieren sie mit den Migrationen des Kerns, legen die Rolle `cockpit` an,
falls sie fehlt, und spielen das Manifest über `modul-einspielen` ein. Ohne `TEST_DATABASE_URL` werden die
Datenbank-Tests übersprungen; das zählt nicht als grün.
