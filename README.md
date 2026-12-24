# Cockpit-Modul „Wissen“

Offenes Modul für das [Cockpit](https://github.com/Stefan39/cockpit): Ideen erfassen, über sie entscheiden und sie mit einem
Git-Repo abgleichen. Eine Idee ist eine Datei `ideen/<slug>.md`; ein Agent gleicht das Repo mit dem Fachschema `wissen` ab, das
Cockpit zeigt die Ideen als Liste mit Detailseite, nimmt neue entgegen (Eingriff „Erfassen“) und hält Entscheidungen mit
Begründung fest (Eingriff „Entscheiden“). An einer geplanten Idee erzeugt der Knopf „Ticket erzeugen“ ein Ticket beim
Modul „Tickets“ (Eingriff „Beauftragen“); der Link steht danach an der Idee, der Schlüssel im Repo. Die Liste lässt sich nach
Stand und Bereich filtern.

## Voraussetzungen

- Cockpit **2.6.0** oder neuer
- für „Ticket erzeugen“: das Modul „Tickets“ (`cockpit-modul-tickets`), sonst fehlt nur der Knopf
- n8n für den Agenten `wissen-sync` (Vorlage `vorlagen/wissen-sync.n8n.json`)
- Forgejo oder Gitea **1.20** oder neuer (API `POST /repos/{owner}/{repo}/contents`) für das Ideen-Repo; GitHub wird nicht
  unterstützt

Einrichten: siehe [`docs/handbuch/betreuer/wissen.md`](docs/handbuch/betreuer/wissen.md).

## Inhalt

| Pfad | Was |
| --- | --- |
| `cockpit-modul.yaml` | Modul-Manifest: Menü, Widget, Rechte, Agent, Ereignisse, die Seite (`ansicht`) |
| `sql/wissen/` | Fachmigrationen des Schemas `wissen` |
| `sql/cockpit/` | Modul-View und Widget-View |
| `vorlagen/wissen-sync.n8n.json` | n8n-Workflow für den Abgleich Repo ↔ Cockpit (erzeugt mit `npm run vorlage`) |
| `vorlagen/abgleich.js` | die Logik des Abgleichs als reines JavaScript |
| `demo/ideen.sql` | erfundene Ideen für eine Demo-Instanz |
| `docs/handbuch/benutzer/wissen.md` | Ideen erfassen und entscheiden |
| `docs/handbuch/admin/wissen.md` | Rechte, Meldungen, Widget |
| `docs/handbuch/betreuer/wissen.md` | Einrichten, Agentenrolle, Abgleich in n8n, Konflikte, Entwicklung |
| `test/` | Manifest, Views und Einspielen, Abgleich-Logik, SQL und Vorlage |

## Entwicklung

```bash
npm ci
TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/wissen_modul_test npm test   # Name muss auf _test enden
npm run typecheck
npm run lint
npm run secretscan
npm run vorlage      # n8n-Vorlage neu bauen
```

Die Datenbank-Tests brauchen PostgreSQL 16 (etwa den Dev-Stack des Kerns, `docker/compose.dev.yaml`); ohne
`TEST_DATABASE_URL` werden sie übersprungen.

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).
