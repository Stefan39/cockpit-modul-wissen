// @ts-check
/**
 * Baut die n8n-Vorlage `vorlagen/wissen-sync.n8n.json` (`npm run vorlage`, E10): Knoten und Verbindungen stehen hier, die
 * Logik kommt aus `vorlagen/abgleich.js` und `vorlagen/knoten/*.js` (eingebettet ohne `import`/`export`), die SQL aus
 * `vorlagen/sql/`. Ein Test prüft, dass die eingecheckte Datei genau dem entspricht, was dieses Skript erzeugt.
 *
 * In die Vorlage gehören nur Platzhalter: Adressen im Knoten „Einstellungen“, Zugänge als Credential-Namen. Keine Geheimnisse.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VORLAGE_DATEI = path.join(WURZEL, 'vorlagen', 'wissen-sync.n8n.json');

/** @param {string} datei relativ zur Wurzel */
function lesen(datei) {
  return readFileSync(path.join(WURZEL, datei), 'utf8');
}

/**
 * Macht aus einem ES-Modul Code für einen n8n-Code-Knoten: ohne `// @ts-check`, ohne `import`-Zeilen, ohne `export`.
 * @param {string} quelle
 */
export function codeEinbetten(quelle) {
  return quelle
    .split('\n')
    .filter((zeile) => zeile !== '// @ts-check' && !zeile.startsWith('import '))
    .map((zeile) => zeile.replace(/^export /, ''))
    .join('\n')
    .trim();
}

/**
 * @param {string} knoten Datei in `vorlagen/knoten/`
 * @param {boolean} mitAbgleich `abgleich.js` voranstellen
 */
function codeKnoten(knoten, mitAbgleich) {
  const teile = [`// Erzeugt von scripts/vorlage-bauen.mjs (npm run vorlage) aus vorlagen/${mitAbgleich ? 'abgleich.js und vorlagen/' : ''}knoten/${knoten}. Nicht hier ändern.`];
  if (mitAbgleich) teile.push(codeEinbetten(lesen('vorlagen/abgleich.js')));
  teile.push(codeEinbetten(lesen(`vorlagen/knoten/${knoten}`)), 'return knoten();');
  return `${teile.join('\n\n')}\n`;
}

const E = "$('Einstellungen').first().json";
const PLAN = "$('Plan').item.json";
const VOLL = { response: { response: { fullResponse: true, neverError: true } } };
const FORGEJO = { httpHeaderAuth: { name: 'Forgejo wissen-sync' } };
const COCKPIT = { httpHeaderAuth: { name: 'Cockpit wissen-sync' } };
const JIRA = { httpBasicAuth: { name: 'Jira wissen-sync' } };
const DATENBANK = { postgres: { name: 'Cockpit DB wissen-sync' } };

/**
 * @param {string} url
 * @param {Record<string, unknown>} [weiter]
 */
