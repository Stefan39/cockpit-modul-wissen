# Modul „Wissen“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.1.0** oder neuer (`kern: ">=2.1.0"` im Manifest). Das Cockpit spielt weder Fachmigrationen noch
Views ein und schreibt nie in `wissen.*`: das tut der Einrichter, die Daten schreibt der Agent.

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `wissen` (Tabelle `idee`, Buchführung `_migration`) | `sql/wissen/0001_idee.sql` | der Agent `wissen-sync` |
| Modul-View | `sql/cockpit/v_modul_wissen_idee.sql` | niemand (liest `wissen.idee` und `cockpit.entscheidung`) |
| Widget-View | `sql/cockpit/v_modul_wissen_widget_offen.sql` | niemand |
| Manifest | `cockpit-modul.yaml` | – |
| n8n-Vorlage | `vorlagen/wissen-sync.n8n.json` | folgt mit dem Abgleich (Etappe 3a, Task 7); das Manifest nennt den Pfad schon |
| Demo-Daten | `demo/ideen.sql` | nur für eine Demo-Instanz |

Was ein Mensch tut, bleibt im Cockpit: Erfassungen in `cockpit.erfassung`, Entscheidungen samt Begründung in
`cockpit.entscheidung` und `cockpit.entscheidung_begruendung`. Der Agent holt beides über die Agenten-API ab.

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

Am besten mit `fach-migrieren.sh` aus agent-blueprints (Ordner `sql/wissen`): Nummernfolge, gebuchte Dateien überspringen,
Herkunft setzen. Von Hand je Datei, die Herkunft über `PGOPTIONS`:

```bash
docker compose exec -T -e PGOPTIONS="-c fach.herkunft=cockpit-modul-wissen@<commit>:wissen/0001_idee.sql" <pg> \
  psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/wissen/0001_idee.sql
```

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
über die Agenten-API: ein Token mit `vorgang_lesen` (Erfassungen und Entscheidungen lesen) und `modul_schreiben` (Erfassungen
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

`modul-einspielen` prüft Schema und Kernversion, dass `wissen` mindestens bis 0001 eingespielt ist, und die Modul-View gegen
den Vertrag. Die Widget-View prüft der Kern erst beim Lesen; ist sie kaputt, zeigt das Widget den Fehlerzustand und der Grund
steht im Log.

Danach: Rechte an Mitarbeiter vergeben (Handbuch Admin), auf der Betreiber-Instanz die Betreuer-Freigabe setzen.

## Kennungen und Pfade

- `id` (Frontmatter `cockpit_id`): `^[a-z0-9][a-z0-9-]{0,39}$`, nicht `erfassen`. Höchstens 40 Zeichen, damit sie als
  Kennung in `daten` eines Ereignisses passt (`{"idee": "<id>"}`). Sie ist die Vorgangs-ID der Entscheidungen; eine geänderte
  `id` ist für das Cockpit eine andere Idee.
- `pfad`: `ideen/<datei>.md`, eindeutig.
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
```

Die Tests legen die Testdatenbank selbst an, migrieren sie mit den Migrationen des Kerns, legen die Rolle `cockpit` an,
falls sie fehlt, und spielen das Manifest über `modul-einspielen` ein. Ohne `TEST_DATABASE_URL` werden die
Datenbank-Tests übersprungen; das zählt nicht als grün.
