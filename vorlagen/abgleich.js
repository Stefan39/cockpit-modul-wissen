// @ts-check
/**
 * Abgleich Repo ↔ Cockpit für das Modul „Wissen“ (COPI-260, E8–E10): reine Funktionen ohne Netz, Datenbank oder Uhr.
 *
 * `planen` bekommt den Stand von drei Seiten — die Ideen-Dateien im Repo, die Zeilen in `wissen.idee` (der Stand des letzten
 * Abgleichs, gelöschte eingeschlossen), die offenen Erfassungen und die geltenden Entscheidungen aus der Agenten-API — und
 * sagt, was zu tun ist: Commits ins Repo, Upserts in `wissen.idee`, Quittungen von Erfassungen, Ereignisse, Konflikte. Der
 * n8n-Workflow führt das nur noch aus (`npm run vorlage` bettet diese Datei in den Code-Knoten „Plan“ ein; ohne `export`).
 *
 * Regeln:
 * - **Rückmeldung** (`rueckmelden`): Die Views lesen nur `wissen.idee`, also trägt der Agent die geltende Entscheidung
 *   (`entscheidung`, `entschieden_am`) und den Link des erledigten Auftrags (`ticket_url`) dort ein, unabhängig vom Commit,
 *   auch bei Konflikt und unveränderter Datei. Zurückgesetzt wird nach der 500er-Regel des Kerns; ein Link wird nie geleert
 *   (ein erledigter Auftrag lässt sich im Cockpit weder zurückziehen noch löschen). Übertragen allein lässt
 *   `aktualisiert_am` stehen (`still`).
 *   `aktualisiert_am` bleibt auch, wenn nur nachgezogen wird, was nicht an einem Menschen liegt: der Entscheidungseintrag
 *   eines Commits, dessen Antwort oder Speichern verloren ging, und das Setzen oder Auflösen der Konfliktmarke. Hat ein
 *   Mensch dabei Pfad, Titel, Beschreibung, Bereich, Status oder den übrigen Verlauf geändert, wird die Zeile jünger.
 * - **Kennung** einer Datei (`wissen.idee.id`, Frontmatter `cockpit_id`): zuerst die Zeile mit demselben Pfad, sonst eine
 *   gültige und freie `cockpit_id` (Umbenennen behält so die Idee), sonst aus dem Dateinamen (`slug`), eindeutig mit `-2`, `-3`.
 *   Eine Datei ohne `cockpit_id`, die umbenannt wird, ist für das Cockpit eine neue Idee.
 * - **Format** (`format`, COPI-281): `standard` (Vorgabe) oder `wissensbasis`. Es bestimmt nur, was geschrieben wird: die
 *   Statuswörter und die Felder einer neuen Datei. `wissensbasis` kennt weder `cockpit_id` noch `cockpit_erfassung`; die
 *   Erfassung steht in `source: "cockpit:erfassung-<nr>"`, der Bereich als Tag neben `area: unsortiert`. Gelesen wird in
 *   beiden Formaten gleich.
 * - **Schonend ändern** (`felderSetzen`): In vorhandenen Dateien ändern sich nur die Zeilen der genannten Felder und der
 *   Verlauf. Ist die Schreibweise nicht eindeutig, bleibt die Datei unangetastet, mit Hinweis.
 * - **Erfassung** → Datei `ideen/<slug des Titels>.md` mit `status: open`, Quittung mit der Kennung, Ereignis `idee-neu`.
 *   `cockpit_erfassung` oder `source` im Frontmatter erkennt eine schon geschriebene Erfassung wieder: kein zweiter Commit, nur die
 *   Quittung, und das Ereignis, falls die Zeile noch fehlt (Speichern scheiterte, also wurde nie gemeldet).
 * - **Entscheidung** (geltend, Wert einer Option): übernommen ist sie, wenn der **letzte** Entscheidungseintrag im
 *   Abschnitt `## Verlauf` (ungekürzt) `- <am> · Entscheidung: <wert>` genau sie nennt. Ist der letzte Eintrag jünger als die
 *   geltende Entscheidung oder gibt es keine mehr, wurde er im Cockpit zurückgenommen: `- <jetzt> · Entscheidung
 *   zurückgenommen`, dazu die wieder geltende Entscheidung bzw. Status `open`. Sonst schreibt der Agent Status und Eintrag ins Repo — aber nur, wenn die Datei seit dem
 *   letzten Abgleich unverändert ist (`blob_sha`). Hat ein Mensch sie geändert und steht dort schon der entschiedene Status,
 *   gilt die Änderung und der Eintrag folgt im nächsten Lauf; sonst ist es ein **Konflikt** (E9): nichts wird geschrieben,
 *   `wissen.konflikt` einmal je Stand gemeldet, bis ein Mensch die Datei angleicht. `done`, das ein Mensch ins Repo schrieb,
 *   geht jeder Entscheidung vor (wie in der Modul-View): sie wird dann nicht mehr geschrieben.
 * - **Erledigt im Cockpit** (COPI-281): schreibt `done` wie jede Entscheidung. Nur dieses `done` (letzter Eintrag im Verlauf:
 *   `erledigt`) lässt sich im Cockpit zurücknehmen. Gilt dann keine Entscheidung mehr, ist die Idee mit Tickets wieder `planned`,
 *   ohne `open`: der Stand davor steht nirgends.
 * - **Ticketstatus** (`ticketstatusAus`, COPI-281): geht nicht durch `planen` und ändert weder Idee noch Repo, siehe Migration 0005.
 * - **Änderung im Repo** ohne offene Entscheidung → nur `wissen.idee` (Status, Titel, Text). Das Cockpit selbst schreibt der
 *   Agent nie, auch keine Entscheidung.
 * - **Ticketschlüssel** erledigter Aufträge (`?von=wissen`) → Frontmatter `tickets` der Datei, rein ergänzend: kein anderes
 *   Feld, kein `updated`, kein Verlaufseintrag. Geschrieben wird nur in eine seit dem letzten Abgleich unveränderte Datei
 *   (sonst erst übernehmen, im nächsten Lauf eintragen) und nie neben einem Konflikt (E9).
 * - **Kein gültiges UTF-8** (`unlesbar`): die Datei ließe sich nicht verlustfrei zurückschreiben. Nichts wird geschrieben,
 *   weder Repo noch Zeile, keine Quittung, kein Ereignis; Hinweis. Die Zeile gilt nicht als verschwunden.
 * - **Schreibweg** (`schreibweg`, COPI-281): `direkt` (Vorgabe) schreibt auf den Hauptzweig, alles Obige gilt so. Mit `branch`
 *   stehen die Commits im Plan, was daraus folgt (Zeile, Quittung, Ereignis) aber nicht: das entsteht im Lauf, der die Datei
 *   auf dem Hauptzweig sieht. `gesperrt` (Schreiben aus, oder der Branch steht noch) plant auch keine Commits. Rückmeldungen,
 *   Änderungen aus dem Repo und Konflikte laufen in jedem Weg gleich. Trägt die Datei gegenüber der Zeile nur, was der Agent
 *   selbst geschrieben hat, und gilt inzwischen etwas anderes, ist das kein Konflikt: erst nachziehen, im nächsten Lauf schreiben.
 * - **Tickets aus der Datei** (`tickets`, COPI-281): die Schlüssel aus dem Frontmatter stehen als Text in der Zeile. Sie sind
 *   keine Überarbeitung der Idee: ändert sich sonst nichts Sichtbares, bleibt `aktualisiert_am` (`still`), und eine wartende
 *   Entscheidung ist kein Konflikt: dieser Lauf zieht nach, der nächste schreibt sie.
 * - **Meldungen** (COPI-281): jedes Ereignis trägt einen `schluessel`, an dem die Datenbank dieselbe Meldung wiedererkennt
 *   (`wissen.meldung`). Gespeichert wird sie in einer Anweisung mit der Idee, gesendet danach, bis das Cockpit sie annimmt.
 *   `speichern-haengt` (`branchHaengt`) gehört zu keiner Idee: der Branch steht seit über 30 Minuten.
 * - **Datei verschwunden** → Zeile markiert (`geloescht_am`, `geloescht_von`), nie gelöscht.
 */

/**
 * @typedef {{ pfad: string, sha: string, inhalt: string, unlesbar?: boolean }} RepoDatei
 * @typedef {{
 *   id: string, pfad: string, titel: string, beschreibung: string | null, bereich: string | null, status: string,
 *   verlauf: string | null, erstellt_von_konto: string | null, blob_sha: string | null, konflikt: string | null,
 *   geloescht_am: string | null, geloescht_von: string | null, tickets?: string | null,
 *   entscheidung?: string | null, entschieden_am?: string | null, ticket_url?: string | null, still?: boolean
 * }} IdeeZeile
 * @typedef {{ id: string, entscheidung: string | null, entschieden_am: string | null, ticket_url: string | null }} Rueckmeldung
 * @typedef {{ id: string, werte: Record<string, string>, von: { id: string, name: string }, am: string }} Erfassung
 * @typedef {{ id: string, wert: string, von: string, am: string, begruendung: string | null }} Entscheidung
 * @typedef {{ id: string, vorgang_id: string, faehigkeit: string, schluessel: string, url: string, erledigt_am: string }} Auftrag
 * @typedef {{
 *   repoDateien: RepoDatei[], ideen: IdeeZeile[], erfassungen: Erfassung[], entscheidungen: Entscheidung[],
 *   auftraege?: Auftrag[], jetzt: string, format?: Format, schreibweg?: Schreibweg
 * }} Eingabe
 * @typedef {{ idee: string, pfad: string, inhalt: string, sha: string | null, neuer_sha: string, nachricht: string }} Commit
 * @typedef {{ idee: string, erfassung: string, vorgang_id: string }} Quittung
 * @typedef {{ schluessel: string, betrifft?: string, daten: { titel: string, idee?: string } }} EreignisRumpf
 * @typedef {{ schluessel: string, rumpf: EreignisRumpf }} Meldung `schluessel` erkennt dieselbe Meldung wieder, der im Rumpf nennt die Ereignisart
 * @typedef {Meldung & { idee: string }} Ereignis
 * @typedef {{ idee: string, pfad: string, grund: string }} Konflikt
 * @typedef {{ upserts: IdeeZeile[], commits: Commit[], quittungen: Quittung[], ereignisse: Ereignis[], konflikte: Konflikt[], rueckmeldungen: Rueckmeldung[], hinweise: string[] }} Plan
 * @typedef {{ idee: string, commit: Commit | null, upsert: IdeeZeile | null, quittung: Quittung | null, meldungen: Meldung[], rueckmeldung: Rueckmeldung | null }} Schritt
 * @typedef {string | string[]} FrontmatterWert
 * @typedef {'standard' | 'wissensbasis'} Format
 * @typedef {'direkt' | 'branch' | 'gesperrt'} Schreibweg
 */

export const MODUL = 'wissen';
export const AGENT = 'wissen-sync';
export const ORDNER = 'ideen';

const PFAD = /^ideen\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const KENNUNG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BEREICH = /^[a-z][a-z0-9_-]{0,39}$/;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const MAX_TEXT = 10000;
const MAX_PFAD = 300;
/** Höchstzahl der Entscheidungen, die `GET /intern/vorgaenge/entscheidungen` liefert. */
const MAX_ENTSCHEIDUNGEN = 500;
/** Höchstlänge von `wissen.idee.tickets` (CHECK-Regel `idee_tickets_laenge`). */
const MAX_TICKETS = 500;
/** So lange darf der Branch auf seine Übernahme warten. */
const BRANCH_FRIST_MS = 30 * 60_000;
/** Form eines Jira-Schlüssels. Nur was so aussieht, kommt in eine Datei oder in die Zeile. */
const TICKET_SCHLUESSEL = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$/;

/** Repo-Status (englisch) → Wert im Cockpit, beim Lesen für beide Formate. */
const STATUS_NACH_COCKPIT = /** @type {Record<string, string>} */ ({
  open: 'offen',
  planned: 'geplant',
  immature: 'nicht_ausgereift',
  rejected: 'verworfen',
  done: 'erledigt',
  dropped: 'verworfen',
  draft: 'nicht_ausgereift',
  active: 'geplant',
  superseded: 'erledigt',
  archived: 'erledigt',
});

/** Wert im Cockpit → Repo-Status, beim Schreiben je Format. */
const STATUS_NACH_REPO = /** @type {Record<Format, Record<string, string>>} */ ({
  standard: { offen: 'open', geplant: 'planned', nicht_ausgereift: 'immature', verworfen: 'rejected', erledigt: 'done' },
  wissensbasis: { offen: 'open', geplant: 'planned', nicht_ausgereift: 'draft', verworfen: 'dropped', erledigt: 'done' },
});