function http(url, weiter = {}) {
  return { url, authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', ...weiter, options: weiter.options ?? {} };
}

/**
 * @param {string} url
 * @param {string} rumpf Ausdruck für den JSON-Rumpf
 * @param {Record<string, unknown>} [options]
 */
function httpPost(url, rumpf, options = {}) {
  return http(url, { method: 'POST', sendBody: true, specifyBody: 'json', jsonBody: `={{ ${rumpf} }}`, options });
}

/**
 * @param {string} id
 * @param {string} bedingung
 */
function wenn(id, bedingung) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id, leftValue: `={{ ${bedingung} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  };
}

/** @param {[string, string, string][]} felder */
function zuweisungen(felder) {
  return { assignments: { assignments: felder.map(([id, name, value]) => ({ id, name, value, type: 'string' })) }, options: {} };
}

const NOTIZ = `## Wissen-Abgleich (wissen-sync)

Gleicht \`ideen/*.md\` im Forgejo-Repo mit dem Cockpit-Modul „Wissen“ (ab 0.6.0) ab: alle 5 Minuten und per POST auf den Webhook „Jetzt abgleichen“. Schlüssel erzeugter Tickets landen im Frontmatter \`tickets\`.

**Vor dem Aktivieren:**
1. Knoten „Einstellungen“: Adressen von Forgejo und Cockpit, Repo \`owner/name\`, Zweig, E-Mail des Commit-Autors. \`schreiben\`: \`direkt\` auf den Zweig, \`branch\` auf \`schreibBranch\` (ein Prüfworkflow im Repo übernimmt), \`aus\` nur lesen. \`format\`: \`standard\` oder \`wissensbasis\`.
2. Zugänge (Credentials) anlegen und in den Knoten auswählen: \`Forgejo wissen-sync\`, \`Cockpit wissen-sync\`, \`Cockpit DB wissen-sync\`, \`Webhook wissen-sync\`.
3. Nur für die Prüfung des Ticketstatus: \`jiraCloudId\` eintragen, Zugang \`Jira wissen-sync\` anlegen und den Knoten „Tickets in Jira lesen“ einschalten.

Was jeder Zugang darf und wie ein Konflikt gelöst wird: \`docs/handbuch/betreuer/wissen.md\` im Modul-Repo.

Die Logik steht in den Code-Knoten „Dateien“ und „Plan“ und wird mit \`npm run vorlage\` aus dem Modul-Repo erzeugt — dort ändern, nicht hier.`;

/** Baut die Vorlage als Text (JSON, zwei Leerzeichen Einzug, Zeilenende am Schluss). */
export function vorlageBauen() {
  /** @type {{ name: string, type: string, typeVersion: number, position: [number, number], parameters: Record<string, unknown>, id?: string, credentials?: Record<string, unknown>, executeOnce?: boolean, disabled?: boolean, alwaysOutputData?: boolean, onError?: string, webhookId?: string }[]} */
  const knoten = [
    { name: 'Notiz', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-260, -460], parameters: { content: NOTIZ, width: 620, height: 420 } },
    { name: 'Alle 5 Minuten', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [-200, 0], parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 5 }] } } },
    {
      name: 'Jetzt abgleichen',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [-200, 200],
      webhookId: '6f1c2a5e-3b7d-4e8a-9c1f-2d4b6a8e0c13',
      parameters: { httpMethod: 'POST', path: 'wissen-sync-jetzt', authentication: 'headerAuth', responseMode: 'onReceived', options: {} },
      credentials: { httpHeaderAuth: { name: 'Webhook wissen-sync' } },
    },
    {
      name: 'Einstellungen',
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      position: [40, 100],
      parameters: zuweisungen([
        ['e1', 'forgejoUrl', 'https://forgejo.example'],
        ['e2', 'repo', 'beispiel/wissen-test'],
        ['e3', 'zweig', 'main'],
        ['e4', 'cockpitUrl', 'https://cockpit.example'],
        ['e5', 'autorEmail', 'wissen-sync@example.invalid'],
        ['e6', 'schreiben', 'direkt'],
        ['e7', 'schreibBranch', 'chat/cockpit-ideen'],
        ['e8', 'format', 'standard'],
        ['e9', 'jiraCloudId', ''],
      ]),
    },
    // Vor dem Ordner: wird der Branch gerade übernommen, sieht der Lauf ihn noch oder schon den neuen Stand. Nur im Weg
    // `branch` eine echte Frage, sonst die Version von Forgejo.
    {
      name: 'Schreib-Branch lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [150, -120],
      parameters: http(
        `={{ ${E}.forgejoUrl + '/api/v1/' + (${E}.schreiben === 'branch' ? 'repos/' + ${E}.repo + '/branches/' + ${E}.schreibBranch.split('/').map(encodeURIComponent).join('/') : 'version') }}`,
        { options: VOLL },
      ),
      credentials: FORGEJO,
    },
    {
      name: 'Forgejo Ordner lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [260, 100],
      parameters: http(`={{ ${E}.forgejoUrl }}/api/v1/repos/{{ ${E}.repo }}/contents/ideen?ref={{ encodeURIComponent(${E}.zweig) }}`, { options: VOLL }),
      credentials: FORGEJO,
    },
    { name: 'Dateien', type: 'n8n-nodes-base.code', typeVersion: 2, position: [480, 100], parameters: { jsCode: codeKnoten('dateien.js', true) } },
    {
      name: 'Datei lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [700, 100],
      parameters: http(
        `={{ ${E}.forgejoUrl + '/api/v1/' + ($json.pfad ? 'repos/' + ${E}.repo + '/contents/' + $json.pfad.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(${E}.zweig) : 'version') }}`,
        { options: VOLL },
      ),
      credentials: FORGEJO,
    },
    {
      name: 'Ideen lesen',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [920, 100],
      executeOnce: true,
      alwaysOutputData: true,
      parameters: { operation: 'executeQuery', query: lesen('vorlagen/sql/ideen-lesen.sql'), options: {} },
      credentials: DATENBANK,
    },
    {
      name: 'Erfassungen lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1140, 100],
      executeOnce: true,
      parameters: http(`={{ ${E}.cockpitUrl }}/intern/vorgaenge/erfassungen?modul=wissen`),
      credentials: COCKPIT,
    },
    {
      name: 'Entscheidungen lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1360, 100],
      executeOnce: true,
      parameters: http(`={{ ${E}.cockpitUrl }}/intern/vorgaenge/entscheidungen?modul=wissen`),
      credentials: COCKPIT,
    },
    {
      name: 'Aufträge lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1580, 100],
      executeOnce: true,
      onError: 'continueRegularOutput',
      parameters: http(`={{ ${E}.cockpitUrl }}/intern/vorgaenge/auftraege?von=wissen`, { options: VOLL }),
      credentials: COCKPIT,
    },
    // Weit unten: n8n arbeitet den oberen Zweig zuerst ab, der übrige Abgleich läuft also durch, bevor der Lauf endet.
    {
      name: 'Aufträge gescheitert?',
      type: 'n8n-nodes-base.if',
      typeVersion: 2.2,
      position: [1800, 820],
      parameters: wenn('auftraege-gescheitert', '$json.statusCode !== 200 || !Array.isArray($json.body && $json.body.auftraege)'),
    },
    {
      name: 'Aufträge gestört',
      type: 'n8n-nodes-base.stopAndError',
      typeVersion: 1,
      position: [2020, 820],
      parameters: {
        errorMessage: "={{ 'wissen-sync gestört: Aufträge lesen (' + ($json.statusCode ? 'HTTP ' + $json.statusCode : 'keine Antwort') + '), der übrige Abgleich ist gelaufen' }}",
      },
    },
    { name: 'Plan', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1800, 100], parameters: { jsCode: codeKnoten('plan.js', true) } },
    // Über „Mit Commit?“: n8n arbeitet den oberen Zweig zuerst ab. Entscheidungen und Ticket-Links stehen also in der
    // Datenbank, auch wenn danach ein Commit oder das Speichern einer Idee scheitert. Ohne `onError`: ein Fehler beendet den Lauf.
    {
      name: 'Rückmeldung speichern',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [2020, -160],
      parameters: {
        operation: 'executeQuery',
        query: lesen('vorlagen/sql/rueckmeldung-speichern.sql'),
        options: { queryReplacement: '={{ $json.rueckmeldung_base64 }}', queryBatching: 'independently' },
      },
      credentials: DATENBANK,
    },
    { name: 'Mit Commit?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2020, 100], parameters: wenn('mit-commit', '$json.forgejo !== null') },
    // Ohne `batching` startet n8n alle Anfragen gleichzeitig; parallele Commits auf denselben Zweig können scheitern.
    {
      name: 'Forgejo schreiben',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [2240, 0],
      onError: 'continueRegularOutput',
      parameters: httpPost(`={{ ${E}.forgejoUrl }}/api/v1/repos/{{ ${E}.repo }}/contents`, 'JSON.stringify($json.forgejo)', { ...VOLL, batching: { batch: { batchSize: 1, batchInterval: 2000 } } }),
      credentials: FORGEJO,
    },
    // Nicht geschrieben: Ende für diese Idee, der nächste Lauf plant neu. Ob der Lauf rot endet, sagt „Schreibfehler“.
    { name: 'Geschrieben?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2350, -160], parameters: wenn('geschrieben', '$json.statusCode === 201') },
    // Hängt an „Aufträge lesen“ und liegt unter „Plan“ und „Meldungen lesen“: n8n arbeitet erst alle Ideen und Meldungen ab, ein
    // abgelehnter Commit hält keine auf.
    { name: 'Schreibfehler', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1800, 640], executeOnce: true, parameters: { jsCode: codeKnoten('schreibfehler.js', false) } },
    { name: 'Schreiben gestört', type: 'n8n-nodes-base.stopAndError', typeVersion: 1, position: [2020, 640], parameters: { errorMessage: '={{ $json.meldung }}' } },
    {
      name: 'Idee speichern',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [2460, 100],
      onError: 'continueErrorOutput',
      parameters: {
        operation: 'executeQuery',
        query: lesen('vorlagen/sql/idee-speichern.sql'),
        options: { queryReplacement: `={{ ${PLAN}.upsert_base64 }}`, queryBatching: 'independently' },
      },
      credentials: DATENBANK,
    },
    // „Gespeichert?“ prüft die Spalte, die die Anweisung immer liefert. Sie fehlt, wenn der Postgres-Knoten als Ganzes scheitert (n8n
    // reicht trotz `continueErrorOutput` die Eingabe an Ausgang 0 weiter), und wenn eine einzelne Idee scheitert: ihr Item
    // `{ message, item, error }` erkennt n8n (1.80 bis mindestens 2.1) nicht als Fehler. Andere Fassungen nehmen den Fehlerausgang.
    // Beide Wege enden in „Speichern gestört“, sonst gälte der Lauf als erfolgreich. Der Knoten liegt unten: fertige Ideen laufen
    // vorher durch, und die Meldungen gehen hinaus, sonst hielte eine Idee, die sich nie speichern lässt, alle auf.
    { name: 'Gespeichert?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2680, 100], parameters: wenn('gespeichert', '$json.geschrieben !== undefined') },
    {
      name: 'Speichern gestört',
      type: 'n8n-nodes-base.stopAndError',
      typeVersion: 1,
      position: [2900, 420],
      parameters: { errorMessage: 'wissen-sync gestört: Idee speichern (Datenbank), diese Idee weder quittiert noch gemeldet' },
    },
    { name: 'Mit Quittung?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2900, 100], parameters: wenn('mit-quittung', `${PLAN}.quittung !== null`) },
    {
      name: 'Quittieren',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [3120, 0],
      parameters: httpPost(
        `={{ ${E}.cockpitUrl }}/intern/vorgaenge/erfassungen/{{ ${PLAN}.quittung.erfassung }}/uebernommen?modul=wissen`,
        `JSON.stringify({ vorgang_id: ${PLAN}.quittung.vorgang_id })`,
        VOLL,
      ),
      credentials: COCKPIT,
    },
    // Nach allem Speichern (unter „Plan“), unabhängig davon, ob „Plan“ etwas ausgibt: so geht auch hinaus, was frühere Läufe nicht
    // losgeworden sind.
    {
      name: 'Meldungen lesen',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [1800, 260],
      executeOnce: true,
      parameters: { operation: 'executeQuery', query: lesen('vorlagen/sql/meldungen-lesen.sql'), options: {} },
      credentials: DATENBANK,
    },
    { name: 'Ereignisse aufteilen', type: 'n8n-nodes-base.code', typeVersion: 2, position: [2020, 260], parameters: { jsCode: codeKnoten('ereignisse.js', false) } },
    {
      name: 'Ereignis senden',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [2240, 260],
      onError: 'continueRegularOutput',
      parameters: httpPost(`={{ ${E}.cockpitUrl }}/intern/ereignis`, 'JSON.stringify($json.rumpf)', { ...VOLL, batching: { batch: { batchSize: 10, batchInterval: 500 } } }),
      credentials: COCKPIT,
    },
    // Ohne `onError`: lässt sich nicht festhalten, was gesendet ist, soll der Lauf rot enden, sonst käme jede Meldung immer wieder.
    {
      name: 'Ergebnis festhalten',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [2460, 260],
      parameters: {
        operation: 'executeQuery',
        query: lesen('vorlagen/sql/meldung-festhalten.sql'),
        options: { queryReplacement: "={{ $('Ereignisse aufteilen').item.json.id }},{{ $json.statusCode || 0 }}", queryBatching: 'independently' },
      },
      credentials: DATENBANK,
    },
    // Zuunterst, damit ein falsches Token beim Melden keine andere Störung verdeckt.
    { name: 'Meldefehler', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1800, 1000], executeOnce: true, parameters: { jsCode: codeKnoten('meldefehler.js', false) } },
    { name: 'Melden gestört', type: 'n8n-nodes-base.stopAndError', typeVersion: 1, position: [2020, 1000], parameters: { errorMessage: '={{ $json.meldung }}' } },
    // Der Ticketstatus zuletzt: was hier scheitert, hält den Abgleich der Ideen nicht auf.
    { name: 'Tickets lesen', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1800, 1180], executeOnce: true, parameters: { operation: 'executeQuery', query: lesen('vorlagen/sql/tickets-lesen.sql'), options: {} }, credentials: DATENBANK },
    { name: 'Ticketabfrage', type: 'n8n-nodes-base.code', typeVersion: 2, position: [2020, 1180], parameters: { jsCode: codeKnoten('ticketabfrage.js', false) } },
    {
      name: 'Tickets in Jira lesen',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [2240, 1180],
      // Ab Werk aus: ohne Jira braucht es dann auch keinen Zugang. 1000 Tickets je Anfrage erlaubt Jira nur, solange `fields`
      // ausschließlich einwertige Felder nennt, sonst 100.
      disabled: true,
      parameters: {
        ...httpPost(`=https://api.atlassian.com/ex/jira/{{ ${E}.jiraCloudId }}/rest/api/3/issue/bulkfetch`, "JSON.stringify({ issueIdsOrKeys: $json.schluessel, fields: ['status'] })", { ...VOLL, timeout: 30000 }),
        genericAuthType: 'httpBasicAuth',
      },
      credentials: JIRA,
      onError: 'continueRegularOutput',
    },
    { name: 'Ticketstatus', type: 'n8n-nodes-base.code', typeVersion: 2, position: [2460, 1180], parameters: { jsCode: codeKnoten('ticketstatus.js', true) } },
    { name: 'Ticketstatus speichern', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [2680, 1180], parameters: { operation: 'executeQuery', query: lesen('vorlagen/sql/ticketstatus-speichern.sql'), options: { queryReplacement: '={{ $json.ticketstatus_base64 }}' } }, credentials: DATENBANK },
  ];
  knoten.forEach((k, i) => {
    k.id = `wissen-sync-${String(i + 1).padStart(2, '0')}`;
  });

  /** @param {...(string | string[] | null)} ziele je Ausgang ein Ziel, mehrere oder keins */
  const nach = (...ziele) => ({ main: ziele.map((z) => [z ?? []].flat().map((node) => ({ node, type: 'main', index: 0 }))) });
  const connections = {
    'Alle 5 Minuten': nach('Einstellungen'),
    'Jetzt abgleichen': nach('Einstellungen'),
    Einstellungen: nach('Schreib-Branch lesen'),
    'Schreib-Branch lesen': nach('Forgejo Ordner lesen'),
    'Forgejo Ordner lesen': nach('Dateien'),
    Dateien: nach('Datei lesen'),
    'Datei lesen': nach('Ideen lesen'),
    'Ideen lesen': nach('Erfassungen lesen'),
    'Erfassungen lesen': nach('Entscheidungen lesen'),
    'Entscheidungen lesen': nach('Aufträge lesen'),
    'Aufträge lesen': nach(['Plan', 'Meldungen lesen', 'Schreibfehler', 'Aufträge gescheitert?', 'Meldefehler', 'Tickets lesen']),
    'Aufträge gescheitert?': nach('Aufträge gestört', null),
    Plan: nach(['Rückmeldung speichern', 'Mit Commit?']),
    'Mit Commit?': nach('Forgejo schreiben', 'Idee speichern'),
    'Forgejo schreiben': nach('Geschrieben?'),
    'Geschrieben?': nach('Idee speichern', null),
    Schreibfehler: nach('Schreiben gestört'),
    Meldefehler: nach('Melden gestört'),
    'Idee speichern': nach('Gespeichert?', ['Meldungen lesen', 'Speichern gestört']),
    'Gespeichert?': nach('Mit Quittung?', ['Meldungen lesen', 'Speichern gestört']),
    'Mit Quittung?': nach('Quittieren', null),
    'Meldungen lesen': nach('Ereignisse aufteilen'),
    'Ereignisse aufteilen': nach('Ereignis senden'),
    'Ereignis senden': nach('Ergebnis festhalten'),
    'Tickets lesen': nach('Ticketabfrage'),
    Ticketabfrage: nach('Tickets in Jira lesen'),
    'Tickets in Jira lesen': nach('Ticketstatus'),
    Ticketstatus: nach('Ticketstatus speichern'),
  };

  const workflow = {
    name: 'Wissen-Abgleich (wissen-sync)',
    nodes: knoten,
    connections,
    settings: { executionOrder: 'v1' },
    pinData: {},
    active: false,
  };
  return `${JSON.stringify(workflow, null, 2)}\n`;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(VORLAGE_DATEI, vorlageBauen());
  process.stderr.write(`geschrieben: ${path.relative(WURZEL, VORLAGE_DATEI)}\n`);
}
