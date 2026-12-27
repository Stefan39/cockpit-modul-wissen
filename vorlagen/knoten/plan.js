// @ts-check
/**
 * n8n-Code-Knoten „Plan“: sammelt die Ausgaben der lesenden Knoten, ruft `planen` und gibt je Idee einen Schritt aus
 * (Commit mit fertigem Forgejo-Rumpf, Upsert, Quittung, Ereignisse). Alle Entscheidungen trifft `planen`. Im Weg `branch`
 * trägt ein eigenes Item davor die eine Anfrage mit allen Dateien; die Schritte haben dann keinen Commit.
 */
import { branchAnfrage, forgejoAnfrage, planen, repoDateienAus, schritte, upsertParameter } from '../abgleich.js';

/** @typedef {import('../abgleich.js').IdeeZeile} IdeeZeile */
/** @typedef {import('../abgleich.js').Erfassung} Erfassung */
/** @typedef {import('../abgleich.js').Entscheidung} Entscheidung */
/** @typedef {import('../abgleich.js').Auftrag} Auftrag */

/** Ein Schritt, an dem außer der gemeinsamen Anfrage nichts hängt. */
const LEER = { idee: null, commit: null, upsert: null, quittung: null, ereignisse: [], rueckmeldung: null };

/**
 * @param {unknown} wert fehlt in älteren Einstellungen
 * @returns {import('../abgleich.js').Format}
 */
function formatAus(wert) {
  if (wert === undefined || wert === null || wert === '') return 'standard';
  if (wert === 'standard' || wert === 'wissensbasis') return wert;
  throw new Error('wissen-sync gestört: Einstellung „format“ muss standard oder wissensbasis sein, nichts geschrieben');
}

/**
 * Der Schreibweg für diesen Lauf aus den Einstellungen und, im Weg `branch`, der Antwort auf die Abfrage des Branches.
 * @param {Record<string, unknown>} einstellungen
 * @returns {import('../abgleich.js').Schreibweg}
 */
function schreibwegAus(einstellungen) {
  const { schreiben = 'direkt', schreibBranch, zweig } = einstellungen;
  if (schreiben === 'direkt') return 'direkt';
  if (schreiben === 'aus') return 'gesperrt';
  if (schreiben !== 'branch') throw new Error('wissen-sync gestört: Einstellung „schreiben“ muss direkt, branch oder aus sein, nichts geschrieben');
  if (typeof schreibBranch !== 'string' || schreibBranch === '' || schreibBranch === zweig) {
    throw new Error('wissen-sync gestört: Einstellung „schreibBranch“ fehlt oder nennt den Hauptzweig, nichts geschrieben');
  }
  const status = $('Schreib-Branch lesen').first().json.statusCode;
  if (status === 404) return 'branch';
  if (status === 200) return 'gesperrt';
  throw new Error(`wissen-sync gestört: Branch lesen (HTTP ${String(status)}), nichts geschrieben`);
}

export function knoten() {
  const einstellungen = $('Einstellungen').first().json;
  const format = formatAus(einstellungen.format);
  const schreibweg = schreibwegAus(einstellungen);
  const ideen = /** @type {IdeeZeile[]} */ (/** @type {unknown} */ ($('Ideen lesen').all().map((i) => i.json).filter((z) => typeof z.id === 'string')));
  const lebende = ideen.filter((z) => z.geloescht_am === null || z.geloescht_am === undefined).length;
  const repoDateien = repoDateienAus(
    $('Forgejo Ordner lesen').first().json,
    $('Datei lesen').all().map((i) => i.json),
    lebende,
  );
  const erfassungen = /** @type {Erfassung[]} */ ($('Erfassungen lesen').first().json.erfassungen ?? []);
  // Nur eine Liste zählt: eine leere setzt übertragene Entscheidungen zurück, eine unlesbare ändert nichts.
  const gelesen = $('Entscheidungen lesen').first().json.entscheidungen;
  if (!Array.isArray(gelesen)) throw new Error('wissen-sync gestört: Entscheidungen lesen (Antwort ohne Liste), nichts geändert');
  const entscheidungen = /** @type {Entscheidung[]} */ (gelesen);
  // Nicht lesbar: ohne Ticketschlüssel weiter, „Aufträge gescheitert?“ beendet den Lauf danach als gestört.
  const antwort = $('Aufträge lesen').first().json;
  const body = /** @type {{ auftraege?: Auftrag[] }} */ (antwort.body ?? {});
  const auftraege = antwort.statusCode === 200 && Array.isArray(body.auftraege) ? body.auftraege : [];
  const plan = planen({ repoDateien, ideen, erfassungen, entscheidungen, auftraege, format, schreibweg, jetzt: new Date().toISOString() });
  // Sichtbar in der Ausführung bzw. im Log von n8n: nur Pfad und Grund, keine Inhalte.
  for (const hinweis of plan.hinweise) console.log(`wissen-sync: ${hinweis}`); // eslint-disable-line no-console
  const ziel = { zweig: String(einstellungen.zweig), autorEmail: String(einstellungen.autorEmail) };
  /** @param {import('../abgleich.js').Schritt | typeof LEER} s @param {object | null} forgejo */
  const item = (s, forgejo) => ({
    json: { ...s, forgejo, upsert_base64: upsertParameter(s.upsert), rueckmeldung_base64: upsertParameter(s.rueckmeldung) },
  });
  if (schreibweg === 'branch' && plan.commits.length > 0) {
    const buendel = item(LEER, branchAnfrage(plan.commits, { ...ziel, schreibBranch: String(einstellungen.schreibBranch) }));
    return [buendel, ...schritte({ ...plan, commits: [] }).map((s) => item(s, null))];
  }
  return schritte(plan).map((s) => item(s, s.commit === null ? null : forgejoAnfrage(s.commit, ziel)));
}