/** Werte, die eine Entscheidung im Cockpit haben kann (die Optionen im Manifest). */
const ENTSCHEIDBAR = ['geplant', 'nicht_ausgereift', 'verworfen', 'erledigt'];
const ENTSCHIEDEN_WORT = /** @type {Record<string, string>} */ ({ geplant: 'geplant', nicht_ausgereift: 'nicht ausgereift', verworfen: 'verworfen', erledigt: 'erledigt' });
const BEREICHE = ['produkt', 'betrieb', 'vertrieb', 'technik', 'sonstiges'];

// ---------------------------------------------------------------------------------------------------------------------
// Status und Bereich

/**
 * @param {unknown} repoStatus
 * @returns {string | null} der Wert im Cockpit, `null` für Unbekanntes (der Abgleich nimmt dann `offen`)
 */
export function statusNachCockpit(repoStatus) {
  if (typeof repoStatus !== 'string') return null;
  const wert = repoStatus.trim().toLowerCase();
  if (Object.hasOwn(STATUS_NACH_COCKPIT, wert)) return STATUS_NACH_COCKPIT[wert] ?? null;
  return Object.values(STATUS_NACH_COCKPIT).includes(wert) ? wert : null;
}

/**
 * @param {unknown} wert
 * @param {Format} [format]
 * @returns {string | null} der Repo-Status, `null` für Unbekanntes
 */
export function statusNachRepo(wert, format = 'standard') {
  const tabelle = STATUS_NACH_REPO[format];
  return typeof wert === 'string' && Object.hasOwn(tabelle, wert) ? (tabelle[wert] ?? null) : null;
}

/**
 * Das Wort aus dem Formular („Produkt“) als Schlüssel; alles andere `sonstiges`.
 * @param {unknown} wert
 */
export function bereichAusErfassung(wert) {
  const schluessel = typeof wert === 'string' ? wert.trim().toLowerCase() : '';
  return BEREICHE.includes(schluessel) ? schluessel : 'sonstiges';
}

/**
 * `area` aus dem Repo: jeder gültige Schlüssel bleibt (die View zeigt Unbekanntes wörtlich), Ungültiges wird `sonstiges`.
 * @param {unknown} wert
 * @returns {string | null}
 */
export function bereichAusRepo(wert) {
  if (typeof wert !== 'string' || wert.trim() === '') return null;
  const schluessel = wert.trim().toLowerCase();
  return BEREICH.test(schluessel) ? schluessel : 'sonstiges';
}

// ---------------------------------------------------------------------------------------------------------------------
// Text

// eslint-disable-next-line no-control-regex -- genau diese Steuerzeichen sollen heraus (Freitext-Regel des Kerns)
const UNSICHTBAR = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\u200b-\u200d\u202a-\u202e\u2066-\u2069\ufeff]/g;
const ZEILENUMBRUCH = /\r\n|[\r\u0085\u2028\u2029]/g;

/**
 * Mehrzeiliger Freitext eines Menschen: Zeilenenden vereinheitlicht, Steuer-, Bidi- und unsichtbare Zeichen entfernt.
 * @param {unknown} text
 */
function mehrzeilig(text) {
  return typeof text === 'string' ? text.replace(ZEILENUMBRUCH, '\n').replace(UNSICHTBAR, '') : '';
}

/**
 * Eine Zeile: wie `mehrzeilig`, Umbrüche und Tabulatoren werden Leerzeichen, Leerraum zusammengezogen.
 * @param {unknown} text
 */
function einzeilig(text) {
  return mehrzeilig(text).replace(/\s+/g, ' ').trim();
}

/**
 * Kürzt auf höchstens `max` Zeichen (Codepunkte, kein halbes Surrogat-Paar), mit `…` am Ende.
 * @param {string} text
 * @param {number} max
 */
function kuerzen(text, max) {
  const zeichen = Array.from(text);
  return zeichen.length <= max ? text : zeichen.slice(0, max - 1).join('').trimEnd() + '…';
}

/**
 * `daten.titel` eines Ereignisses nach den Regeln des Kerns: eine Zeile, 1–120 Zeichen, keine Steuer-, Bidi- oder
 * unsichtbaren Zeichen.
 * @param {unknown} text
 */
export function ereignisTitel(text) {
  return kuerzen(einzeilig(text), 120) || 'Ohne Titel';
}

/** @param {unknown} text */
function ideeTitel(text) {
  return kuerzen(einzeilig(text), 200);
}

/**
 * Kennung aus einem Text: Kleinbuchstaben, Ziffern, `-`; höchstens 40 Zeichen; nie leer, nie `erfassen`.
 * @param {string} text
 */
export function slug(text) {
  let s = text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  s = s.slice(0, 40).replace(/-+$/, '');
  if (s === '') return 'idee';
  return s === 'erfassen' ? 'erfassen-idee' : s;
}

/**
 * Die erste freie Kennung `basis`, `basis-2`, `basis-3` …, immer höchstens 40 Zeichen.
 * @param {string} basis
 * @param {(kennung: string) => boolean} belegt
 */
function eindeutig(basis, belegt) {
  if (!belegt(basis)) return basis;
  for (let n = 2; ; n += 1) {
    const anhang = `-${String(n)}`;
    const kennung = basis.slice(0, 40 - anhang.length).replace(/-+$/, '') + anhang;
    if (!belegt(kennung)) return kennung;
  }
}

/** @param {string} jetzt */
function datum(jetzt) {
  return jetzt.slice(0, 10);
}

/**
 * Das neue `updated` einer Datei: heute (UTC), aber nie früher als ihr `created` oder ihr bisheriges `updated`. Jemand östlich
 * von UTC trägt nachts schon den nächsten Tag ein. Was kein Kalendertag `JJJJ-MM-TT` ist, zählt nicht.
 * @param {string} inhalt
 * @param {string} jetzt
 */
function aktualisiertAm(inhalt, jetzt) {
  const { created, updated } = frontmatterLesen(inhalt).daten;
  let tag = datum(jetzt);
  for (const wert of [created, updated]) {
    if (typeof wert !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(wert) || wert <= tag) continue;
    const zeit = new Date(`${wert}T00:00:00Z`);
    // `2027-02-30` rechnet JavaScript in den März um.
    if (!Number.isNaN(zeit.getTime()) && datum(zeit.toISOString()) === wert) tag = wert;
  }
  return tag;
}

// ---------------------------------------------------------------------------------------------------------------------
// SHA-1 (Git-Blob) und Base64, ohne `crypto` und `Buffer`, damit der Code-Knoten ohne erlaubte Module läuft

/** @param {string} text */
function utf8(text) {
  /** @type {number[]} */
  const bytes = [];
  for (const zeichen of text) {
    const c = zeichen.codePointAt(0) ?? 0;
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return bytes;
}

/** @param {number[]} bytes */
function utf8Lesen(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i] ?? 0;
    const laenge = b < 0x80 ? 1 : b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2;
    let c = laenge === 1 ? b : b & (0xff >> (laenge + 1));
    for (let k = 1; k < laenge; k += 1) c = (c << 6) | ((bytes[i + k] ?? 0) & 63);
    text += String.fromCodePoint(c);
    i += laenge;
  }
  return text;
}

