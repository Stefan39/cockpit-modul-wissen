# Cockpit-Modul „Wissen“

Offenes Modul für das [Cockpit](https://github.com/Stefan39/cockpit): Ideen erfassen, über sie entscheiden und sie mit einem
Git-Repo abgleichen. Eine Idee ist eine Datei `ideen/<slug>.md`; ein Agent gleicht das Repo mit dem Fachschema `wissen` ab, das
Cockpit zeigt die Ideen als Liste mit Detailseite, nimmt neue entgegen (Eingriff „Erfassen“) und hält Entscheidungen mit
Begründung fest (Eingriff „Entscheiden“). An einer geplanten Idee erzeugt der Knopf „Ticket erzeugen“ ein Ticket beim
Modul „Tickets“ (Eingriff „Beauftragen“); der Link steht danach an der Idee, der Schlüssel im Repo. Die Liste lässt sich nach
Stand und Bereich filtern.

## Voraussetzungen

- Cockpit **2.10.0** oder neuer mit eingerichtetem Installer
- für „Ticket erzeugen“: das Modul „Tickets“ (`cockpit-modul-tickets`), sonst fehlt nur der Knopf
- n8n für den Agenten `wissen-sync` (Vorlage `vorlagen/wissen-sync.n8n.json`)
- Forgejo oder Gitea **1.20** oder neuer (API `POST /repos/{owner}/{repo}/contents`) für das Ideen-Repo; GitHub wird nicht
  unterstützt

Installieren: im Cockpit unter Verwaltung → Module mit der Adresse `https://github.com/Stefan39/cockpit-modul-wissen` und der
Version `0.6.0`. Danach unter Verwaltung → Module → Einrichten die Domain des Ticketsystems prüfen (vorbelegt: `atlassian.net`), die
n8n-Vorlage herunterladen und das Token des Agenten erzeugen. Von 0.4.0, 0.3.0 oder 0.2.1 kommend: siehe
[`docs/handbuch/betreuer/wissen.md`](docs/handbuch/betreuer/wissen.md).

## Inhalt

| Pfad | Was |
| --- | --- |
| `cockpit-modul.yaml` | Modul-Manifest: Menü, Widget, Einstellung „Domain des Ticketsystems“, Rechte, Agent, Ereignisse, die Seite (`ansicht`) |
| `sql/wissen/` | Fachmigrationen des Schemas `wissen` |
| `sql/views/` | Modul-View und Widget-View |
| `sql/rechte.sql` | Rechte der Rolle `wissen_agent` |
| `vorlagen/wissen-sync.n8n.json` | n8n-Workflow für den Abgleich Repo ↔ Cockpit (erzeugt mit `npm run vorlage`) |
| `vorlagen/abgleich.js` | die Logik des Abgleichs als reines JavaScript |
| `demo/ideen.sql` | erfundene Ideen für eine Demo-Instanz |
| `docs/handbuch/benutzer/wissen.md` | Ideen erfassen und entscheiden |
| `docs/handbuch/admin/wissen.md` | Rechte, Ticketsystem, Meldungen, Widget |
| `docs/handbuch/betreuer/wissen.md` | Installieren, Einrichten, Update von 0.4.0, 0.3.0 und 0.2.1, Abgleich in n8n, Konflikte, Entwicklung |
| `test/` | Manifest, Views, Installation, Umstieg und Update, Einstellung, Token, Abgleich-Logik, SQL und Vorlage |

## Entwicklung

```bash
docker run -d --rm --name wissen-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:16-alpine
npm ci
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/wissen_modul_test npm test   # Name muss auf _test enden
npm run typecheck
npm run lint
npm run secretscan
npm run vorlage      # n8n-Vorlage neu bauen
docker stop wissen-test-pg
```

Die Datenbank-Tests brauchen ein **eigenes** PostgreSQL 16 mit einem Superuser: sie legen die Rollen `wissen_modul` und
`wissen_agent` an und entfernen sie wieder, und Rollen gelten für den ganzen Server. Ohne `TEST_DATABASE_URL` werden sie
übersprungen, und das zählt nicht als grün.

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).
