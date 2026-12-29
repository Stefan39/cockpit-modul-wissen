# Modul „Wissen“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.10.0** oder neuer (`kern: ">=2.10.0"` im Manifest) mit eingerichtetem
[Installer](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#installer-einrichten-freiwillig);
für „Ticket erzeugen“ zusätzlich das Modul „Tickets“ (`cockpit-modul-tickets`, Fähigkeit `ticket`). Der Installer legt Schema,
Tabellen, Views und Datenbankrollen an; die Daten schreibt der Agent. Das Cockpit selbst schreibt nie in `wissen.*`.

Der Agent `wissen-sync` ist ein n8n-Workflow (unten „Abgleich“). Ohne ihn kommen keine Ideen an, und Entscheidungen stehen
nicht in der Liste.

Schon mit 0.5.0 installiert? Dann weiter bei [„Von 0.5.0 auf 0.6.0“](#von-050-auf-060), mit 0.4.0 bei [„Von 0.4.0 auf 0.5.0“](#von-040-auf-050), mit 0.3.0 zuerst bei
[„Von 0.3.0 auf 0.4.0“](#von-030-auf-040). Von Hand eingerichtet (bis Version
0.2.1)? Dann weiter bei [„Von 0.2.1 umsteigen“](#von-021-umsteigen). Das Einrichten ohne Installer beschreibt nur noch
[der Stand 0.2.1](https://github.com/Stefan39/cockpit-modul-wissen/blob/fe298a6/docs/handbuch/betreuer/wissen.md).

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `wissen` (Tabellen `idee` und `meldung`, Buchführung `_migration`) | `sql/wissen/0001_idee.sql`, `0002_abgleich.sql`, `0003_rueckmeldung.sql`, `0004_meldung.sql` | der Agent `wissen-sync` |
| Rechte der Rolle `wissen_agent` | `sql/rechte.sql` | – |
| Modul-View | `sql/views/v_modul_wissen_idee.sql` | niemand (liest nur `wissen.idee`) |
| Widget-View | `sql/views/v_modul_wissen_widget_offen.sql` | niemand |
| Manifest | `cockpit-modul.yaml` | – |
| n8n-Vorlage | `vorlagen/wissen-sync.n8n.json` (erzeugt aus `vorlagen/abgleich.js`, `vorlagen/knoten/`, `vorlagen/sql/`) | – |
| Demo-Daten | `demo/ideen.sql` | nur für eine Demo-Instanz |

Was ein Mensch tut, bleibt im Cockpit: Erfassungen in `cockpit.erfassung`, Entscheidungen samt Begründung in
`cockpit.entscheidung` und `cockpit.entscheidung_begruendung`, Aufträge „Ticket erzeugen“ in `cockpit.auftrag`. Der Agent holt
alles über die Agenten-API ab. Die Views eines installierten Moduls lesen nichts in `cockpit`: was die Liste braucht, trägt der
Agent in `wissen.idee` ein (`entscheidung`, `entschieden_am`, `ticket_url`).

## Welcher Stand gilt

`wissen.idee.status` ist der Stand aus dem Repo (`offen`, `geplant`, `nicht_ausgereift`, `verworfen`, `erledigt`, abgebildet
vom englischen Frontmatter, siehe die Tabelle unter „Abgleich“). Die Modul-View rechnet daraus den Stand im
Cockpit, in dieser Reihenfolge:

1. **`erledigt` im Repo geht allem vor.** Von Hand gesetzt bleibt es, der Agent ändert die Datei nicht mehr. Kam es durch
   „Erledigt“ im Cockpit, lässt es sich dort zurücknehmen; ohne frühere Entscheidung steht die Idee dann mit Tickets auf `planned`,
   ohne auf `open` (was vorher galt, steht nirgends).
2. **Sonst die geltende Entscheidung im Cockpit** (`wissen.idee.entscheidung`): die jüngste nicht zurückgenommene. Ein Wert,
   den das Manifest nicht mehr kennt, zählt nicht.
3. **Ohne Entscheidung der Stand aus dem Repo.**

Eine geplante Idee steht auf **Umgesetzt?**, wenn alle ihre Tickets fertig sind und das letzte nach der geltenden Entscheidung
fertig wurde ([„Ticketstatus“](#ticketstatus)). Fertig wird ein Ticket für den Agenten in dem Lauf, der es zuerst so sieht: beim
Einschalten fragt das Cockpit deshalb auch nach Ideen, deren Tickets schon lange fertig sind.

Die Farbe: offen rot, nicht ausgereift und „Umgesetzt?“ gelb, geplant, verworfen und erledigt grün. Eine Idee, die im Repo schon `planned` war,
als das Modul kam, ist nicht offen. Das Widget zählt die roten Zeilen und „Umgesetzt?“.

**Verzug:** Entscheidungskarte, die Marke „Geplant · Name“ und „Freigaben“ stimmen sofort, die liest das Cockpit selbst. Stand,
Farbe, Widget, der Knopf „Ticket erzeugen“ und die Spalte „Ticket“ folgen mit dem nächsten Abgleich (höchstens rund 5 Minuten).

**Fenster:** gelöschte Ideen (`geloescht_am`) nie; verworfene und erledigte 90 Tage nach der letzten Änderung (Repo oder
Entscheidung); alles andere immer.

## Einrichten

### 1. Installieren

Eine [Sicherung der Datenbank](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/sicherung.md) anlegen, dann
im Cockpit unter **Verwaltung → Module → Modul hinzufügen**:

| Feld | Wert |
| --- | --- |
| Adresse | `https://github.com/Stefan39/cockpit-modul-wissen` |
| Version | `0.6.0` |

**Paket prüfen**, dann **Installation beantragen**. Wer freigibt, steht im
[Admin-Handbuch des Cockpits](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/admin/module.md). Spätere Versionen
installieren Sie genauso; das Passwort des Agenten bleibt dabei. Danach: Rechte an Mitarbeiter vergeben (Handbuch Admin), auf
der Betreiber-Instanz die Betreuer-Freigabe setzen.

### 2. Einrichten im Cockpit

Unter **Verwaltung → Module** beim Modul „Wissen“ auf **Einrichten**:

1. **Domain des Ticketsystems:** vorbelegt mit `atlassian.net`. Liegt Ihr Ticketsystem woanders, tragen Sie seine Domain ein
   und speichern Sie (siehe [„Ticketsystem“](#ticketsystem)).
2. **Vorlage herunterladen** (`wissen-sync.n8n.json`), Import unter [„Einrichten in n8n“](#einrichten-in-n8n).
3. **Token erzeugen.** Es erscheint **genau einmal**, gilt nur für das Modul „Wissen“ und hat genau die Rechte, die der Agent
   braucht (`vorgang_lesen`, `modul_schreiben`). Die Anmeldung darf dafür höchstens 15 Minuten alt sein. Der Betriebs-Admin
   kann das immer; die Betreuung braucht bei diesem Fachmodul seine Freigabe „Lesen und entscheiden“ (Verwaltung → Betreuung).
4. **Passwort der Datenbankrolle** `wissen_agent` (sie liest und schreibt nur `wissen.idee`, `wissen.meldung` und `wissen.ticket`, kein
   `DELETE`, nichts in `cockpit`) auf dem Server setzen:

   ```bash
   docker compose exec cockpit-installer node dist/cli/index.js agent-zugang wissen
   ```

   In Coolify (den Namen zeigt `docker ps`):

   ```bash
   docker exec <installer-container> node dist/cli/index.js agent-zugang wissen
   ```

   Es erscheint einmal; jeder weitere Aufruf ersetzt es.

Token und Passwort legt der Einrichter in n8n ab, nie im Repo. Ob sich der Agent gemeldet hat, zeigt dieselbe Seite nach seinem
ersten Lauf („Verbunden, zuletzt vor …“).

### Ticketsystem

Die Einstellung legt fest, wohin die Links „Ticket“ führen dürfen: eine Domain oder mehrere durch Komma, ohne `https://`, Pfad
oder `*`; Subdomains gelten mit. Ein Link auf eine andere Domain steht als Text in der Liste. Eine Änderung wirkt sofort auf die
Seiten. Ein schon gestellter Auftrag „Ticket erzeugen“ behält die Domains, die beim Klick galten: meldet das Modul „Tickets“
einen Link außerhalb davon, lehnt das Cockpit ihn ab, und der Auftrag bleibt auf „In Arbeit“. Stellen Sie die Domain deshalb
ein, bevor jemand das erste Ticket erzeugt.

Ein eigenes Repo (Fork) braucht es dafür nicht mehr. Haben Sie für eine andere Domain früher einen installiert, übernehmen Sie
dort den Stand 0.6.0: der Installer ersetzt nur ein Modul mit derselben `quelle`.

## Von 0.5.0 auf 0.6.0

Neu in 0.6.0: die Entscheidung „Erledigt“ und, auf Wunsch, der [Ticketstatus](#ticketstatus) mit der Frage „Umgesetzt?“. Ideen,
Entscheidungen und Aufträge bleiben unverändert, ebenso Token und Passwort der Datenbankrolle.

1. **Sicherung der Datenbank** anlegen. Zurück auf 0.5.0 führt nur sie.
2. **Zuerst das Modul aktualisieren** (Version `0.6.0`), dann gleich die Vorlage tauschen, wie unter
   [„Von 0.4.0 auf 0.5.0“](#von-040-auf-050), Schritte 3 bis 8. Die alte Vorlage läuft bis dahin weiter, kennt aber „Erledigt“
   nicht: **vor dem Tausch niemanden „Erledigt“ wählen lassen.** Sie hielte eine frühere Entscheidung für zurückgenommen und setzte
   die Idee im Repo vorübergehend auf offen.
3. Der Ticketstatus ist ab Werk aus. Einschalten: [„Ticketstatus“](#ticketstatus).

## Von 0.4.0 auf 0.5.0

Sie können dabei gleich 0.6.0 installieren.


Neu in 0.5.0: das Schreiben über einen geprüften Branch und das Format `wissensbasis` ([„Schreibweg“](#schreibweg)), Meldungen, die
wiederholt werden, bis das Cockpit sie annimmt ([„Meldungen“](#meldungen)), und „Tickets im Repo“ auf der Detailseite. Ideen,
Entscheidungen und Aufträge bleiben unverändert, **ebenso Token und Passwort der Datenbankrolle.** Für das Neue braucht es die neue
n8n-Vorlage; die alte läuft bis zum Tausch weiter.

1. **Sicherung der Datenbank** anlegen
   ([Sicherung und Wiederherstellung](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/sicherung.md)).
   Zurück auf 0.4.0 führt nur sie: ältere Versionen lehnt der Installer ab.
2. **Zuerst das Modul aktualisieren:** unter Verwaltung → Module die Version `0.5.0` installieren (wie oben unter „Installieren“).
   Die neue Vorlage läuft nicht gegen das alte Schema.
3. Unter **Einrichten** die **Vorlage herunterladen** und in n8n als neuen Workflow importieren. Noch nicht aktivieren.
4. Im Knoten **„Einstellungen“** die Werte des alten Workflows eintragen. Neu sind `schreiben`, `schreibBranch` und `format`: mit den
   Vorgaben schreibt der Agent wie bisher direkt auf `zweig`.
5. **An jedem Knoten den Zugang prüfen** (Tabelle unter [„Einrichten in n8n“](#einrichten-in-n8n)). n8n setzt beim Import
   gelegentlich einen fremden ein, ohne zu warnen. Neu sind „Schreib-Branch lesen“, „Meldungen lesen“ und „Ergebnis festhalten“.
6. **Die Einstellungen des Workflows** (Workflow → Settings) gehen beim Import verloren: Zeitlimit (Timeout) und Error-Workflow
   vom alten Workflow übernehmen.
7. **Ein Lauf von Hand** („Execute workflow“, Auslöser „Alle 5 Minuten“), während beim alten gerade keine Ausführung läuft. Er muss
   ohne Fehler durchlaufen und füllt „Tickets im Repo“; „Zuletzt geändert“ bleibt, und dafür kommt keine Meldung.
8. Erst dann **den alten Workflow deaktivieren**, warten, bis keine Ausführung mehr läuft, und **den neuen aktivieren.** Nie beide
   zugleich: sie schrieben und meldeten doppelt. Läuft der neue, den alten entfernen.

### Auf ein anderes Repo mit geschütztem Hauptzweig umziehen

Erst nach dem Update und getrennt davon, in zwei Stufen. Steht im alten Repo noch ein Branch des Agenten, zuerst übernehmen lassen
und einen Lauf abwarten; davor wieder eine Sicherung anlegen.

1. **Nur lesen:** in „Einstellungen“ `repo`, `zweig` und, falls nötig, `forgejoUrl` auf das neue Repo stellen, `format` passend
   wählen und `schreiben` auf `aus`. Der Zugang `Forgejo wissen-sync` braucht ein Token für das neue Repo. Einen Lauf abwarten und
   die Liste prüfen. Gibt es im neuen Repo noch keinen Ordner `ideen/`, bricht der Lauf ab, ohne etwas zu ändern.
2. **Schreiben über den Branch:** `schreiben` auf `branch` und `schreibBranch` auf den Namen, den der Prüfworkflow im Repo erwartet.
   Das Token in `Forgejo wissen-sync` braucht jetzt Schreibrecht und muss diesen Branch anlegen dürfen (Branch-Schutz im Repo
   prüfen); ein Token nur zum Lesen aus Stufe 1 ersetzen. Mit einer Entscheidung ausprobieren, dass der Prüfworkflow den Branch
   übernimmt und löscht.

**Ideen des alten Repos, die es im neuen nicht gibt, verschwinden schon in Stufe 1 aus der Liste.** Ihre Zeilen werden als gelöscht
markiert, nicht gelöscht; die Dateien im alten Repo bleiben. Dateien mit demselben Pfad oder derselben `cockpit_id` bleiben dieselbe
Idee, **auch mit ihrer alten Entscheidung:** passt der Status im neuen Repo dazu, trägt der Agent sie in Stufe 2 in die Datei ein,
sonst meldet er schon in Stufe 1 einen Konflikt. Vor dem Umzug deshalb die Pfade unter `ideen/` in beiden Repos vergleichen; steht
hinter einem gleichen Pfad eine andere Idee, die Entscheidung im Cockpit zurücknehmen und einen Lauf abwarten. Jede andere Datei
mit `status: open` gilt als neue Idee und löst eine Meldung aus.

## Von 0.3.0 auf 0.4.0

Sie können dabei gleich 0.5.0 installieren: überall, wo hier `0.4.0` als Version steht, `0.5.0` nehmen, danach die Vorlage tauschen
wie unter [„Von 0.4.0 auf 0.5.0“](#von-040-auf-050), Schritte 3 bis 8.

Neu in 0.4.0 ist nur die Einstellung „Domain des Ticketsystems“; Ideen, Entscheidungen und Aufträge bleiben unverändert, ebenso das Passwort
der Datenbankrolle und das bisherige Token. **Sie müssen nichts neu importieren:** die n8n-Vorlage aus 0.3.0 läuft weiter. Zuerst
muss das Cockpit auf 2.10.0 oder neuer sein.

1. **Sicherung der Datenbank** anlegen
   ([Sicherung und Wiederherstellung](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/sicherung.md)).
   **Sobald 0.4.0 aktiv ist, führt ein Weg zurück auf Cockpit 2.9 nur noch über diese Sicherung.**
2. **Aktualisieren:** unter Verwaltung → Module die Version `0.4.0` installieren (wie oben unter „Installieren“). Danach unter
   **Einrichten** die „Domain des Ticketsystems“ prüfen.
3. Auf derselben Seite **ein neues Token erzeugen** (oben, „Einrichten im Cockpit“, Punkt 3).
4. In n8n im Zugang `Cockpit wissen-sync` den Wert durch `Bearer <neues Token>` ersetzen und speichern.
5. **Ein Lauf von Hand** („Execute workflow“, Auslöser „Alle 5 Minuten“). Er muss ohne Fehler durchlaufen; die Seite
   „Einrichten“ zeigt beim Agenten danach „Verbunden“.
6. Erst jetzt **das alte Token widerrufen.** Es ist an kein Modul gebunden und steht deshalb nicht auf der Seite, sondern nur in
   der Liste auf dem Server: das mit Ihrem bisherigen Namen (meist `wissen-sync`) **ohne** den Zusatz „nur Modul …“.

   ```bash
   docker compose exec cockpit node dist/cli/index.js api-token-auflisten
   docker compose exec cockpit node dist/cli/index.js api-token-widerrufen --id <Nummer>
   ```

   In Coolify:

   ```bash
   docker exec <cockpit-container> node dist/cli/index.js api-token-auflisten
   docker exec <cockpit-container> node dist/cli/index.js api-token-widerrufen --id <Nummer>
   ```

## Von 0.2.1 umsteigen

Für eine Instanz, auf der das Modul von Hand eingerichtet wurde (auch ab 0.1.0 und 0.2.0). Die Ideen bleiben, der Agent behält
Rolle, Passwort und Token (ein an das Modul gebundenes Token können Sie danach wie unter „Von 0.3.0 auf 0.4.0“, Schritte 3 bis 6,
einsetzen); in n8n wird nur der Workflow getauscht. `<postgres-dienst>` steht für den Postgres-Dienst,
`<datenbank>` für die Datenbank des Cockpits.

1. Cockpit auf 2.10.0 oder neuer bringen und den
   [Installer einrichten](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#installer-einrichten-freiwillig).
2. **Sicherung** anlegen, mit den Rollen
   ([Sicherung und Wiederherstellung](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/sicherung.md)). Bis zur
   Installation läuft das alte Modul weiter; **nach der Installation führt nur die Sicherung zurück.**
3. In n8n den Workflow deaktivieren und **warten, bis keine Ausführung mehr läuft** (n8n → Executions). Das Deaktivieren hält eine
   laufende Ausführung nicht an.
4. Das vorhandene Schema an den Installer übergeben. Das SQL erzeugt der Dienst des Installers, mit dessen Umgebung:

   ```bash
   docker compose run --rm --no-deps -T cockpit-installer node dist/cli/index.js installer-sql --schema wissen > installer.sql
   docker compose cp installer.sql <postgres-dienst>:/tmp/installer.sql
   docker compose exec <postgres-dienst> psql -U postgres -d <datenbank>
   ```

   In Coolify, auf dem Server, im laufenden Container des Installers (den Namen der Container zeigt `docker ps`):

   ```bash
   docker exec <installer-container> node dist/cli/index.js installer-sql --schema wissen > installer.sql
   docker cp installer.sql <postgres-container>:/tmp/installer.sql
   docker exec -it <postgres-container> psql -U postgres -d <datenbank>
   ```

   Der Befehl führt nichts aus; die Rollennamen nimmt er aus den Adressen des Installers. Dann in `psql`, wie in
   [Schritt 3 der Ersteinrichtung](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#3-als-superuser-ausführen):

   ```
   \set ON_ERROR_STOP on
   \prompt 'Passwort für cockpit_installer: ' installer_passwort
   \prompt 'Passwort für cockpit_leser: ' leser_passwort
   \i /tmp/installer.sql
   \q
   ```

   Geben Sie die Passwörter ein, die in der `.env` (Coolify: in den Variablen) der Instanz stehen: die Datei setzt sie neu. Ohne
   diesen Schritt lehnt der Installer die Installation ab; das alte Modul läuft bis dahin unverändert.

   Danach die Datei an beiden Orten entfernen:

   ```bash
   docker compose exec <postgres-dienst> rm /tmp/installer.sql
   rm installer.sql
   ```

   In Coolify:

   ```bash
   docker exec <postgres-container> rm /tmp/installer.sql
   rm installer.sql
   ```
5. Version 0.6.0 installieren wie oben unter „Installieren“. Bis zum ersten Lauf der neuen Vorlage zeigt die Liste den Stand aus
   dem Repo und keine Ticket-Links. Der Agent bekommt von der API nur die 500 jüngsten geltenden Entscheidungen und die 500
   jüngsten erledigten Aufträge: ältere Entscheidungen und Ticket-Links, die die alten Views zeigten, kommen nicht mit.
6. Unter Verwaltung → Module → Einrichten die „Domain des Ticketsystems“ prüfen und die Vorlage herunterladen. In n8n neu
   importieren, im Knoten „Einstellungen“ die Werte des alten Workflows eintragen und **an jedem Knoten den Zugang prüfen** (Tabelle unter „Einrichten in n8n“; neu sind „Schreib-Branch lesen“, „Rückmeldung speichern“, „Meldungen lesen“ und „Ergebnis festhalten“). Ein Lauf von Hand,
   dann aktivieren und den alten Workflow entfernen. Nie beide gleichzeitig aktiv. `agent-zugang` ist nicht nötig (es ersetzte
   das Passwort). **Die Einstellungen des Workflows gehen beim Import verloren:** den Error-Workflow (Workflow → Settings,
   siehe „Fehlgeschlagene Ausführungen melden lassen“) und, falls gesetzt, das Timeout vom alten Workflow übernehmen.
7. Prüfen: Liste und Widget zeigen Stand und Ticket-Links wie vor dem Umstieg. Ideen, die schon vorher „nicht ausgereift“ waren,
   stehen weiter unter „Freigaben“.
8. **Alte Views entfernen**, sobald das Modul läuft. Die beiden Views im Schema `cockpit` stören nicht, hängen aber an der Tabelle:
   eine spätere Version, die den Typ einer Spalte ändert, scheitert, solange es sie gibt. Als Superuser:

   ```bash
   docker compose exec -T <postgres-dienst> psql -U postgres -v ON_ERROR_STOP=1 -d <datenbank> -c \
     "DROP VIEW cockpit.v_modul_wissen_idee, cockpit.v_modul_wissen_widget_offen;"
   ```

   In Coolify:

   ```bash
   docker exec -i <postgres-container> psql -U postgres -v ON_ERROR_STOP=1 -d <datenbank> -c \
     "DROP VIEW cockpit.v_modul_wissen_idee, cockpit.v_modul_wissen_widget_offen;"
   ```

   Wahlfrei danach: die übrig gebliebenen Leserechte der Rolle `cockpit` am Schema `wissen` zurücknehmen (sie braucht sie nicht
   mehr):

   ```bash
   docker compose exec -T <postgres-dienst> psql -U postgres -v ON_ERROR_STOP=1 -d <datenbank> -c \
     "REVOKE ALL ON wissen.idee, wissen._migration FROM cockpit; REVOKE ALL ON SCHEMA wissen FROM cockpit;"
   ```

   In Coolify:

   ```bash
   docker exec -i <postgres-container> psql -U postgres -v ON_ERROR_STOP=1 -d <datenbank> -c \
     "REVOKE ALL ON wissen.idee, wissen._migration FROM cockpit; REVOKE ALL ON SCHEMA wissen FROM cockpit;"
   ```

## Ticketstatus

Freiwillig, nur mit Jira Cloud. Der Agent fragt dann in jedem Lauf den Status der Tickets ab, die in den Dateien offener und
geplanter Ideen stehen (eine Anfrage, nur das Feld `status`), und legt ihn in `wissen.ticket` ab. Idee und Repo ändert er dabei nicht.

1. In Jira ein API-Token anlegen, das nur lesen darf (`read:jira-work`), am besten für ein eigenes Konto. Es sieht nur die Projekte
   seines Kontos.
2. In n8n den Zugang `Jira wissen-sync` anlegen (Basic Auth: E-Mail-Adresse des Kontos und Token). Ein vorhandener Zugang des Moduls
   „Tickets“ für dieselbe Jira-Seite geht auch.
3. Im Knoten „Einstellungen“ `jiraCloudId` eintragen; sie steht unter `https://<ihre-seite>.atlassian.net/_edge/tenant_info`.
4. Im Knoten **„Tickets in Jira lesen“** den Zugang wählen und den Knoten **einschalten** (er ist in der Vorlage abgeschaltet).

Ausschalten: `jiraCloudId` leeren (nur den Knoten abzuschalten zählt als Störung). Der zuletzt gesehene Status bleibt dann stehen.

Antwortet Jira nicht oder lehnt es den Zugang ab, bleibt der letzte Stand und der Lauf grün; der Grund steht im Log von n8n. Nach
24 Stunden kommt einmal die Meldung „Ticketstatus nicht abrufbar“. Zeigt Jira dem Zugang kein einziges der Tickets, zählt auch das als
Störung. Eine Cloud-ID mit falscher Form beendet den Lauf rot, nachdem die Ideen abgeglichen sind. Umgekehrt läuft die Abfrage zuletzt:
Endet der Lauf vorher rot (etwa „Schreiben gestört“), bleibt auch der Ticketstatus stehen, bis das behoben ist.

## Abgleich (n8n-Vorlage `wissen-sync`)

Der Agent ist ein n8n-Workflow: `vorlagen/wissen-sync.n8n.json`. Er läuft **alle 5 Minuten** und auf Anstoß über den
Webhook **„Jetzt abgleichen“**. Ein Lauf:

1. liest den Ordner `ideen/` im Repo und jede Datei darin (Forgejo-API), im Schreibweg `branch` davor, ob der Branch noch steht,
2. liest `wissen.idee` (Stand des letzten Abgleichs), die offenen Erfassungen, die geltenden Entscheidungen und die
   erledigten Aufträge (`GET /intern/vorgaenge/auftraege?von=wissen`, Agenten-API),
3. plant im Code-Knoten „Plan“ (`planen` aus `vorlagen/abgleich.js`), was zu tun ist,
4. trägt zuerst Entscheidungen und Ticket-Links in `wissen.idee` ein (Knoten „Rückmeldung speichern“, siehe
   „Entscheidungen und Ticket-Links“),
5. führt je Idee aus: Commit ins Repo → Zeile in `wissen.idee`, zusammen mit ihren Meldungen → Erfassung quittieren. Scheitert der Commit
   (etwa weil jemand die Datei gerade geändert hat), endet es für diese Idee dort; der nächste Lauf plant neu. Über einen
   Branch oder ganz ohne Schreiben läuft es anders, siehe „Schreibweg“,
6. sendet zum Schluss alle Meldungen, die das Cockpit noch nicht angenommen hat (siehe „Meldungen“).

Was wohin geht:

| Im Cockpit / Repo | Der Agent tut |
| --- | --- |
| neue Erfassung | Datei `ideen/<slug des Titels>.md` mit `status: open` (im Format `standard` mit `cockpit_id`, `cockpit_erfassung`); Zeile mit Ersteller (`von.id`); Quittung; Ereignis „Neue Idee“ |
| neue Datei im Repo | Zeile; Ereignis „Neue Idee“, wenn ihr Status `open` ist (eine Datei mit `planned` oder `done` wartet auf nichts). **Erster Lauf** (`wissen.idee` ganz leer, etwa beim Anbinden eines bestehenden Repos): keine Ereignisse für Repo-Dateien, Erfassungen melden weiter |
| neue Datei am Pfad einer gelöschten Idee | eine neue Idee mit eigener Kennung (`<slug>-2` …), ohne die Entscheidungen der alten. Nur mit der `cockpit_id` der alten Idee im Frontmatter wird die alte Zeile wiederbelebt |
| Entscheidung im Cockpit | `status` und `updated` in der Datei, Eintrag im Abschnitt `## Verlauf` mit Zeitpunkt, Wert, Person und Begründung als Zitat; bei „Nicht ausgereift“ Ereignis an den Ersteller, wenn die Idee aus einer Erfassung stammt |
| Entscheidung im Cockpit zurückgenommen | Eintrag `- <Zeitpunkt> · Entscheidung zurückgenommen`, dann die wieder geltende Entscheidung (Status wie sie) oder, wenn keine mehr gilt, Status `open` (nach „Erledigt“ mit Tickets `planned`) |
| erledigter Auftrag „Ticket erzeugen“ | Schlüssel in das Frontmatter `tickets` der Datei, siehe „Ticketschlüssel“ |
| Statuswechsel oder Text im Repo | nur die Zeile in `wissen.idee`; das Cockpit selbst schreibt der Agent nie |
| Datei im Repo gelöscht | Zeile markiert (`geloescht_am`, `geloescht_von = wissen-sync`), nie gelöscht |

Status im Repo englisch, im Cockpit deutsch. Gelesen wird in beiden Formaten dasselbe, geschrieben je Format (Einstellung
`format` im Knoten „Einstellungen“; fehlt sie oder ist sie leer, gilt `standard`, bei einem anderen Wert bricht der Lauf ab):

| Cockpit | gelesen aus | `standard` schreibt | `wissensbasis` schreibt |
| --- | --- | --- | --- |
| offen | `open` | `open` | `open` |
| geplant | `planned`, `active` | `planned` | `planned` |
| nicht ausgereift | `immature`, `draft` | `immature` | `draft` |
| verworfen | `rejected`, `dropped` | `rejected` | `dropped` |
| erledigt | `done`, `superseded`, `archived` | `done` | `done` |

Im Format `wissensbasis` bekommt eine neue Datei genau `title`, `type`, `status`, `area: unsortiert`, `summary`, `tags` (der
gewählte Bereich; bei „Sonstiges“ entfällt das Feld), `created`, `updated` und `source: "cockpit:erfassung-<nr>"`, also weder
`cockpit_id` noch `cockpit_erfassung`; umbenannt ist sie damit für das Cockpit eine neue Idee. Eine schon geschriebene
Erfassung erkennt der Agent in beiden Formaten an `cockpit_erfassung` oder `source`.

In vorhandenen Dateien ändert der Agent nur die Zeilen `status`, `updated` und `tickets` und den Abschnitt `## Verlauf`. `updated` ist
der heutige Tag (UTC), aber nie früher als `created` oder das bisherige `updated`. Ist die Schreibweise nicht eindeutig
(etwa ein doppeltes Feld oder `"status":`), bleibt die Datei unangetastet; der Lauf nennt sie als Hinweis, und die
Entscheidung gilt weiter im Cockpit. Von einer Beschreibung über 10.000 Zeichen zeigt das Cockpit den
Anfang, von einem Verlauf darüber das Ende. Unbekannte Werte gelten als offen. Commits tragen den Autor `wissen-sync` und die Nachricht
`wissen(ideen): <betreff>` mit Absatz `Warum: …`.

**Woran der Agent eine übernommene Entscheidung erkennt:** am **letzten** Eintrag `- <Zeitpunkt> · Entscheidung: <wert> ·
<Person>` (oder `… · Entscheidung zurückgenommen`) im Abschnitt `## Verlauf` der Datei, ungekürzt (in `wissen.idee.verlauf`
steht er auf 10.000 Zeichen gekappt). Nennt er die geltende Entscheidung nicht, schreibt der Agent sie bzw. die Rücknahme.
Liefert die API die Höchstzahl von 500 Entscheidungen, nimmt der Agent keine Rücknahme ohne Ersatz an (eine fehlende kann
dann auch nur aus der Liste gefallen sein). Diesen Eintrag nicht von Hand ändern; Text von Menschen (Beschreibung, Begründung) kann ihn nicht
vortäuschen, weil der Agent solche Zeilen maskiert (`\`) bzw. als eingerücktes Zitat (`  > `) schreibt.

### Schreibweg

Drei Werte im Knoten „Einstellungen“ legen fest, ob, wohin und in welcher Form der Agent ins Repo schreibt:

| Einstellung | Vorgabe | Bedeutung |
| --- | --- | --- |
| `schreiben` | `direkt` | `direkt`, `branch` oder `aus`, siehe unten. Bei jedem anderen Wert bricht der Lauf ab, ohne etwas zu schreiben |
| `schreibBranch` | `chat/cockpit-ideen` | Name des Branches im Weg `branch`; nicht der Hauptzweig (`zweig`). Buchstaben ohne Umlaute, Ziffern und `._/-`, höchstens 100 Zeichen; bei einem ungültigen Namen bricht der Lauf ab, ohne etwas zu schreiben |
| `format` | `standard` | Statuswörter und Felder neuer Dateien: `standard` oder `wissensbasis` (oben) |

| Weg | Was geschieht | Wann er passt |
| --- | --- | --- |
| `direkt` | je Idee ein Commit auf `zweig` | der Hauptzweig ist nicht geschützt, und niemand prüft Änderungen vorher |
| `branch` | alle Änderungen eines Laufs in einem Commit auf dem neuen Branch `schreibBranch` | der Hauptzweig ist geschützt, und ein eigener Workflow im Repo prüft den Branch, übernimmt ihn und **löscht ihn danach** |
| `aus` | kein Commit, neue Erfassungen bleiben unquittiert unter „Erfasst, wird übernommen“ | zum Anbinden und Ausprobieren, oder um das Schreiben sofort anzuhalten |

In jedem Weg kommen Entscheidungen und Ticket-Links in die Liste, Änderungen aus dem Repo in die Zeilen, und Konflikte werden
gemeldet. Eine Erfassung, deren Datei schon auf dem Hauptzweig liegt, wird immer quittiert.

**Im Weg `branch`:**

- Den Prüfworkflow bringt das Modul nicht mit. Ohne einen, der den Branch übernimmt und löscht, bleibt es beim ersten Commit.
- Zeile, Quittung und die Meldungen „Neue Idee“ und „Idee zur Überarbeitung zurück“ folgen erst, wenn der Agent die Datei auf dem
  Hauptzweig sieht, also ein bis zwei Läufe später als im direkten Weg. Eine Entscheidung gilt im Cockpit trotzdem sofort.
- Es gibt höchstens einen Branch. Solange er steht, schreibt der Agent nichts ins Repo; was inzwischen dazukommt, folgt danach.
  Wurde eine Entscheidung auf dem Branch zurückgenommen oder ersetzt, trägt der Agent den letzten Stand nach.
- **Der Branch wurde abgelehnt** (er steht noch, der Prüfworkflow ist rot): den Grund im Prüfworkflow lesen und beheben, dann
  **den Branch löschen**. Der nächste Lauf schreibt alles neu, das noch aussteht. Verloren geht nichts; bis dahin warten
  auch die übrigen Änderungen. Liegt es an einem Text aus dem Cockpit, zuerst
  [diesen zurückziehen](#ein-text-aus-dem-cockpit-wird-abgelehnt), sonst schreibt der Agent ihn wieder. Liegt es an derselben
  Datei, die jemand auf dem Hauptzweig geändert hat, gilt nach dem Löschen die normale Regel unter „Konflikte“.
- **Steht der Branch länger als 30 Minuten** (gemessen an seinem letzten Commit), meldet der Agent „Ideen konnten nicht gespeichert
  werden“ an alle, die das Modul sehen, einmal je Stand des Branches. Meist ist er abgelehnt, oder der Prüfworkflow läuft nicht.
- **Ändert jemand eine Datei von Hand, während ihre Entscheidung auf dem Branch wartet,** meldet der Agent den Konflikt sofort, auch
  wenn der Prüfworkflow beides danach sauber zusammenführt. In dem Fall ist nichts zu tun: der nächste Lauf übernimmt die
  Datei und leert `konflikt`.
- **Vor einem Wechsel zu `direkt`** warten, bis der Branch weg ist und ein Lauf danach durch ist. Sonst schreibt der Agent dieselbe
  Änderung ein zweites Mal, und der Branch lässt sich nicht mehr übernehmen. `aus` geht jederzeit; ein stehender Branch wird davon
  nicht angehalten.

**Fehler beim Schreiben:** Antwortet Forgejo mit 409 oder 422 (Datei inzwischen geändert, Datei oder Branch gibt es schon), endet
der Lauf grün, und der nächste plant neu. Bei jeder anderen Antwort als 201 läuft der übrige Abgleich durch, danach endet der Lauf
in „Schreiben gestört“ mit dem Status:

| Status | Meist |
| --- | --- |
| 401 | Token in `Forgejo wissen-sync` ungültig oder abgelaufen |
| 403 | kein Schreibrecht, Hauptzweig geschützt, oder ein Hook auf dem Server lehnt den Inhalt ab (etwa etwas, das wie ein Geheimnis aussieht): [Text zurückziehen](#ein-text-aus-dem-cockpit-wird-abgelehnt) |
| 404 | `repo` oder `zweig` falsch, oder das Token sieht das Repo nicht |
| 500, keine Antwort | Forgejo gestört |

Im direkten Weg schickt der Agent die Commits mit zwei Sekunden Abstand. Braucht Forgejo für einen länger, können sich selten zwei
überschneiden: der Lauf endet rot (403 oder 500), der nächste holt das Fehlende nach.

Scheitert im selben Lauf auch „Idee speichern“, endet er schon in „Speichern gestört“, und der Status des Schreibens fehlt in der
Meldung. Er steht dann nur in der Ausgabe von „Forgejo schreiben“.

Den genauen Grund zeigt die Ausgabe des Knotens „Forgejo schreiben“ in der Ausführung. Lässt sich im Weg `branch` nicht klären, ob
der Branch noch steht (Antwort weder 200 noch 404), endet der Lauf mit „Branch lesen (HTTP …)“, bevor er etwas schreibt.

### Ein Text aus dem Cockpit wird abgelehnt

Titel und Beschreibung einer Erfassung und die Begründung einer Entscheidung schreibt der Agent, wie sie im Cockpit stehen. Lehnt
der Prüfworkflow oder ein Hook auf dem Server so einen Text ab (Formatprüfung, Geheimnisprüfung), hilft Löschen des Branches allein
nicht: der nächste Lauf schreibt denselben Text wieder. In dieser Reihenfolge:

1. **Den Text im Cockpit zurückziehen.** Eine Entscheidung nimmt jemand mit dem Recht „Über Ideen entscheiden“ auf der Detailseite
   der Idee zurück (**Zurücknehmen**). Eine Erfassung lässt sich nicht ändern; der Betriebs-Admin verwirft sie auf der Modulseite
   (**Verwerfen** im Kasten „Offene Erfassungen anderer“, bei einer eigenen unter „Erfasst, wird übernommen“).
2. **Den Branch löschen**, falls einer steht. Bei 403 gibt es keinen.
3. **Neu entscheiden oder neu erfassen**, ohne die beanstandete Stelle.

Im Weg `branch` wartet bis dahin auch alles andere, weil ein Lauf alle Änderungen zusammen schreibt; im Weg `direkt` nur die
betroffene Idee. War der Text ein echtes Geheimnis, ersetzen Sie es: im Cockpit bleibt er gespeichert, auch zurückgenommen oder
verworfen.

**Bei 403 kommt im Cockpit keine Meldung**, der Lauf endet nur in n8n rot. Richten Sie deshalb dort einen Error-Workflow ein (unten,
„Fehlgeschlagene Ausführungen melden lassen“).

### Entscheidungen und Ticket-Links

- Die geltende Entscheidung steht in `entscheidung` und `entschieden_am`, unabhängig davon, ob der Commit ins Repo gelingt, auch
  bei einem Konflikt und bei unveränderter Datei.
- **Zurückgenommene** nennt die API nicht, sie fehlen in der Liste. Bei weniger als 500 Einträgen setzt der Agent jede fehlende
  zurück; bei genau 500 nur eine, deren `entschieden_am` mehr als eine Minute jünger ist als der letzte Eintrag. Ab 500 geltenden
  Entscheidungen bleibt die Rücknahme einer älteren unbemerkt: dann die Spalten `entscheidung` und `entschieden_am` der Zeile
  leeren **und** in der Datei im Repo `status` ändern (etwa auf `open`), sonst gilt weiter der dort stehende Stand.
- Auch eine bei genau 500 Einträgen erkannte Rücknahme leert nur die Spalten: ins Repo schreibt der Agent sie dann nicht. Den
  `status` in der Datei von Hand ändern.
- Nur eine lesbare Liste (Antwort 200) ändert etwas; sonst endet der Lauf, ohne etwas zu ändern.
- `ticket_url` ist der Link des erledigten Auftrags. Ein erledigter Auftrag lässt sich im Cockpit weder zurückziehen noch löschen,
  der Agent leert einen Link deshalb nie. Ist die Auftragsliste nicht lesbar oder der Auftrag nicht mehr unter den jüngsten 500,
  bleibt der Link stehen.
- Das Übertragen setzt „Zuletzt geändert“ nicht neu, sonst stünde eine entschiedene Idee wieder unter „Freigaben“. Eine Rücknahme,
  die der Agent ins Repo schreibt, setzt es neu. Wird eine Entscheidung zwischen zwei Läufen getroffen und zurückgenommen, erfährt
  der Agent nichts davon.
- Ebenso bleibt „Zuletzt geändert“, wenn der Agent nur nachzieht: nach einem Commit, dessen Antwort oder Speichern verloren
  ging, und beim Setzen oder Auflösen der Konfliktmarke. Hat ein Mensch dabei Titel, Beschreibung, Bereich, Status, Pfad oder
  den übrigen Verlauf geändert, wird es neu gesetzt, und eine „nicht ausgereifte“ Idee steht wieder unter „Freigaben“. Eine
  Ausnahme: beim Auflösen darf der `status` der Datei auf den entschiedenen Wert gesetzt werden, ohne dass das zählt.

### Ticketschlüssel

**Aus der Datei ins Cockpit:** Was unter `tickets` im Frontmatter steht, zeigt die Detailseite unter „Tickets im Repo“
(`wissen.idee.tickets`), durch Komma getrennt; gelesen werden eine Liste, eine Blockliste und ein einzelner Wert. Nur was wie ein
Jira-Schlüssel aussieht, erscheint; bei mehr als 500 Zeichen endet die Anzeige mit `…`. Es ist Text, kein Link: der Link des im
Cockpit erzeugten Tickets steht unter „Ticket“. Ändert jemand nur `tickets`, bleibt „Zuletzt geändert“, und die Idee wird nicht
wieder zur Aufgabe. Nach dem Update füllt der erste Lauf der neuen Vorlage die Spalte für alle Ideen, ohne Meldung.

**Aus dem Cockpit in die Datei:** Der Agent ergänzt `tickets: [<schluessel>]` und ändert sonst nichts (auch nicht `status`, `updated` oder den Verlauf).

- Vorhandene Einträge bleiben. Eine Liste in eckigen Klammern und eine Blockliste werden verlängert; ein einzelner Wert oder
  eine Aufzählung mit Kommas wird zur Liste. Steht der Schlüssel schon dort, passiert nichts.
- Jede andere Zeile der Datei bleibt Byte für Byte stehen, auch die Zeilenenden.
- Das Eintragen lässt „Zuletzt geändert“ der Idee im Cockpit stehen.
- Im Zweifel schreibt er nichts: etwa bei einer Liste in eckigen Klammern über mehrere Zeilen, verschachtelten Einträgen,
  `tickets :` oder `"tickets":`, Leerzeichen hinter einer `---`-Zeile oder einem Frontmatter ohne schließende Zeile. Der
  Schlüssel fehlt dann im Repo, bis jemand die Datei vereinfacht; der Link im Cockpit ist davon unberührt. „Plan“ gibt je
  Lauf einen Hinweis mit Pfad und Grund aus (`console.log`, sichtbar bei manueller Ausführung bzw. im Log von n8n).
- Geschrieben wird nur, was wie ein Jira-Schlüssel aussieht (`ABC-123`).
- Geschrieben wird nur in eine Datei, die seit dem letzten Abgleich unverändert ist. Wurde sie geändert, übernimmt ein Lauf
  die Änderung und der nächste trägt ein. Bei einem Konflikt (E9, unten) wird nichts geschrieben, auch kein Schlüssel.
- Wer den Schlüssel im Repo entfernt, bekommt ihn mit dem nächsten Abgleich zurück: der Auftrag steht weiter im Cockpit.
- Die API liefert die jüngsten 500 erledigten Aufträge.

### Meldungen

Jede Meldung steht in `wissen.meldung`, bevor sie gesendet wird: die zu einer Idee entsteht in derselben Anweisung wie ihre Zeile,
und derselbe `schluessel` (etwa `idee-neu:<id>`) entsteht nie zweimal. Gesendet wird nach dem Speichern, höchstens 100 je Lauf.

- **Nimmt das Cockpit sie nicht an,** versucht es jeder weitere Lauf erneut, auch wenn sich sonst nichts geändert hat. Nach dem
  10. Versuch bleibt sie liegen (bei einem Lauf alle 5 Minuten nach knapp einer Stunde); „Ereignisse aufteilen“ nennt sie in
  jedem Lauf als Hinweis (`console.log`).
- **401 und 403 zählen nicht als Versuch:** da stimmt das Token nicht. Der übrige Abgleich läuft durch, danach endet der Lauf in
  „Melden gestört“ mit dem Status. Den Zugang `Cockpit wissen-sync` prüfen; mit einem gültigen Token gehen die Meldungen im
  nächsten Lauf hinaus. Endet der Lauf schon in einer anderen Störung, steht die Antwort nur in der Ausgabe von „Ereignis senden“.
- **Selten kommt eine doppelt an:** geht die Antwort des Cockpits verloren, oder laufen zwei Ausführungen gleichzeitig, sendet der
  Agent sie noch einmal. Das Cockpit erkennt Wiederholungen nicht.
- Gesendete Zeilen bleiben stehen; löschen lässt die Tabelle nicht zu.

Was noch offen ist, und eine liegengebliebene noch einmal senden (als Superuser; der nächste Lauf nimmt sie wieder auf):

```sql
SELECT id, schluessel, angelegt_am, versuche FROM wissen.meldung WHERE gesendet_am IS NULL;
UPDATE wissen.meldung SET versuche = 0 WHERE id = <id>;
```

### Störungen

**Vorlage neuer als das Schema** (importiert, bevor das Modul aktualisiert ist): Der Lauf endet am Knoten „Ideen lesen“ mit
`column … does not exist`, ohne etwas zu schreiben. Umgekehrt läuft eine ältere Vorlage gegen ein neueres Schema fehlerfrei weiter,
nur ohne das Neue: die von 0.2.1 trägt weder Entscheidungen noch Links ein, die von 0.4.0 keine „Tickets im Repo“, und
sie sendet jede Meldung nur einmal.

**Aufträge nicht lesbar** (Cockpit antwortet nicht oder lehnt ab): Der übrige Abgleich läuft durch, danach endet der Lauf in
n8n als Fehler („wissen-sync gestört: Aufträge lesen (HTTP …)“). Der nächste Lauf holt das Eintragen nach. **Datenbank beim
Speichern weg oder ohne Recht:** Der Lauf endet als Fehler, für die betroffenen Ideen ohne Quittung und Meldung. Die Daten
bleiben heil: Der nächste Lauf holt Zeile, Quittung und Meldung nach. Die Meldungen der übrigen Ideen gehen trotzdem hinaus,
spätestens im nächsten Lauf. **Schreiben ins Repo abgelehnt:** siehe
„Schreibweg“.

**Fehlgeschlagene Ausführungen melden lassen:** Die Störungen oben stehen nur in n8n. Richten Sie dort einen Error-Workflow
ein (Workflow → Settings → Error workflow), der fehlgeschlagene Ausführungen meldet.

### Einrichten in n8n

1. **Zugänge anlegen** (n8n → Credentials), genau mit diesen Namen; die Vorlage nennt nur die Namen:

   | Name | Typ | Inhalt |
   | --- | --- | --- |
   | `Forgejo wissen-sync` | Header Auth | Name `Authorization`, Wert `token <Forgejo-Token>`. Token nur für das Ideen-Repo, Recht „repository: read and write“ (für `schreiben: aus` genügt „read“) |
   | `Cockpit wissen-sync` | Header Auth | Name `Authorization`, Wert `Bearer <cpk_…>`: das Token aus „Token erzeugen“ (oben, „Einrichten im Cockpit“) |
   | `Cockpit DB wissen-sync` | Postgres | die Rolle `wissen_agent` mit dem Passwort aus `agent-zugang` (oben), Datenbank des Cockpits |
   | `Webhook wissen-sync` | Header Auth | ein selbst gewählter Kopf, etwa Name `X-Wissen-Sync`, Wert ein langes Zufallswort; schützt „Jetzt abgleichen“ |

2. **Importieren:** n8n → Workflows → Import from File → die heruntergeladene `wissen-sync.n8n.json` (im Repo:
   `vorlagen/wissen-sync.n8n.json`).
   **Danach jeden Knoten mit Zugang öffnen und prüfen, dass einer ausgewählt ist.** n8n ordnet die Zugänge beim Import nicht immer über den Namen
   zu, und gerade bei den HTTP-Knoten fehlt dann oft das Warnzeichen (beobachtet: Postgres und Webhook
   zugeordnet, die HTTP-Knoten leer). Ohne Zugang endet der Lauf ohne klare Meldung.

   | Knoten | Zugang |
   | --- | --- |
   | „Schreib-Branch lesen“, „Forgejo Ordner lesen“, „Datei lesen“, „Forgejo schreiben“ | `Forgejo wissen-sync` |
   | „Erfassungen lesen“, „Entscheidungen lesen“, „Aufträge lesen“, „Quittieren“, „Ereignis senden“ | `Cockpit wissen-sync` |
   | „Ideen lesen“, „Rückmeldung speichern“, „Idee speichern“, „Meldungen lesen“, „Ergebnis festhalten“, „Tickets lesen“, „Ticketstatus speichern“ | `Cockpit DB wissen-sync` |
   | „Jetzt abgleichen“ | `Webhook wissen-sync` |
   | „Tickets in Jira lesen“ (ab Werk aus) | `Jira wissen-sync`, nur für den [Ticketstatus](#ticketstatus) |

   Wird die Vorlage ein zweites Mal in dieselbe
   n8n-Instanz importiert (zweites Repo), im Knoten „Jetzt abgleichen“ Pfad (`wissen-sync-jetzt`) und Webhook-ID ändern —
   beide müssen je Instanz eindeutig sein.
3. **Knoten „Einstellungen“** ausfüllen: `forgejoUrl` (ohne `/` am Ende), `repo` als `owner/name`, `zweig`, `cockpitUrl`
   (Domain der Instanz oder `http://cockpit:3000` im selben Docker-Netz), `autorEmail` für die Commits. `schreiben`, `schreibBranch` und `format` erklärt „Schreibweg“;
   die Vorgaben schreiben direkt auf `zweig`.
4. **Erster Lauf von Hand**, noch nicht aktivieren: unten „Execute workflow“ und als Auslöser „Alle 5 Minuten“ wählen.
   Nicht das Play-Symbol an einem einzelnen Knoten: das führt nur diesen Knoten aus, und ohne Aufruf wartet „Jetzt
   abgleichen“ nur auf den Webhook. Prüfen: jede Datei aus `ideen/` steht in
   `wissen.idee` (`SELECT id, pfad, status FROM wissen.idee`) und in der Liste im Cockpit; offene Erfassungen sind Dateien
   geworden und aus dem Kasten „Erfasst, wird übernommen“ verschwunden. Ein zweiter Lauf von Hand tut nichts mehr (keine
   Commits, keine Meldungen) — das ist der Normalfall. Im Weg `branch` werden aus Erfassungen erst Dateien, wenn der Branch
   übernommen ist; der Lauf danach quittiert sie.
5. **Aktivieren.** Anstoßen von außen:
   `curl -X POST -H "X-Wissen-Sync: <Wert>" https://<n8n>/webhook/wissen-sync-jetzt`.

Voraussetzungen: Forgejo mit der API `POST /repos/{owner}/{repo}/contents` (mehrere Dateien in einem Commit; seit Forgejo
1.20). Der Code-Knoten braucht keine erlaubten Module (`crypto`, `Buffer` werden nicht genutzt).

### Konflikte (E9)

Der Agent merkt sich je Datei den Blob-SHA des letzten Abgleichs (`wissen.idee.blob_sha`). **Hat ein Mensch die Datei
seitdem geändert und wartet im Cockpit eine Entscheidung, die noch nicht im Verlauf steht,** schreibt er weder Repo noch
Zeile, meldet einmal „Konflikt im Abgleich der Ideen“ (Glocke, Titel der Idee) und merkt sich den gemeldeten Stand in
`wissen.idee.konflikt`. Jeder weitere Lauf prüft erneut, meldet denselben Konflikt aber nicht noch einmal.
Auch später nicht: löst sich ein Konflikt auf und kehrt mit genau derselben Datei und derselben Entscheidung zurück, steht er in
`konflikt`, in der Glocke aber nicht noch einmal.

**Nur `tickets` geändert** (auch zusammen mit `updated`) ist kein Konflikt: ein Lauf übernimmt die Tickets, der nächste schreibt die
Entscheidung. Das gilt auch, wenn zugleich ein Feld geändert wurde, das das Cockpit nicht zeigt (etwa `tags`). Neben einem schon
gemeldeten Konflikt ändern sie nichts und melden nichts. Der löst sich aber auch nicht von selbst, wenn nur noch neu eingetragene
Tickets übrig sind: dann den `status` in der Datei angleichen (unten, „Auflösen“).

**Provozieren (Probelauf):** eine Idee im Cockpit verwerfen (mit Begründung), **bevor** der nächste Lauf kommt die Datei im Repo
ändern (etwa die Beschreibung), dann „Jetzt abgleichen“. Erwartet: kein Commit, Meldung in der Glocke, `konflikt` gesetzt,
Repo und Entscheidung unverändert.

**Auflösen** — eins davon:

- **Im Repo angleichen:** in der Datei `status` auf den entschiedenen Wert setzen (Wörter siehe die Tabelle oben). Der nächste Lauf übernimmt die Änderung, der übernächste hängt den Verlaufseintrag mit Begründung an.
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
  eine normale Idee und kann im Repo gelöscht werden. Im Weg `branch` reicht dieses Zeitfenster vom Commit bis zum Lauf nach
  der Übernahme.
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

**Nur für eine Demo-Instanz:** Die Zeilen lassen sich nie löschen, nur markieren.

```bash
docker compose exec -T <postgres-dienst> psql -U postgres -v ON_ERROR_STOP=1 -d <datenbank> < demo/ideen.sql
```

Sechs erfundene Ideen, je Stand mindestens eine. Entscheidungen bringt die Demo nicht mit (sie brauchen ein Konto); die
Stände kommen aus dem Repo-Status.

## Entwicklung

```bash
docker run -d --rm --name wissen-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:16-alpine
npm ci
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/wissen_modul_test npm test
npm run typecheck && npm run lint && npm run secretscan
npm run vorlage   # nach Änderungen an vorlagen/abgleich.js, vorlagen/knoten/ oder vorlagen/sql/
docker stop wissen-test-pg
```

Die Logik des Abgleichs liegt als reines JavaScript in `vorlagen/abgleich.js` (Tests in `test/abgleich.test.ts`), die
SQL der Postgres-Knoten in `vorlagen/sql/` (gegen die Testdatenbank mit dem Zugang von `wissen_agent` geprüft,
`test/speichern.test.ts`). `npm run vorlage` baut daraus `vorlagen/wissen-sync.n8n.json`; `test/vorlage.test.ts` schlägt
fehl, wenn die eingecheckte Vorlage nicht dazu passt.

Die Datenbank-Tests brauchen ein **eigenes** PostgreSQL 16 mit einem Superuser: sie legen die Rollen `wissen_modul` und
`wissen_agent` an und entfernen sie wieder, und Rollen gelten für den ganzen Server. Nicht den Dev-Stack verwenden, wenn dort
das Modul eingerichtet ist. Installiert wird mit dem Installer des Kerns. Ohne `TEST_DATABASE_URL` werden die
Datenbank-Tests übersprungen; das zählt nicht als grün.