/** @param {number[]} bytes */
function sha1(bytes) {
  const nachricht = bytes.slice();
  const bits = bytes.length * 8;
  nachricht.push(0x80);
  while (nachricht.length % 64 !== 56) nachricht.push(0);
  for (let i = 7; i >= 0; i -= 1) nachricht.push(i >= 4 ? Math.floor(bits / 2 ** (8 * i)) & 0xff : (bits >>> (8 * i)) & 0xff);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Array(80).fill(0);
  /** @param {number} x @param {number} n */
  const rot = (x, n) => (x << n) | (x >>> (32 - n));
  for (let block = 0; block < nachricht.length; block += 64) {
    for (let i = 0; i < 16; i += 1) {
      const o = block + i * 4;
      w[i] = ((nachricht[o] ?? 0) << 24) | ((nachricht[o + 1] ?? 0) << 16) | ((nachricht[o + 2] ?? 0) << 8) | (nachricht[o + 3] ?? 0);
    }
    for (let i = 16; i < 80; i += 1) w[i] = rot(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = /** @type {[number, number, number, number, number]} */ (h.slice());
    for (let i = 0; i < 80; i += 1) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (rot(a, 5) + f + e + k + w[i]) | 0;
      e = d;
      d = c;
      c = rot(b, 30);
      b = a;
      a = t;
    }
    h[0] = ((h[0] ?? 0) + a) | 0;
    h[1] = ((h[1] ?? 0) + b) | 0;
    h[2] = ((h[2] ?? 0) + c) | 0;
    h[3] = ((h[3] ?? 0) + d) | 0;
    h[4] = ((h[4] ?? 0) + e) | 0;
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * Der Blob-SHA, den Git (und Forgejo) für diesen Dateiinhalt vergibt: SHA-1 über `blob <länge>\0<inhalt>`.
 * @param {string} inhalt
 */
export function blobSha(inhalt) {
  const bytes = utf8(inhalt);
  return sha1([...utf8(`blob ${String(bytes.length)}\0`), ...bytes]);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** @param {string} text */
export function textNachBase64(text) {
  const bytes = utf8(text);
  let aus = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    aus += (B64[(n >> 18) & 63] ?? '') + (B64[(n >> 12) & 63] ?? '');
    aus += i + 1 < bytes.length ? (B64[(n >> 6) & 63] ?? '') : '=';
    aus += i + 2 < bytes.length ? (B64[n & 63] ?? '') : '=';
  }
  return aus;
}

/** @param {string} base64 */
export function base64NachText(base64) {
  return utf8Lesen(base64NachBytes(base64));
}

/** @param {string} base64 */
function base64NachBytes(base64) {
  const rein = base64.replace(/[^A-Za-z0-9+/]/g, '');
  /** @type {number[]} */
  const bytes = [];
  for (let i = 0; i < rein.length; i += 4) {
    const werte = [0, 1, 2, 3].map((k) => B64.indexOf(rein[i + k] ?? 'A'));
    const n = ((werte[0] ?? 0) << 18) | ((werte[1] ?? 0) << 12) | ((werte[2] ?? 0) << 6) | (werte[3] ?? 0);
    bytes.push((n >> 16) & 0xff);
    if (i + 2 < rein.length) bytes.push((n >> 8) & 0xff);
    if (i + 3 < rein.length) bytes.push(n & 0xff);
  }
  return bytes;
}

// ---------------------------------------------------------------------------------------------------------------------
// Frontmatter: die Teilmenge von YAML, die `~/Wissen` nutzt (Skalare, Anführungszeichen, Listen). Unveränderte Felder
// schreibt `frontmatterSchreiben` Zeichen für Zeichen zurück, damit ein Commit nur die Zeilen ändert, um die es geht.

const SCHLUESSEL_ZEILE = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/;

/** @param {string} roh */
function skalarLesen(roh) {
  let text = roh.trim();
  // Hinter einem Anführungszeichen erst den Kommentar abtrennen; zerfällt es nicht eindeutig, bleibt der Text ganz.
  if (text.startsWith('"') || text.startsWith("'")) text = wertUndKommentar(text)?.wert ?? text;
  if (text.startsWith('"')) {
    try {
      return String(JSON.parse(text));
    } catch {
      return text.slice(1, text.endsWith('"') ? -1 : undefined);
    }
  }
  if (text.startsWith("'")) {
    return text.slice(1, text.endsWith("'") && text.length > 1 ? -1 : undefined).replace(/''/g, "'");
  }
  return text.replace(/[ \t]+#.*$/, '');
}

/** @param {string} innen */
function flussListeLesen(innen) {
  /** @type {string[]} */
  const teile = [];
  let aktuell = '';
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < innen.length; i += 1) {
    const z = innen[i] ?? '';
    if (quote !== null) {
      aktuell += z;
      if (z === '\\' && quote === '"') {
        aktuell += innen[i + 1] ?? '';
        i += 1;
      } else if (z === quote) {
        quote = null;
      }
    } else if (z === '"' || z === "'") {
      quote = z;
      aktuell += z;
    } else if (z === ',') {
      teile.push(aktuell);
      aktuell = '';
    } else {
      aktuell += z;
    }
  }
  if (aktuell.trim() !== '' || teile.length > 0) teile.push(aktuell);
  return teile.map(skalarLesen);
}

/**
 * @param {string} kopf Wert nach `schluessel:`
 * @param {string[]} folge eingerückte oder `- `-Zeilen danach
 * @returns {FrontmatterWert}
 */
function wertLesen(kopf, folge) {
  const text = kopf.trim();
  if (text === '' && folge.length > 0) {
    if (folge.every((z) => /^\s*-(\s|$)/.test(z))) return folge.map((z) => skalarLesen(z.replace(/^\s*-\s?/, '')));
    return folge.map((z) => z.trim()).join(' ');
  }
  if (text.startsWith('[') && text.endsWith(']')) return flussListeLesen(text.slice(1, -1));
  return skalarLesen(text);
}

/**
 * Liest das Frontmatter einer Markdown-Datei.
 * @param {string} text
 * @returns {{ daten: Record<string, FrontmatterWert>, rumpf: string, roh: Record<string, string> }} `rumpf` ist alles nach
 *   der schließenden `---`-Zeile; `roh` die Originalzeilen je Feld (für `frontmatterSchreiben`).
 */
export function frontmatterLesen(text) {
  const norm = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  // Ohne Prototyp: ein Schlüssel `__proto__` im Frontmatter ist ein gewöhnliches Feld.
  const daten = /** @type {Record<string, FrontmatterWert>} */ (Object.create(null));
  const roh = /** @type {Record<string, string>} */ (Object.create(null));
  if (!norm.startsWith('---\n')) return { daten, rumpf: norm, roh };
  const zeilen = norm.slice(4).split('\n');
  const ende = zeilen.findIndex((z) => z === '---' || z === '...');
  if (ende < 0) return { daten, rumpf: norm, roh };
  /** @typedef {{ schluessel: string, kopf: string, folge: string[], zeilen: string[] }} Feld */
  /** @type {Feld | null} */
  let feld = null;
  /** @param {Feld | null} f */
  const abschliessen = (f) => {
    if (f === null) return;
    daten[f.schluessel] = wertLesen(f.kopf, f.folge);
    roh[f.schluessel] = f.zeilen.join('\n');
  };
  for (const zeile of zeilen.slice(0, ende)) {
    const treffer = SCHLUESSEL_ZEILE.exec(zeile);
    if (treffer !== null) {
      abschliessen(feld);
      feld = { schluessel: treffer[1] ?? '', kopf: treffer[2] ?? '', folge: [], zeilen: [zeile] };
    } else if (feld !== null && zeile.trim() !== '' && !zeile.startsWith('#')) {
      feld.folge.push(zeile);
      feld.zeilen.push(zeile);
    }
  }
  abschliessen(feld);
  return { daten, rumpf: zeilen.slice(ende + 1).join('\n'), roh };
}

const SPEZIAL = /^(true|false|yes|no|on|off|null|~|y|n)$/i;
// Was YAML (1.1 oder 1.2) als Zahl läse: hexadezimal, oktal, binär, mit Unterstrich oder Exponent.
const ZAHL = /^(0x[\da-f_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(\.[\d_]*)?(e[+-]?\d+)?)$/i;

/** @param {string} wert */
function skalarSchreiben(wert) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(wert)) return wert;
  const schlicht =
    /^[\p{L}\p{N}_][\p{L}\p{N} ._/()+-]*$/u.test(wert) && !/\s$/.test(wert) && !SPEZIAL.test(wert) && !ZAHL.test(wert) && !/^[0-9.+-]+$/.test(wert);
  if (schlicht) return wert;
  return JSON.stringify(wert).replace(/[\u0085\u2028\u2029]/g, (z) => `\\u${(z.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`);
}

/** @param {FrontmatterWert} wert */
function wertSchreiben(wert) {
  if (Array.isArray(wert)) {
    return `[${wert.map((w) => (/^[\p{L}\p{N}_][\p{L}\p{N} ._/()+-]*$/u.test(w) && !/\s$/.test(w) ? skalarSchreiben(w) : JSON.stringify(w))).join(', ')}]`;
  }
  return skalarSchreiben(wert);
}

/**
 * @param {FrontmatterWert | undefined} a
 * @param {FrontmatterWert | undefined} b
 */
function gleich(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Schreibt Frontmatter und Rumpf. Felder, deren Wert gleich dem in `roh` gelesenen ist, bleiben wörtlich erhalten.
 * @param {Record<string, FrontmatterWert>} daten
 * @param {string} rumpf
 * @param {Record<string, string>} [roh]
 */
export function frontmatterSchreiben(daten, rumpf, roh = {}) {
  const zeilen = Object.entries(daten).map(([schluessel, wert]) => {
    const alt = roh[schluessel];
    if (alt !== undefined) {
      const kopf = SCHLUESSEL_ZEILE.exec(alt.split('\n')[0] ?? '');
      const folge = alt.split('\n').slice(1);
      if (kopf !== null && gleich(wertLesen(kopf[2] ?? '', folge), wert)) return alt;
    }
    return `${schluessel}: ${wertSchreiben(wert)}`;
  });
  return `---\n${zeilen.join('\n')}\n---\n${rumpf}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Zeilengenau ändern: jede nicht betroffene Zeile bleibt Byte für Byte stehen, auch BOM und der Zeilenumbruch je Zeile

/**
 * Zerlegt einen Text in Zeilen und deren Umbrüche. `einfuegen` setzt neue Zeilen vor `stelle`; sie bekommen den Umbruch der
 * Zeile `nachbar`.
 * @param {string} inhalt
 * @param {string} [ersatz] Umbruch, wenn es keinen Nachbarn mit einem gibt
 */
function zerlegen(inhalt, ersatz = '\n') {
  const bom = inhalt.startsWith('\ufeff') ? '\ufeff' : '';
  // Abwechselnd Zeile und Umbruch.
  const teile = inhalt.slice(bom.length).split(/(\r\n|\r|\n)/);
  const zeilen = teile.filter((_, i) => i % 2 === 0);
  const umbrueche = teile.filter((_, i) => i % 2 === 1);
  return {
    bom,
    zeilen,
    umbrueche,
    fertig: () => bom + zeilen.map((z, i) => z + (umbrueche[i] ?? '')).join(''),
    /** @param {number} stelle @param {string[]} neue @param {number} nachbar */
    einfuegen(stelle, neue, nachbar) {
      const umbruch = umbrueche[nachbar] ?? umbrueche[nachbar - 1] ?? ersatz;
      zeilen.splice(stelle, 0, ...neue);
      umbrueche.splice(stelle, 0, ...neue.map(() => umbruch));
    },
  };
}

/**
 * Die Zeile des schließenden Zauns.
 * @param {string[]} zeilen
 * @returns {number | null} -1 = kein Frontmatter; `null` = ein Zaun, der sich nicht eindeutig lesen lässt
 */
function zaunEnde(zeilen) {
  const erste = zeilen[0] ?? '';
  // Ein Zaun mit Zusatz: ein eigenes Frontmatter davor wäre das zweite.
  if (erste !== '---') return /^---(\s|$)/.test(erste) ? null : -1;
  const ende = zeilen.findIndex((z, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(z));
  if (ende < 0 || !/^(---|\.\.\.)$/.test(zeilen[ende] ?? '')) return null;
  // Ein Kopf als `{…}` oder ganz eingerückt: ein Feld am Zeilenanfang ergäbe ungültiges YAML.
  const inhalt = zeilen.slice(1, ende).find((z) => z.trim() !== '' && !z.trim().startsWith('#'));
  return /^[\s{[]/.test(inhalt ?? '') ? null : ende;
}

/**
 * Sucht ein Feld im Frontmatter.
 * @param {string[]} zeilen
 * @param {number} ende Zeile des schließenden Zauns
 * @param {string} schluessel
 * @returns {number | null} -1 = fehlt; `null` = doppelt oder in einer Schreibweise, die `SCHLUESSEL_ZEILE` nicht als dieses
 *   Feld liest (ein zweites Feld entstünde)
 */
function feldStelle(zeilen, ende, schluessel) {
  const irgendwie = new RegExp(`^(["']?)${schluessel}\\1[ \\t]*:`);
  let stelle = -1;
  for (let i = 1; i < ende; i += 1) {
    if (!irgendwie.test(zeilen[i] ?? '')) continue;
    if (stelle >= 0 || SCHLUESSEL_ZEILE.exec(zeilen[i] ?? '')?.[1] !== schluessel) return null;
    stelle = i;
  }
  return stelle;
}

/**
 * Die Folgezeilen eines Felds ohne Leer- und Kommentarzeilen, und die letzte Zeile, die zu ihm gehört.
 * @param {string[]} zeilen
 * @param {number} start
 * @param {number} ende
 */
function feldFolge(zeilen, start, ende) {
  /** @type {string[]} */
  const folge = [];
  let letzte = start;
  for (let i = start + 1; i < ende && !SCHLUESSEL_ZEILE.test(zeilen[i] ?? ''); i += 1) {
    const zeile = zeilen[i] ?? '';
    if (zeile.trim() === '' || zeile.trim().startsWith('#')) continue;
    folge.push(zeile);
    letzte = i;
  }
  return { folge, letzte };
}

/**
 * Die neue Kopfzeile eines Felds mit einfachem Wert; ein Kommentar dahinter bleibt.
 * @param {string} zeile die bisherige Zeile
 * @param {string[]} folge
 * @param {string} wert
 * @returns {string | null} `null` = die Schreibweise lässt sich nicht sicher ändern
 */
function feldZeile(zeile, folge, wert) {
  const treffer = SCHLUESSEL_ZEILE.exec(zeile);
  const text = (treffer?.[2] ?? '').trim();
  // Eingerückte oder Listen-Zeilen gehören zum Wert.
  if (folge.some((z) => /^[\s-]/.test(z)) || /^[[{|>&*!]/.test(text)) return null;
  const teile = wertUndKommentar(text);
  if (teile === null) return null;
  if (skalarLesen(teile.wert) === wert) return zeile;
  const kommentar = teile.wert === '' && teile.kommentar !== '' ? ` ${teile.kommentar}` : teile.kommentar;
  return `${treffer?.[1] ?? ''}: ${wertSchreiben(wert)}${kommentar}`;
}

/**
 * Setzt Felder im Frontmatter und ändert dabei nur deren Zeilen; fehlende kommen vor den schließenden Zaun. Eine Datei ohne
 * Frontmatter bekommt eines davor, mit dem Umbruch ihrer ersten Zeile; ihr Text bleibt.
 * @param {string} inhalt
 * @param {Record<string, string>} felder
 * @returns {string | null} `null` = Frontmatter oder Feld in einer Schreibweise, die sich nicht sicher ändern lässt
 */
export function felderSetzen(inhalt, felder) {
  const datei = zerlegen(inhalt);
  const { zeilen } = datei;
  let ende = zaunEnde(zeilen);
  if (ende === null) return null;
  if (ende < 0) {
    datei.einfuegen(0, ['---', ...Object.entries(felder).map(([schluessel, wert]) => `${schluessel}: ${wertSchreiben(wert)}`), '---'], 0);
    return datei.fertig();
  }
  for (const [schluessel, wert] of Object.entries(felder)) {
    const start = feldStelle(zeilen, ende, schluessel);
    if (start === null) return null;
    if (start < 0) {
      datei.einfuegen(ende, [`${schluessel}: ${wertSchreiben(wert)}`], ende - 1);
      ende += 1;
      continue;
    }
    const neu = feldZeile(zeilen[start] ?? '', feldFolge(zeilen, start, ende).folge, wert);
    if (neu === null) return null;
    zeilen[start] = neu;
  }
  return datei.fertig();
}

// ---------------------------------------------------------------------------------------------------------------------
// Feld `tickets`: nur ergänzen. Die vorhandenen Zeilen bleiben stehen, soweit die Schreibweise das zulässt.

/**
 * Stelle der schließenden `]` einer Liste in eckigen Klammern; -1, wenn sie fehlt oder die Liste verschachtelt ist.
 * @param {string} text beginnt mit `[`
 */
function flussEnde(text) {
  /** @type {string | null} */
  let quote = null;
  for (let i = 1; i < text.length; i += 1) {
    const z = text[i] ?? '';
    if (quote !== null) {
      if (z === '\\' && quote === '"') i += 1;
      else if (z === quote) quote = null;
    } else if (z === '"' || z === "'") quote = z;
    else if (z === ']') return i;
    else if (z === '[' || z === '{') return -1;
  }
  return -1;
}

/**
 * Zerlegt einen Wert hinter `schlüssel:` oder `- ` in den Wert (mit seinen Anführungszeichen) und den Kommentar samt
 * Leerraum davor.
 * @param {string} text ohne Leerraum am Anfang
 * @returns {{ wert: string, kommentar: string } | null} `null` = zerfällt nicht eindeutig
 */
function wertUndKommentar(text) {
  if (text.startsWith('#')) return { wert: '', kommentar: text };
  if (text.startsWith('"') || text.startsWith("'")) {
    const wert = (text.startsWith('"') ? /^"(?:\\.|[^"\\])*"/ : /^'(?:''|[^'])*'/).exec(text)?.[0];
    if (wert === undefined) return null;
    const kommentar = text.slice(wert.length);
    return /^([ \t]+#.*|[ \t]*)$/.test(kommentar) ? { wert, kommentar: kommentar.trimEnd() } : null;
  }
  const ab = /[ \t]+#/.exec(text)?.index ?? text.length;
  return { wert: text.slice(0, ab).trimEnd(), kommentar: text.slice(ab).trimEnd() };
}

/**
 * Ob jeder Eintrag einer Liste in eckigen Klammern für sich ein eindeutiger Wert ohne Kommentar ist.
 * @param {string} innen
 */
function flussEindeutig(innen) {
  const teile = innen.match(/(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,"'])+/g) ?? [];
  return teile.every((teil) => wertUndKommentar(teil.trim())?.kommentar === '');
}

/**
 * @param {string[]} bestand
 * @param {string[]} schluessel
 */
function fehlende(bestand, schluessel) {
  const da = new Set(bestand.map((w) => w.trim().toUpperCase()));
  return schluessel.filter((s) => !da.has(s));
}

/**
 * Die neuen Zeilen für das Feld `tickets`.
 * @param {string} kopf Wert nach `tickets:`
 * @param {string[]} folge Zeilen des Felds danach, ohne Leer- und Kommentarzeilen
 * @param {string[]} schluessel
 * @returns {{ kopf: string | null, anhang: string[], neu: string[] } | null} `kopf: null` = Kopfzeile bleibt;
 *   `null` = Schreibweise, die sich nicht sicher ergänzen lässt
 */
function ticketsErgaenzen(kopf, folge, schluessel) {
  const text = kopf.trim();
  if (text.startsWith('[')) {
    const ende = flussEnde(text);
    const rest = text.slice(ende + 1);
    if (ende < 0 || folge.length > 0 || !/^([ \t]+#.*)?$/.test(rest) || !flussEindeutig(text.slice(1, ende))) return null;
    const innen = text.slice(1, ende).replace(/[ \t]*,?[ \t]*$/, '');
    const neu = fehlende(flussListeLesen(innen), schluessel);
    return { kopf: `tickets: [${[...(innen.trim() === '' ? [] : [innen]), ...neu].join(', ')}]${rest}`, anhang: [], neu };
  }
  const ohneWert = /^(?:(null|~)(?=[ \t]|$))?[ \t]*(#.*)?$/i.exec(text);
  if (ohneWert !== null) {
    if (folge.length === 0) {
      const kommentar = ohneWert[2] === undefined ? '' : ` ${ohneWert[2]}`;
      return { kopf: `tickets: [${schluessel.join(', ')}]${kommentar}`, anhang: [], neu: schluessel };
    }
    // Blockliste: nur gleich eingerückte, einfache Einträge.
    const einzug = /^([ \t]*)-/.exec(folge[0] ?? '')?.[1];
    if (einzug === undefined || (ohneWert[1] ?? '') !== '') return null;
    /** @type {string[]} */
    const bestand = [];
    for (const zeile of folge) {
      const eintrag = /^([ \t]*)-[ \t]+(.*)$/.exec(zeile);
      const teile = eintrag === null || eintrag[1] !== einzug ? null : wertUndKommentar(eintrag[2] ?? '');
      if (teile === null) return null;
      bestand.push(skalarLesen(teile.wert));
    }
    const neu = fehlende(bestand, schluessel);
    return { kopf: null, anhang: neu.map((s) => `${einzug}- ${s}`), neu };
  }
  if (folge.length > 0 || /^[{|>&*!]/.test(text)) return null;
  const teile = wertUndKommentar(text);
  if (teile === null) return null;
  const bestand = skalarLesen(teile.wert)
    .split(',')
    .map((w) => w.trim())
    .filter((w) => w !== '');
  const neu = fehlende(bestand, schluessel);
  return { kopf: `tickets: ${wertSchreiben([...bestand, ...neu])}${teile.kommentar}`, anhang: [], neu };
}

/**
 * Ergänzt fehlende Schlüssel im Frontmatter-Feld `tickets`. Jede andere Zeile bleibt Byte für Byte stehen, auch BOM und der
 * Zeilenumbruch je Zeile; eine neue Zeile bekommt den Umbruch ihrer Nachbarzeile.
 * @param {string} inhalt
 * @param {string[]} schluessel geprüfte Ticketschlüssel
 * @returns {{ inhalt: string, neu: string[] } | null} `neu: []` = alle stehen schon dort; `null` = Frontmatter oder Feld in
 *   einer Schreibweise, die sich nicht sicher ergänzen lässt
 */
export function ticketsEintragen(inhalt, schluessel) {
  const datei = zerlegen(inhalt);
  const { zeilen } = datei;
  const feld = `tickets: [${schluessel.join(', ')}]`;

  const ende = zaunEnde(zeilen);
  if (ende === null) return null;
  if (ende < 0) {
    datei.einfuegen(0, ['---', feld, '---'], 0);
    return { inhalt: datei.fertig(), neu: schluessel };
  }
  const start = feldStelle(zeilen, ende, 'tickets');
  if (start === null) return null;
  if (start < 0) {
    datei.einfuegen(ende, [feld], ende - 1);
    return { inhalt: datei.fertig(), neu: schluessel };
  }
  const { folge, letzte } = feldFolge(zeilen, start, ende);
  const aenderung = ticketsErgaenzen(SCHLUESSEL_ZEILE.exec(zeilen[start] ?? '')?.[2] ?? '', folge, schluessel);
  if (aenderung === null) return null;
  if (aenderung.neu.length === 0) return { inhalt, neu: [] };
  datei.einfuegen(letzte + 1, aenderung.anhang, letzte);
  if (aenderung.kopf !== null) zeilen[start] = aenderung.kopf;
  return { inhalt: datei.fertig(), neu: aenderung.neu };
}

/**
 * Ob sich eine Datei vom Stand `sha` nur durch Schlüssel unterscheidet, die `ticketsEintragen` ergänzt hat: ohne die letzten
 * Schlüssel muss genau der Blob von damals herauskommen. Eine Schreibweise, die hier fehlt (etwa mehrere Leerzeichen), gilt
 * als Änderung von Hand.
 * @param {string} inhalt
 * @param {string[]} schluessel
 * @param {string | null} sha
 */
export function nurTicketsErgaenzt(inhalt, schluessel, sha) {
  return schluessel.some((_, i) => {
    const neu = schluessel.slice(i);
    const liste = neu.join(', ');
    // Kopfzeile: was vor den neuen Schlüsseln stand (`bestand`) und der Kommentar dahinter, in jeder üblichen Schreibweise.
    const [zeile = '', bestand = '', rest = ''] = new RegExp(`^tickets: \\[(.*?)(?:, )?${liste}\\](.*)$`, 'm').exec(inhalt) ?? [];
    const werte = bestand === '' ? ['', ' []', ' [ ]', ' null', ' ~'] : [`[${bestand}]`, `[${bestand} ]`, `[${bestand},]`, bestand, `"${bestand}"`, `'${bestand}'`].map((w) => ` ${w}`);
    return [
      ...(zeile === '' ? [] : werte.map((wert) => inhalt.replace(zeile, () => `tickets:${wert}${rest}`))),
      inhalt.replace(new RegExp(`^---(\r\n|\r|\n)tickets: \\[${liste}\\]\\1---\\1`), ''),
      inhalt.replace(new RegExp(`^tickets: \\[${liste}\\](\r\n|\r|\n)`, 'm'), ''),
      inhalt.replace(new RegExp(`^[ \\t]*- (${neu.join('|')})(\r\n|\r|\n)`, 'gm'), ''),
    ].some((davor) => blobSha(davor) === sha);
  });
}

/**
 * Die Ticketschlüssel aus dem Frontmatter-Feld `tickets`, in jeder Schreibweise (Liste, Blockliste, einzelner Wert), durch
 * „, “ getrennt; `null`, wenn keiner dasteht. Was nicht wie ein Schlüssel aussieht, fehlt. Zu viele: ganze Schlüssel, dann `…`.
 * @param {string | undefined} roh Originalzeilen des Felds (`frontmatterLesen(…).roh.tickets`)
 * @returns {string | null}
 */
export function ticketsAusRepo(roh) {
  const werte = (roh ?? '')
    .replace(/^tickets:/, '')
    .split('\n')
    .flatMap((zeile) => zeile.replace(/^\s*-(?=\s)/, '').replace(/(^|\s)#.*$/, '').split(/[,[\]"']/))
    .map((wert) => wert.trim().toUpperCase());
  const schluessel = [...new Set(werte.filter((wert) => TICKET_SCHLUESSEL.test(wert)))];
  const ganz = schluessel.join(', ');
  if (ganz.length <= MAX_TICKETS) return ganz || null;
  return `${ganz.slice(0, ganz.lastIndexOf(', ', MAX_TICKETS - 3))}, …`;
}

/**
 * Der Blob-SHA der Datei ohne die Felder `tickets` und `updated`: woran ein Konflikt seinen Stand wiedererkennt. Trägt jemand
 * nur ein Ticket ein, ist es derselbe Konflikt. Ohne die beiden Felder ist es der SHA der Datei.
 * @param {string} inhalt
 */
function konfliktStand(inhalt) {
  const { bom, zeilen, umbrueche } = zerlegen(inhalt);
  const ende = zaunEnde(zeilen) ?? -1;
  const weg = new Set();
  for (const feld of ['tickets', 'updated']) {
    const start = feldStelle(zeilen, ende, feld) ?? -1;
    if (start < 0) continue;
    for (let i = start; i <= feldFolge(zeilen, start, ende).letzte; i += 1) weg.add(i);
  }
  return blobSha(bom + zeilen.map((z, i) => (weg.has(i) ? '' : z + (umbrueche[i] ?? ''))).join(''));
}

/**
 * Die Schlüssel erledigter Aufträge „Ticket erzeugen“ je Idee, ältester zuerst. Die API liefert jüngste zuerst.
 * @param {Auftrag[]} auftraege
 */
function ticketsJeIdee(auftraege) {
  /** @type {Map<string, string[]>} */
  const je = new Map();
  for (const a of [...auftraege].reverse()) {
    if (a.faehigkeit !== 'ticket' || typeof a.schluessel !== 'string' || !TICKET_SCHLUESSEL.test(a.schluessel)) continue;
    const liste = je.get(a.vorgang_id) ?? [];
    if (!liste.includes(a.schluessel)) je.set(a.vorgang_id, [...liste, a.schluessel]);
  }
  return je;
}

/**
 * Der Stand der Tickets aus der Sammelabfrage von Jira (volle Antwort). Was Jira nicht kennt oder dem Zugang nicht zeigt, lässt
 * die Abfrage weg: `status: null`. Meldet sie Teilfehler, ist das nicht zu unterscheiden, dann fehlt es auch hier.
 * Kein einziges Ticket gilt als Störung: so antwortet Jira einem Zugang ohne Rechte.
 * @param {unknown} antwort
 * @param {string[]} gefragt
 * @returns {{ gefragt: string[], gelesen: { schluessel: string, status: string | null, fertig: boolean }[], gestoert: boolean }}
 */
export function ticketstatusAus(antwort, gefragt) {
  const { statusCode, body } = /** @type {{ statusCode?: unknown, body?: { issues?: unknown, issueErrors?: unknown } | null }} */ (antwort ?? {});
  const issues = statusCode === 200 && Array.isArray(body?.issues) ? body.issues : [];
  /** @type {Map<string, { schluessel: string, status: string | null, fertig: boolean }>} */
  const gelesen = new Map();
  for (const issue of issues) {
    const { key, fields } = /** @type {{ key?: unknown, fields?: { status?: { name?: unknown, statusCategory?: { key?: unknown } } } }} */ (issue ?? {});
    const name = kuerzen(einzeilig(fields?.status?.name), 100);
    if (typeof key === 'string' && gefragt.includes(key) && name !== '') {
      gelesen.set(key, { schluessel: key, status: name, fertig: fields?.status?.statusCategory?.key === 'done' });
    }
  }
  if (gelesen.size === 0) return { gefragt, gelesen: [], gestoert: true };
  if (!Array.isArray(body?.issueErrors) || body.issueErrors.length === 0) {
    for (const schluessel of gefragt) {
      if (!gelesen.has(schluessel)) gelesen.set(schluessel, { schluessel, status: null, fertig: false });
    }
  }
  return { gefragt, gelesen: [...gelesen.values()], gestoert: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rückmeldung: was die Views aus dem Cockpit brauchen

/** Wie weit `entschieden_am` jünger sein muss als der letzte Eintrag einer vollen Liste, um als zurückgenommen zu gelten. */
const SPIELRAUM_MS = 60_000;

/**
 * Der Link je Idee aus den erledigten Aufträgen „Ticket erzeugen“. Die API liefert jüngste zuerst.
 * @param {Auftrag[]} auftraege
 */
function linksJeIdee(auftraege) {
  /** @type {Map<string, string>} */
  const je = new Map();
  for (const a of auftraege) {
    // Wie die CHECK-Regel `idee_ticket_url_form`.
    if (a.faehigkeit !== 'ticket' || typeof a.url !== 'string' || !a.url.startsWith('https://') || a.url.length > 2000) continue;
    if (!je.has(a.vorgang_id)) je.set(a.vorgang_id, a.url);
  }
  return je;
}

/**
 * Entscheidung und Link, wie sie in der Zeile stehen sollen.
 * @param {Partial<Eingabe>} eingabe
 * @returns {(zeile: IdeeZeile | undefined, id: string) => Rueckmeldung}
 */
function rueckmeldungAus(eingabe) {
  const liste = eingabe.entscheidungen ?? [];
  const geltend = new Map();
  for (const e of liste) {
    if (!geltend.has(e.id)) geltend.set(e.id, e);
  }
  // Volle Liste (Grenze der API): nur was jünger ist als ihr letzter Eintrag, fehlt sicher wegen Rücknahme.
  const grenze = liste.length < MAX_ENTSCHEIDUNGEN ? null : Date.parse(liste[liste.length - 1]?.am ?? '') + SPIELRAUM_MS;
  const links = linksJeIdee(eingabe.auftraege ?? []);
  return (zeile, id) => {
    const e = geltend.get(id);
    let entscheidung = zeile?.entscheidung ?? null;
    let entschieden_am = zeile?.entschieden_am ?? null;
    if (e !== undefined) {
      // Ein Wert, den das Manifest nicht mehr kennt, zählt nicht.
      const bekannt = ENTSCHEIDBAR.includes(e.wert);
      entscheidung = bekannt ? e.wert : null;
      entschieden_am = bekannt ? e.am : null;
    } else if (entschieden_am !== null && (grenze === null || Date.parse(entschieden_am) > grenze)) {
      entscheidung = null;
      entschieden_am = null;
    }
    return { id, entscheidung, entschieden_am, ticket_url: links.get(id) ?? zeile?.ticket_url ?? null };
  };
}

/**
 * @param {IdeeZeile | undefined} zeile
 * @param {Rueckmeldung} soll
 */
function rueckmeldungGleich(zeile, soll) {
  const am = zeile?.entschieden_am ?? null;
  return (
    (zeile?.entscheidung ?? null) === soll.entscheidung &&
    (zeile?.ticket_url ?? null) === soll.ticket_url &&
    (am === null || soll.entschieden_am === null ? am === soll.entschieden_am : Date.parse(am) === Date.parse(soll.entschieden_am))
  );
}

/**
 * Vorhandene Zeilen (auch gelöschte) bekommen eine Rückmeldung; eine neue Zeile gibt es dafür noch nicht, dort trägt der
 * Upsert die Werte.
 * @param {Plan} plan
 * @param {Partial<Eingabe>} eingabe
 */
function rueckmelden(plan, eingabe) {
  const soll = rueckmeldungAus(eingabe);
  const vorhanden = new Set();
  for (const zeile of eingabe.ideen ?? []) {
    vorhanden.add(zeile.id);
    const neu = soll(zeile, zeile.id);
    if (!rueckmeldungGleich(zeile, neu)) plan.rueckmeldungen.push(neu);
  }
  for (const upsert of plan.upserts) {
    if (vorhanden.has(upsert.id)) continue;
    const neu = soll(undefined, upsert.id);
    if (!rueckmeldungGleich(undefined, neu)) Object.assign(upsert, neu);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Rumpf: Beschreibung und Abschnitt `## Verlauf`

const VERLAUF_KOPF = /^## Verlauf[ \t]*$/;
const ABSCHNITT_KOPF = /^## /;
/** Zeilen, die im Text eines Menschen nicht am Zeilenanfang stehen dürfen: Überschriften, Trenner, Verlaufseinträge. */
// Führende Backslashes zählen mit: so bekommt auch ein selbst geschriebenes `\#` einen zweiten und bleibt beim Lesen stehen.
const HEIKEL = /^\\*\s*(#|---|\.\.\.|- \d{4}-)/;

/**
 * Text eines Menschen für den Rumpf: heikle Zeilen bekommen einen Backslash, damit sie weder Frontmatter noch Abschnitte
 * noch Verlaufseinträge vortäuschen.
 * @param {string} text
 */
function rumpfMaskieren(text) {
  return text
    .split('\n')
    .map((z) => (HEIKEL.test(z) ? `\\${z}` : z))
    .join('\n');
}

/** @param {string} text */
function rumpfDemaskieren(text) {
  return text
    .split('\n')
    .map((z) => (z.startsWith('\\') && HEIKEL.test(z.slice(1)) ? z.slice(1) : z))
    .join('\n');
}

/**
 * Überschrift und Ende (erste Zeile danach) des Abschnitts `## Verlauf`; `start: -1`, wenn er fehlt.
 * @param {string[]} zeilen
 */
function verlaufGrenzen(zeilen) {
  const start = zeilen.findIndex((z) => VERLAUF_KOPF.test(z));
  if (start < 0) return { start, ende: start };
  const ende = zeilen.findIndex((z, i) => i > start && ABSCHNITT_KOPF.test(z));
  return { start, ende: ende < 0 ? zeilen.length : ende };
}

/**
 * Teilt den Rumpf in Beschreibung (alles außer dem Verlauf) und Verlauf (Inhalt des Abschnitts, ohne Überschrift).
 * @param {string} rumpf
 */
function rumpfTeilen(rumpf) {
  const zeilen = rumpf.split('\n');
  const { start, ende } = verlaufGrenzen(zeilen);
  if (start < 0) return { beschreibung: rumpf, verlauf: null };
  const beschreibung = [...zeilen.slice(0, start), ...zeilen.slice(ende)].join('\n');
  return { beschreibung, verlauf: zeilen.slice(start + 1, ende).join('\n') };
}

/**
 * Die Beschreibung für die Zeile: der Anfang bleibt.
 * @param {string} text
 */
function anfang(text) {
  return kuerzen(text.trim(), MAX_TEXT) || null;
}

/**
 * Der Verlauf für die Zeile: das Ende bleibt. Fällt der Schnitt mitten in ein Surrogat-Paar, entfällt die übrige Hälfte: die
 * Datenbank lehnt sie ab.
 * @param {string} text
 * @returns {string | null}
 */
function kappen(text) {
  const t = text.trim();
  if (t === '') return null;
  return t.length <= MAX_TEXT ? t : '…' + t.slice(t.length - MAX_TEXT + 1).replace(/^[\udc00-\udfff]/, '');
}

/**
 * Der Eintrag, an dem der Abgleich eine übernommene Entscheidung erkennt (Zeitpunkt und Wert), plus die Begründung als
 * eingerücktes Zitat — keine Zeile der Begründung beginnt am Zeilenanfang.
 * @param {Entscheidung} e
 */
function verlaufEintrag(e) {
  const kopf = `- ${e.am} · Entscheidung: ${e.wert} · ${einzeilig(e.von) || 'unbekannt'}`;
  const begruendung = mehrzeilig(e.begruendung).trim();
  if (begruendung === '') return kopf;
  return [kopf, ...begruendung.split('\n').map((z) => `  > ${z.replace(/\t/g, '  ')}`.trimEnd())].join('\n');
}

const VERLAUF_ENTSCHEIDUNG = /^- (\d{4}-\d{2}-\d{2}T[0-9:.]+Z) · Entscheidung(?:: ([a-z_]+)| zurückgenommen)(?: · .*)?$/;

/**
 * Die Zeilen `- <am> · Entscheidung: <wert> …` und `- <am> · Entscheidung zurückgenommen` im Abschnitt `## Verlauf`.
 * @param {string | null} verlauf
 * @returns {{ am: string, wert: string | null }[]} `wert: null` = zurückgenommen
 */
function entscheidungsEintraege(verlauf) {
  return (verlauf ?? '').split('\n').flatMap((zeile) => {
    const t = VERLAUF_ENTSCHEIDUNG.exec(zeile);
    return t === null ? [] : [{ am: t[1] ?? '', wert: t[2] ?? null }];
  });
}

/**
 * Der Stand, den das Repo zuletzt übernommen hat: der letzte Eintrag im (ungekürzten) Abschnitt `## Verlauf`; `null`, wenn es
 * keinen gibt.
 * @param {string | null} verlauf
 */
function letzteEntscheidung(verlauf) {
  return entscheidungsEintraege(verlauf).at(-1) ?? null;
}

/**
 * Ob die Datei die geltende Entscheidung `e` neu trägt: als letzten Eintrag, den die gespeicherte Zeile noch nicht hat. Gilt
 * sie nur wieder, weil eine spätere zurückgenommen wurde, ist sie nicht neu.
 * @param {IdeeZeile | undefined} alt
 * @param {string | null} verlauf ungekürzt, aus der Datei
 * @param {Entscheidung} e
 */
function neuEntschieden(alt, verlauf, e) {
  /** @param {{ am: string, wert: string | null } | null | undefined} eintrag */
  const istE = (eintrag) => eintrag?.am === e.am && eintrag.wert === e.wert;
  const [davor, zuletzt, letzte] = [-3, -2, -1].map((i) => entscheidungsEintraege(verlauf).at(i));
  const giltWieder = zuletzt?.wert === null && davor !== undefined && davor.wert !== null && davor.am > e.am;
  if (!istE(letzte) || giltWieder) return false;
  const bisher = alt?.verlauf ?? null;
  const gespeichert = letzteEntscheidung(bisher);
  if (gespeichert !== null || !bisher?.startsWith('…')) return !istE(gespeichert);
  // Gekappt und kein Eintrag mehr zu sehen: neu ist sie nur, wenn die Zeile genau den Verlauf davor trägt.
  const text = `\n${verlauf ?? ''}`;
  return kappen(text.slice(0, text.lastIndexOf(`\n- ${e.am} · Entscheidung: ${e.wert}`))) === bisher.trimEnd();
}

/**
 * Ob die Datei etwas hat, das nur zeilengenaues Ändern erhält: irgendwo CR, im Frontmatter BOM, Leer- oder Kommentarzeile.
 * @param {string} inhalt
 */
function vonHand(inhalt) {
  if (inhalt.includes('\r')) return true;
  const datei = zerlegen(inhalt);
  const ende = zaunEnde(datei.zeilen) ?? -1;
  if (ende < 0) return false;
  return (
    datei.bom !== '' ||
    datei.zeilen.slice(1, ende).some((z) => z.trim() === '' || z.trim().startsWith('#'))
  );
}

/**
 * Hängt einen Eintrag an den Abschnitt `## Verlauf` an (legt ihn am Ende an, wenn er fehlt), mit dem Umbruch der Nachbarzeile.
 * @param {string} inhalt Datei mit Frontmatter
 * @param {string} eintrag
 * @param {boolean} schonend von Hand geschriebene Datei: auch die Leerzeilen am Ende bleiben
 */
function verlaufAnhaengen(inhalt, eintrag, schonend) {
  const datei = zerlegen(inhalt);
  const zaun = zaunEnde(datei.zeilen) ?? 0;
  const umbruch = datei.umbrueche[zaun] ?? datei.umbrueche[zaun - 1] ?? '\n';
  const kopf = datei.bom + datei.zeilen.slice(0, zaun + 1).map((z, i) => z + (datei.umbrueche[i] ?? umbruch)).join('');
  const roh = inhalt.slice(kopf.length);
  const rumpf = zerlegen(roh, umbruch);
  const { start, ende } = verlaufGrenzen(rumpf.zeilen);
  const neue = eintrag.split('\n');
  if (start < 0) {
    const nl = rumpf.umbrueche.at(-1) ?? umbruch;
    let davor = roh.replace(/[\r\n]+$/, '');
    let abstand = nl + nl;
    // Schonend kommt nur dazu, was zu einer Leerzeile vor der Überschrift fehlt.
    if (schonend) {
      const umbrueche = roh.slice(davor.length).match(/\r\n|\r|\n/g)?.length ?? 0;
      abstand = nl.repeat(davor === '' ? 1 : Math.max(0, 2 - umbrueche));
      davor = roh;
    }
    return `${kopf}${davor}${abstand}## Verlauf${nl}${nl}${neue.join(nl)}${nl}`;
  }
  let letzte = ende - 1;
  while (letzte > start && (rumpf.zeilen[letzte] ?? '').trim() === '') letzte -= 1;
  rumpf.einfuegen(letzte + 1, letzte === start ? ['', ...neue] : neue, letzte);
  return kopf + rumpf.fertig();
}

// ---------------------------------------------------------------------------------------------------------------------
// Datei → Zeile

/**
 * @param {FrontmatterWert | undefined} wert
 * @returns {string | undefined}
 */
function text(wert) {
  if (wert === undefined) return undefined;
  return Array.isArray(wert) ? wert.join(', ') : wert;
}

/** @param {string} pfad */
function dateiname(pfad) {
  return pfad.replace(/^.*\//, '').replace(/\.md$/, '');
}

/**
 * Die Zeile in `wissen.idee`, wie sie zu einer Datei gehört.
 * @param {RepoDatei} datei
 * @param {string} id
 * @param {IdeeZeile | undefined} zeile die bisherige Zeile (Ersteller, Konfliktmarke)
 * @param {string | null} konto Ersteller aus einer Erfassung, wenn die Zeile ihn noch nicht kennt
 * @returns {IdeeZeile}
 */
function zeileAusDatei(datei, id, zeile, konto) {
  const { daten, rumpf, roh } = frontmatterLesen(datei.inhalt);
  const teil = rumpfTeilen(rumpf);
  const summary = text(daten.summary);
  const sha = datei.sha.toLowerCase();
  return {
    id,
    pfad: datei.pfad,
    titel: ideeTitel(text(daten.title)) || ideeTitel(dateiname(datei.pfad)) || id,
    beschreibung: anfang(rumpfDemaskieren(mehrzeilig(teil.beschreibung))) ?? (summary === undefined ? null : anfang(mehrzeilig(summary))),
    bereich: bereichAusRepo(text(daten.area)),
    status: statusNachCockpit(text(daten.status)) ?? 'offen',
    verlauf: teil.verlauf === null ? null : kappen(teil.verlauf),
    erstellt_von_konto: zeile?.erstellt_von_konto ?? konto,
    blob_sha: SHA.test(sha) ? sha : null,
    konflikt: null,
    geloescht_am: null,
    geloescht_von: null,
    tickets: ticketsAusRepo(roh.tickets),
  };
}

/**
 * Dieselbe Datei am selben Pfad wie beim letzten Abgleich: was jetzt anders ist, liest nur der Abgleich anders.
 * @param {IdeeZeile} alt
 * @param {IdeeZeile} neu
 */
function ungeaendert(alt, neu) {
  return alt.geloescht_am === null && alt.blob_sha !== null && alt.blob_sha === neu.blob_sha && alt.pfad === neu.pfad;
}

/**
 * @param {IdeeZeile} a
 * @param {IdeeZeile} b
 */
function zeileGleich(a, b) {
  /** @type {(keyof IdeeZeile)[]} */
  const felder = ['id', 'pfad', 'titel', 'beschreibung', 'bereich', 'status', 'verlauf', 'erstellt_von_konto', 'blob_sha', 'konflikt', 'geloescht_am', 'geloescht_von', 'tickets'];
  return felder.every((f) => (a[f] ?? null) === (b[f] ?? null) || (f === 'geloescht_am' && a[f] !== null && b[f] !== null));
}

// ---------------------------------------------------------------------------------------------------------------------
// Meldungen

/**
 * @param {string} art Kennung der Ereignisart im Manifest
 * @param {{ id: string, titel: string }} idee
 * @param {{ stand?: string, betrifft?: string }} [weiter] `stand` unterscheidet Meldungen derselben Art zu derselben Idee
 * @returns {Ereignis}
 */
function ereignis(art, { id, titel }, { stand, betrifft } = {}) {
  return {
    idee: id,
    schluessel: [art, id, ...(stand === undefined ? [] : [stand])].join(':'),
    rumpf: { schluessel: `${MODUL}.${art}`, ...(betrifft === undefined ? {} : { betrifft }), daten: { titel: ereignisTitel(titel), idee: id } },
  };
}

/**
 * Wartet der Schreib-Branch zu lange auf seine Übernahme? Eine Meldung je Stand des Branches (`speichern-haengt:<Commit>`).
 * @param {unknown} commit `commit` aus der Antwort von Forgejo auf `GET …/branches/<name>`
 * @param {string} jetzt
 * @returns {{ meldung: Meldung | null, hinweis: string | null }}
 */
export function branchHaengt(commit, jetzt) {
  const { id, timestamp } = /** @type {{ id?: unknown, timestamp?: unknown }} */ (commit ?? {});
  // Nur mit Zeitzone: ohne sie läse `Date.parse` die Zeit in der Zone des Servers.
  const seit = typeof timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(timestamp) ? Date.parse(timestamp) : NaN;
  if (typeof id !== 'string' || !SHA.test(id) || Number.isNaN(seit)) {
    return { meldung: null, hinweis: 'letzter Commit des Schreib-Branches nicht lesbar, ob er zu lange steht, bleibt offen' };
  }
  if (Date.parse(jetzt) - seit <= BRANCH_FRIST_MS) return { meldung: null, hinweis: null };
  const titel = 'Änderungen warten seit über 30 Minuten im Repo auf die Übernahme';
  return { meldung: { schluessel: `speichern-haengt:${id}`, rumpf: { schluessel: `${MODUL}.speichern-haengt`, daten: { titel } } }, hinweis: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Planen

/**
 * @param {string} titel
 * @param {string} betreff
 * @param {string} warum
 */
function nachricht(titel, betreff, warum) {
  const zitat = `„${kuerzen(einzeilig(titel), 60)}“`;
  return `wissen(ideen): ${betreff.replace('%t', () => zitat)}\n\nWarum: ${warum}`;
}

/**
 * Die Nummern der Erfassung, aus der eine Datei entstand (`cockpit_erfassung`, `source`).
 * @param {Record<string, FrontmatterWert>} daten
 */
function erfassungsNummern(daten) {
  const quelle = /^cockpit:erfassung-(\d+)$/.exec(text(daten.source)?.trim() ?? '')?.[1];
  return [text(daten.cockpit_erfassung)?.trim(), quelle].filter((nr) => nr !== undefined);
}

/**
 * Das Frontmatter einer neuen Datei.
 * @param {Format} format
 * @param {{ titel: string, beschreibung: string, bereich: string, id: string, erfassung: string, tag: string }} idee
 * @returns {Record<string, FrontmatterWert>}
 */
function neueFelder(format, { titel, beschreibung, bereich, id, erfassung, tag }) {
  const summary = kuerzen(einzeilig(beschreibung), 200) || titel;
  const kopf = { title: titel, type: 'idea', status: 'open' };
  const zeiten = { created: tag, updated: tag };
  if (format !== 'wissensbasis') return { ...kopf, area: bereich, summary, ...zeiten, cockpit_id: id, cockpit_erfassung: erfassung };
  return {
    ...kopf,
    area: 'unsortiert',
    summary,
    ...(bereich === 'sonstiges' ? {} : { tags: [bereich] }),
    ...zeiten,
    source: `cockpit:erfassung-${erfassung}`,
  };
}

/**
 * @param {Partial<Eingabe>} eingabe
 * @returns {Plan}
 */
export function planen(eingabe) {
  const jetzt = eingabe.jetzt ?? new Date().toISOString();
  const format = eingabe.format ?? 'standard';
  const schreibweg = eingabe.schreibweg ?? 'direkt';
  /** @param {Commit} commit @returns {boolean} ob der Stand mit diesem Lauf auf dem Hauptzweig ist */
  const schreiben = (commit) => {
    if (schreibweg !== 'gesperrt') plan.commits.push(commit);
    return schreibweg === 'direkt';
  };
  const ideen = eingabe.ideen ?? [];
  const erfassungen = [...(eingabe.erfassungen ?? [])].sort((a, b) => Number(a.id) - Number(b.id));
  /** @type {string[]} */
  const hinweise = [];
  const dateien = (eingabe.repoDateien ?? [])
    .filter((d) => {
      if (!PFAD.test(d.pfad)) return false;
      // Wie die CHECK-Regel `idee_pfad_form`: längere Pfade ließen sich nicht speichern.
      if (d.pfad.length > MAX_PFAD) hinweise.push(`${d.pfad.slice(0, 60)}… übergangen: Pfad länger als ${String(MAX_PFAD)} Zeichen`);
      return d.pfad.length <= MAX_PFAD;
    })
    .sort((a, b) => (a.pfad < b.pfad ? -1 : a.pfad > b.pfad ? 1 : 0));

  /** @type {Plan} */
  const plan = { upserts: [], commits: [], quittungen: [], ereignisse: [], konflikte: [], rueckmeldungen: [], hinweise };
  // Nur lebende Zeilen halten ihren Pfad: eine neue Datei am Pfad einer gelöschten Idee ist eine neue Idee (ohne deren
  // Entscheidungen). Wiederbelebt wird eine gelöschte Zeile nur über ihre `cockpit_id` (Schritt 1b).
  const zeileNachPfad = new Map(ideen.filter((z) => z.geloescht_am === null).map((z) => [z.pfad, z]));
  // Erster Lauf gegen ein bestehendes Repo: keine Meldung je Datei (Erfassungen melden weiter).
  const ersterLauf = ideen.length === 0;
  const zeileNachId = new Map(ideen.map((z) => [z.id, z]));
  const entscheidungNachId = new Map();
  for (const e of eingabe.entscheidungen ?? []) {
    if (ENTSCHEIDBAR.includes(e.wert) && !entscheidungNachId.has(e.id)) entscheidungNachId.set(e.id, e);
  }
  const offeneErfassung = new Map(erfassungen.map((e) => [e.id, e]));

  // 1. Kennungen der Dateien: Zeile am Pfad, dann freie cockpit_id, dann aus dem Dateinamen.
  /** @type {Map<string, string>} */
  const idNachPfad = new Map();
  const vergeben = new Set();
  for (const d of dateien) {
    const z = zeileNachPfad.get(d.pfad);
    if (z !== undefined) {
      idNachPfad.set(d.pfad, z.id);
      vergeben.add(z.id);
    }
  }
  for (const d of dateien) {
    if (idNachPfad.has(d.pfad)) continue;
    const wunsch = text(frontmatterLesen(d.inhalt).daten.cockpit_id)?.trim() ?? '';
    if (KENNUNG.test(wunsch) && wunsch !== 'erfassen' && !vergeben.has(wunsch)) {
      idNachPfad.set(d.pfad, wunsch);
      vergeben.add(wunsch);
    }
  }
  for (const d of dateien) {
    if (idNachPfad.has(d.pfad)) continue;
    const id = eindeutig(slug(dateiname(d.pfad)), (k) => vergeben.has(k) || zeileNachId.has(k));
    idNachPfad.set(d.pfad, id);
    vergeben.add(id);
  }

  // Kein gültiges UTF-8: Kennung bleibt vergeben (die Zeile gilt nicht als verschwunden), sonst passiert nichts.
  const unlesbar = new Set(dateien.filter((d) => d.unlesbar === true).map((d) => d.pfad));
  for (const pfad of unlesbar) hinweise.push(`${pfad}: kein gültiges UTF-8, Datei bleibt unangetastet`);

  // 2. Erfassungen: schon im Repo (cockpit_erfassung oder source) → nur quittieren; sonst neue Datei.
  const erfassungImRepo = new Map();
  for (const d of dateien) {
    for (const nr of erfassungsNummern(frontmatterLesen(d.inhalt).daten)) {
      if (offeneErfassung.has(nr)) erfassungImRepo.set(nr, d.pfad);
    }
  }
  const pfadeKlein = new Set([...dateien.map((d) => d.pfad), ...ideen.map((z) => z.pfad)].map((p) => p.toLowerCase()));
  /** @type {Map<string, string>} Ersteller je Pfad aus offenen Erfassungen */
  const kontoNachPfad = new Map();
  for (const e of erfassungen) {
    const imRepo = erfassungImRepo.get(e.id);
    if (imRepo !== undefined) {
      if (unlesbar.has(imRepo)) continue;
      const id = idNachPfad.get(imRepo) ?? '';
      kontoNachPfad.set(imRepo, e.von.id);
      plan.quittungen.push({ idee: id, erfassung: e.id, vorgang_id: id });
      continue;
    }
    const id = eindeutig(slug(einzeilig(e.werte.titel)), (k) => vergeben.has(k) || zeileNachId.has(k) || pfadeKlein.has(`ideen/${k}.md`));
    vergeben.add(id);
    const pfad = `${ORDNER}/${id}.md`;
    pfadeKlein.add(pfad);
    const titel = ideeTitel(e.werte.titel) || id;
    const beschreibung = Array.from(mehrzeilig(e.werte.beschreibung).trim()).slice(0, MAX_TEXT).join('');
    const inhalt = frontmatterSchreiben(
      neueFelder(format, { titel, beschreibung, bereich: bereichAusErfassung(e.werte.bereich), id, erfassung: e.id, tag: datum(jetzt) }),
      beschreibung === '' ? '' : `\n${rumpfMaskieren(beschreibung)}\n`,
    );
    const neu = { pfad, sha: blobSha(inhalt), inhalt };
    const imHauptzweig = schreiben({
      idee: id,
      pfad,
      inhalt,
      sha: null,
      neuer_sha: neu.sha,
      nachricht: nachricht(titel, 'Idee %t aus dem Cockpit übernommen', `Im Cockpit erfasst (Erfassung ${e.id}); der Abgleich legt jede Erfassung als Datei an, damit sie im Repo weitergeführt wird.`),
    });
    if (!imHauptzweig) continue;
    plan.upserts.push(zeileAusDatei(neu, id, undefined, e.von.id));
    plan.quittungen.push({ idee: id, erfassung: e.id, vorgang_id: id });
    plan.ereignisse.push(ereignis('idee-neu', { id, titel }));
  }

  // 3. Jede Datei: geltende Entscheidung (oder ihre Rücknahme) schreiben, Konflikt melden oder die Zeile nachziehen.
  // Ist die Liste der Entscheidungen voll (Grenze der API), fehlt eine nicht sicher wegen Rücknahme: dann keine Rücknahme.
  const listeVollstaendig = (eingabe.entscheidungen ?? []).length < MAX_ENTSCHEIDUNGEN;
  const tickets = ticketsJeIdee(eingabe.auftraege ?? []);
  for (const d of dateien) {
    if (unlesbar.has(d.pfad)) continue;
    const id = idNachPfad.get(d.pfad) ?? '';
    const alt = zeileNachId.get(id);
    const ausRepo = zeileAusDatei(d, id, alt, kontoNachPfad.get(d.pfad) ?? null);
    const e = entscheidungNachId.get(id);
    // Ungekürzt: in der Datenbank steht der Verlauf auf 10.000 Zeichen gekappt, die Datei ist maßgeblich.
    const verlauf = rumpfTeilen(frontmatterLesen(d.inhalt).rumpf).verlauf;
    const letzte = letzteEntscheidung(verlauf);
    /** @type {{ ziel: string, eintraege: string[], e: Entscheidung | null, zurueck: boolean, marke: string } | null} */
    let aktion = null;
    // `erledigt` von Hand geht jeder Entscheidung vor (wie in der Modul-View): nie überschreiben, kein Konflikt. Der Agent selbst
    // schreibt nur `done`; `superseded` und `archived` sind immer von Hand.
    const vomAgenten = letzte?.wert === 'erledigt' && frontmatterLesen(d.inhalt).daten.status === 'done';
    if (ausRepo.status !== 'erledigt' || vomAgenten) {
      const zurueckEintrag = `- ${jetzt} · Entscheidung zurückgenommen`;
      if (e !== undefined && !(letzte !== null && letzte.am === e.am && letzte.wert === e.wert)) {
        // Ist der zuletzt übernommene Stand jünger als die geltende Entscheidung, wurde er im Cockpit zurückgenommen.
        const zurueck = letzte !== null && letzte.wert !== null && letzte.am > e.am;
        aktion = { ziel: e.wert, eintraege: zurueck ? [zurueckEintrag, verlaufEintrag(e)] : [verlaufEintrag(e)], e, zurueck, marke: `${e.am}|${e.wert}` };
      } else if (e === undefined && letzte !== null && letzte.wert !== null && listeVollstaendig) {
        const ziel = letzte.wert === 'erledigt' && ausRepo.tickets ? 'geplant' : 'offen';
        aktion = { ziel, eintraege: [zurueckEintrag], e: null, zurueck: true, marke: `zurueck|${letzte.am}` };
      }
    }
    const unveraendert = alt !== undefined && alt.blob_sha !== null && alt.blob_sha === ausRepo.blob_sha && alt.geloescht_am === null;

    const schluessel = tickets.get(id);
    const ersteller = ausRepo.erstellt_von_konto;
    const zurueckMelden = () => {
      if (ersteller === null || e === undefined) return;
      plan.ereignisse.push(ereignis('idee-zurueck', ausRepo, { stand: e.am, betrifft: ersteller }));
    };
    // Über den Branch kam nur, was der Agent schrieb, und im Cockpit gilt schon etwas anderes: erst nachziehen.
    const nurEigenes =
      schreibweg !== 'direkt' && aktion !== null && alt !== undefined && !unveraendert &&
      (eigeneEintraege(alt, ausRepo, verlauf) || (unberuehrt(alt, ausRepo, ausRepo.verlauf, undefined) && nurTicketsErgaenzt(d.inhalt, schluessel ?? [], alt.blob_sha)));
    // Nur die Tickets sind anders, das ist keine Überarbeitung: ebenfalls erst nachziehen, der nächste Lauf schreibt. Ein schon
    // gemeldeter Konflikt bleibt einer.
    const nurTickets = alt !== undefined && (alt.tickets ?? null) !== ausRepo.tickets && unberuehrt(alt, ausRepo, ausRepo.verlauf, undefined);
    if (nurEigenes || (nurTickets && !unveraendert && alt.konflikt === null)) aktion = null;
    /** @param {string} inhalt */
    const mitTickets = (inhalt) => {
      if (schluessel === undefined) return null;
      const ergebnis = ticketsEintragen(inhalt, schluessel);
      if (ergebnis === null) plan.hinweise.push(`${d.pfad}: Feld „tickets“ nicht ergänzt, Schreibweise von Frontmatter oder Feld nicht eindeutig`);
      return ergebnis;
    };

    const gesetzt = aktion !== null && unveraendert ? felderSetzen(d.inhalt, { status: statusNachRepo(aktion.ziel, format) ?? 'open', updated: aktualisiertAm(d.inhalt, jetzt) }) : undefined;
    if (gesetzt === null) {
      plan.hinweise.push(`${d.pfad}: Entscheidung nicht geschrieben, Schreibweise von Frontmatter, „status“ oder „updated“ nicht eindeutig`);
      // Kein Konflikt, denn kein Mensch hat die Datei seither geändert: weiter wie ohne Entscheidung (Tickets, Zeile).
      aktion = null;
    }

    if (aktion !== null && typeof gesetzt === 'string') {
      const entschieden = verlaufAnhaengen(gesetzt, aktion.eintraege.join('\n'), vonHand(d.inhalt));
      const inhalt = mitTickets(entschieden)?.inhalt ?? entschieden;
      const neu = { pfad: d.pfad, sha: blobSha(inhalt), inhalt };
      const ae = aktion.e;
      let betreff;
      let warum;
      if (aktion.zurueck) {
        betreff = '%t Entscheidung zurückgenommen';
        warum = ae === null ? 'Entscheidung im Cockpit zurückgenommen, es gilt keine mehr.' : `Entscheidung im Cockpit zurückgenommen, es gilt wieder „${ENTSCHIEDEN_WORT[ae.wert] ?? ae.wert}“ vom ${datum(ae.am)}.`;
      } else if (ae !== null) {
        betreff = `%t ${ENTSCHIEDEN_WORT[ae.wert] ?? ae.wert}`;
        warum = `Entscheidung im Cockpit von ${einzeilig(ae.von) || 'unbekannt'} am ${datum(ae.am)}, ${ae.begruendung === null ? 'ohne Begründung' : 'Begründung im Verlauf der Datei'}.`;
      } else {
        continue;
      }
      if (schreiben({ idee: id, pfad: d.pfad, inhalt, sha: d.sha, neuer_sha: neu.sha, nachricht: nachricht(ausRepo.titel, betreff, warum) })) {
        // Nur die Entscheidung übertragen ist keine Änderung der Idee; eine Rücknahme braucht wieder einen Menschen.
        plan.upserts.push({ ...zeileAusDatei(neu, id, alt, ersteller), ...(aktion.zurueck ? {} : { still: true }) });
        if (!aktion.zurueck && ae?.wert === 'nicht_ausgereift') zurueckMelden();
        continue;
      }
    } else if (aktion !== null && ausRepo.status !== aktion.ziel) {
      const marke = `${konfliktStand(d.inhalt)}|${aktion.marke}`.slice(0, 200);
      // Bis 0.4.0 stand in der Marke der SHA der ganzen Datei: derselbe Konflikt, still umstellen.
      const gemeldet = [marke, `${ausRepo.blob_sha ?? d.sha}|${aktion.marke}`.slice(0, 200)];
      plan.konflikte.push({ idee: id, pfad: d.pfad, grund: `Datei im Repo geändert, Stand „${aktion.ziel}“ aus dem Cockpit (${aktion.marke}) noch nicht übernommen` });
      if (alt === undefined || alt.konflikt === null || !gemeldet.includes(alt.konflikt)) {
        // Nie eine gelöschte Zeile durchreichen: dann die Zeile aus der Datei, ohne `blob_sha` (gilt weiter als geändert).
        const basis = alt !== undefined && alt.geloescht_am === null ? alt : { ...ausRepo, blob_sha: null };
        // Die Marke allein ist keine Änderung; steht in der Datei Überarbeitetes, ist die Idee wieder eine Aufgabe.
        const still = basis === alt && unberuehrt(alt, ausRepo, ausRepo.verlauf, undefined);
        plan.upserts.push({ ...basis, konflikt: marke, tickets: ausRepo.tickets ?? null, ...(still ? { still } : {}) });
        plan.ereignisse.push(ereignis('konflikt', ausRepo, { stand: marke }));
      } else if (alt.geloescht_am === null && (alt.konflikt !== marke || (alt.tickets ?? null) !== ausRepo.tickets)) {
        plan.upserts.push({ ...alt, konflikt: marke, tickets: ausRepo.tickets ?? null, still: true });
      }
      continue;
    }

    // Nur in eine unveränderte Datei; sonst übernimmt dieser Lauf die Änderung und der nächste trägt ein.
    const eingetragen = aktion === null && unveraendert ? mitTickets(d.inhalt) : null;
    if (eingetragen !== null && eingetragen.neu.length > 0) {
      const neu = { pfad: d.pfad, sha: blobSha(eingetragen.inhalt), inhalt: eingetragen.inhalt };
      const betreff = `%t Ticket ${eingetragen.neu.join(', ')} eingetragen`;
      const warum = 'Im Cockpit wurde zu dieser Idee ein Ticket erzeugt; der Schlüssel steht damit auch im Repo.';
      if (schreiben({ idee: id, pfad: d.pfad, inhalt: neu.inhalt, sha: d.sha, neuer_sha: neu.sha, nachricht: nachricht(ausRepo.titel, betreff, warum) })) {
        plan.upserts.push({ ...zeileAusDatei(neu, id, alt, ersteller), still: true });
        continue;
      }
    }

    if (alt === undefined || !zeileGleich(alt, ausRepo)) {
      // Nachziehen ohne Zutun eines Menschen: dieselbe Datei wird anders gelesen (Update), aufgelöste Konfliktmarke, oder
      // der Commit steht schon im Repo (seine Antwort oder das Speichern ging verloren). Ebenso, wenn nur die Tickets anders sind.
      let still = alt !== undefined && (nurEigenes || nurTickets || ungeaendert(alt, ausRepo) || (alt.konflikt !== null && unberuehrt(alt, ausRepo, ausRepo.verlauf, e?.wert)));
      if (!still && alt !== undefined && e !== undefined && ausRepo.status === e.wert && letzte?.am === e.am && letzte?.wert === e.wert) {
        const davor = verlaufOhneEintrag(verlauf, e);
        still = davor !== undefined && unberuehrt(alt, ausRepo, davor, e.wert);
      }
      plan.upserts.push({ ...ausRepo, ...(still ? { still } : {}) });
    }
    // Der Commit steht im Repo, gemeldet wurde noch nicht: über den Branch, oder im direkten Weg nach verlorener Antwort bzw.
    // gescheitertem Speichern.
    if (!unveraendert && e?.wert === 'nicht_ausgereift' && neuEntschieden(alt, verlauf, e)) zurueckMelden();
    // Ohne Zeile wurde nie gemeldet (erst speichern, dann melden). Eine Erfassung aus dem Cockpit, deren Speichern scheiterte,
    // wird hier nachgeholt, auch im ersten Lauf.
    if (alt === undefined && ausRepo.status === 'offen' && (!ersterLauf || kontoNachPfad.has(d.pfad))) {
      plan.ereignisse.push(ereignis('idee-neu', ausRepo));
    }
  }

  // 4. Verschwundene Dateien: Zeile markieren, nie löschen.
  for (const z of ideen) {
    if (z.geloescht_am !== null || vergeben.has(z.id)) continue;
    plan.upserts.push({ ...z, geloescht_am: jetzt, geloescht_von: AGENT });
  }
  rueckmelden(plan, eingabe);
  return plan;
}

/**
 * Der Verlauf ohne den Eintrag der Entscheidung `e` an seinem Ende, so gekappt wie in der Zeile; `undefined`, wenn er nicht
 * genau so endet.
 * @param {string | null} verlauf ungekürzt, aus der Datei
 * @param {Entscheidung} e
 * @returns {string | null | undefined}
 */
function verlaufOhneEintrag(verlauf, e) {
  const ganz = (verlauf ?? '').trimEnd();
  const eintrag = verlaufEintrag(e);
  if (!ganz.endsWith(eintrag)) return undefined;
  const rest = ganz.slice(0, -eintrag.length).trimEnd();
  return rest.trim() === '' ? null : kappen(rest);
}

/**
 * Trägt `neu` (aus der Datei) gegenüber der gespeicherten Zeile nichts, was ein Mensch geändert hat? `verlauf` ist der
 * Verlauf, den die Zeile dann haben muss; `entschieden` der Status, den die Datei statt des bisherigen haben darf.
 * @param {IdeeZeile} alt
 * @param {IdeeZeile} neu
 * @param {string | null} verlauf
 * @param {string | undefined} entschieden
 */
function unberuehrt(alt, neu, verlauf, entschieden) {
  /** @type {(keyof IdeeZeile)[]} */
  const felder = ['pfad', 'titel', 'beschreibung', 'bereich'];
  if (alt.geloescht_am !== null || !felder.every((f) => (alt[f] ?? null) === (neu[f] ?? null))) return false;
  return (alt.verlauf?.trimEnd() ?? null) === (verlauf?.trimEnd() ?? null) && (neu.status === alt.status || neu.status === entschieden);
}

/**
 * Trägt `neu` (aus der Datei) gegenüber der gespeicherten Zeile nur Einträge, die der Agent selbst an den Verlauf gehängt hat,
 * und den Status dazu? Welche Entscheidung das war, muss nicht mehr gelten.
 * @param {IdeeZeile} alt
 * @param {IdeeZeile} neu
 * @param {string | null} verlauf ungekürzt, aus der Datei
 */
function eigeneEintraege(alt, neu, verlauf) {
  const [davor, letzte] = [-2, -1].map((i) => entscheidungsEintraege(verlauf).at(i));
  if (letzte === undefined) return false;
  // Nach einer Rücknahme steht die Idee auf `offen`, nach der von `erledigt` auch auf `geplant`.
  const erlaubt = letzte.wert !== null ? [letzte.wert] : davor?.wert === 'erledigt' ? ['offen', 'geplant'] : ['offen'];
  if (!erlaubt.includes(neu.status) || !unberuehrt(alt, neu, alt.verlauf, neu.status)) return false;
  const zeilen = (verlauf ?? '').trimEnd().split('\n');
  for (let i = zeilen.length - 1; i >= 0; i -= 1) {
    const zeile = zeilen[i] ?? '';
    if (VERLAUF_ENTSCHEIDUNG.test(zeile)) {
      if (kappen(zeilen.slice(0, i).join('\n')) === (alt.verlauf?.trimEnd() ?? null)) return true;
    } else if (!zeile.startsWith('  >')) return false;
  }
  return false;
}

/**
 * Bündelt einen Plan je Idee. Die Rückmeldung schreibt der Workflow zuerst und für sich; dann je Idee Commit, Upsert,
 * Quittung; die Meldungen speichert der Upsert mit. Ein Bündel, dessen Commit scheitert, endet dort — die Zeile bleibt alt
 * (bis auf die Rückmeldung), die Erfassung offen, der nächste Lauf plant neu.
 * @param {Plan} plan
 * @returns {Schritt[]}
 */
export function schritte(plan) {
  /** @type {Map<string, Schritt>} */
  const nachIdee = new Map();
  /** @param {string} idee */
  const schritt = (idee) => {
    let s = nachIdee.get(idee);
    if (s === undefined) {
      s = { idee, commit: null, upsert: null, quittung: null, meldungen: [], rueckmeldung: null };
      nachIdee.set(idee, s);
    }
    return s;
  };
  for (const c of plan.commits) schritt(c.idee).commit = c;
  for (const u of plan.upserts) schritt(u.id).upsert = u;
  for (const q of plan.quittungen) schritt(q.idee).quittung = q;
  for (const e of plan.ereignisse) schritt(e.idee).meldungen.push({ schluessel: e.schluessel, rumpf: e.rumpf });
  for (const m of plan.rueckmeldungen) schritt(m.id).rueckmeldung = m;
  return [...nachIdee.values()];
}

/**
 * Der Rumpf für Forgejo `POST /api/v1/repos/<owner>/<repo>/contents`, ein Commit mit allen Dateien: `create` für eine neue
 * Datei, `update` mit dem bisherigen Blob-SHA — hat ein Mensch die Datei inzwischen geändert, lehnt Forgejo ab und nichts
 * wird überschrieben.
 * @param {Commit[]} commits
 * @param {string} message
 * @param {{ zweig: string, autorEmail: string }} einstellungen
 */
function anfrage(commits, message, einstellungen) {
  const person = { name: AGENT, email: einstellungen.autorEmail };
  const files = commits.map((commit) => {
    /** @type {{ operation: string, path: string, content: string, sha?: string }} */
    const datei = { operation: commit.sha === null ? 'create' : 'update', path: commit.pfad, content: textNachBase64(commit.inhalt) };
    if (commit.sha !== null) datei.sha = commit.sha;
    return datei;
  });
  return { branch: einstellungen.zweig, message, author: person, committer: person, files };
}

/**
 * Die Anfrage für eine Datei auf den Hauptzweig.
 * @param {Commit} commit
 * @param {{ zweig: string, autorEmail: string }} einstellungen
 */
export function forgejoAnfrage(commit, einstellungen) {
  return anfrage([commit], commit.nachricht, einstellungen);
}

/**
 * Die eine Anfrage für alle Dateien eines Laufs auf den neuen Branch `schreibBranch`, ausgehend vom Hauptzweig. Gibt es den
 * Branch schon, lehnt Forgejo ab.
 * @param {Commit[]} commits mindestens einer
 * @param {{ zweig: string, schreibBranch: string, autorEmail: string }} ziel
 */
export function branchAnfrage(commits, ziel) {
  const einzeln = commits.length === 1 ? commits[0]?.nachricht : undefined;
  const gemeinsam = `wissen(ideen): ${String(commits.length)} Änderungen aus dem Cockpit übernommen\n\nWarum: Im Cockpit erfasst, entschieden oder als Ticket beauftragt; der Abgleich bündelt alles aus einem Lauf in einem Commit.`;
  return { ...anfrage(commits, einzeln ?? gemeinsam, ziel), new_branch: ziel.schreibBranch };
}

/**
 * Dekodiert den Inhalt einer Datei und prüft, dass er sich unverändert zurückschreiben lässt: dieselben Bytes nach dem
 * Kodieren und keine Surrogate. Unabhängig vom Hash-Verfahren des Repos.
 * @param {string} pfad
 * @param {string} sha
 * @param {string} base64
 * @returns {RepoDatei}
 */
function repoDatei(pfad, sha, base64) {
  try {
    const inhalt = base64NachText(base64);
    if (textNachBase64(inhalt) === base64.replace(/\s/g, '') && !/\p{Surrogate}/u.test(inhalt)) return { pfad, sha, inhalt };
  } catch (fehler) {
    // `String.fromCodePoint` außerhalb von Unicode: nur diese Datei fällt aus.
    if (!(fehler instanceof RangeError)) throw fehler;
  }
  // Ein Zeichen je Byte, nur um `cockpit_id`, `cockpit_erfassung` und `source` (ASCII) zu erkennen; geschrieben wird daraus nie.
  return { pfad, sha, inhalt: base64NachBytes(base64).map((b) => String.fromCharCode(b)).join(''), unlesbar: true };
}

/**
 * Die Ideen-Dateien, die der Ordner `ideen/` listet (Antwort von `GET …/contents/ideen`, voll mit `statusCode`).
 * @param {unknown} ordner
 * @returns {string[]}
 */
export function ideenPfade(ordner) {
  const o = /** @type {{ body?: unknown }} */ (ordner ?? {});
  if (!Array.isArray(o.body)) return [];
  return /** @type {{ type?: unknown, path?: unknown }[]} */ (o.body)
    .filter((e) => e.type === 'file' && typeof e.path === 'string' && PFAD.test(e.path))
    .map((e) => String(e.path));
}

/**
 * Die Ideen-Dateien aus den Antworten von Forgejo: der Ordner (`GET …/contents/ideen`) und je Datei `GET …/contents/<pfad>`,
 * beide als volle Antwort `{ statusCode, body }`. Ein fehlender Ordner (404) ist nur dann ein leeres Repo, wenn es keine
 * lebenden Zeilen gibt (sonst falsches Repo, Zweig oder Zugang: Abbruch). Ist der Ordner oder eine
 * gelistete Datei nicht lesbar, bricht der Lauf ab — sonst sähe `planen` die Idee als gelöscht.
 * @param {unknown} ordner
 * @param {unknown[]} antworten
 * @param {number} [lebende] nicht gelöschte Zeilen in `wissen.idee`
 * @returns {RepoDatei[]}
 */
export function repoDateienAus(ordner, antworten, lebende = 0) {
  const o = /** @type {{ statusCode?: unknown, body?: unknown }} */ (ordner ?? {});
  if (o.statusCode === 404) {
    // Forgejo antwortet 404 auch bei falschem Repo, Zweig oder fehlendem Zugriff: leer nur, wenn es nichts zu verlieren gibt.
    if (lebende > 0) throw new Error(`Ordner ${ORDNER}/ nicht gefunden (404), aber ${String(lebende)} Ideen in wissen.idee: Repo, Zweig und Zugang prüfen`);
    return [];
  }
  if (o.statusCode !== 200 || !Array.isArray(o.body)) throw new Error(`Ordner ${ORDNER}/ nicht lesbar (Status ${String(o.statusCode)})`);
  const gelistet = ideenPfade(o);
  /** @type {Map<string, { sha: string, content: string }>} */
  const gelesen = new Map();
  for (const a of antworten) {
    const antwort = /** @type {{ statusCode?: unknown, body?: { type?: unknown, path?: unknown, sha?: unknown, content?: unknown } }} */ (a ?? {});
    const b = antwort.body;
    if (antwort.statusCode === 200 && b?.type === 'file' && typeof b.path === 'string' && typeof b.sha === 'string' && typeof b.content === 'string') {
      gelesen.set(b.path, { sha: b.sha, content: b.content });
    }
  }
  return gelistet.map((pfad) => {
    const g = gelesen.get(pfad);
    if (g === undefined) throw new Error(`Datei ${pfad} nicht lesbar`);
    return repoDatei(pfad, g.sha, g.content);
  });
}

/**
 * Der Parameter für die Postgres-Knoten „Idee speichern“ und „Rückmeldung speichern“: Upsert bzw. Rückmeldung als JSON,
 * Base64-kodiert, damit n8n ihn nicht an Kommas zerlegt. Die SQL dekodiert mit `convert_from(decode($1, 'base64'), 'UTF8')::jsonb`.
 * @param {IdeeZeile | Rueckmeldung | null} upsert
 * @param {Meldung[]} [meldungen] was „Idee speichern“ in derselben Anweisung unter `wissen.meldung` ablegt
 */
export function upsertParameter(upsert, meldungen = []) {
  return textNachBase64(JSON.stringify(meldungen.length === 0 ? upsert : { ...upsert, meldungen }));
}
