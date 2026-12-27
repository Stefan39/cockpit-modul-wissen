// @ts-check
/**
 * n8n-Code-Knoten „Plan“: sammelt die Ausgaben der lesenden Knoten, ruft `planen` und gibt je Idee einen Schritt aus
 * (Commit mit fertigem Forgejo-Rumpf, Upsert, Quittung, Ereignisse). Alle Entscheidungen trifft `planen`.
 */
import { forgejoAnfrage, planen, repoDateienAus, schritte, upsertParameter } from '../abgleich.js';

/** @typedef {import('../abgleich.js').IdeeZeile} IdeeZeile */
/** @typedef {import('../abgleich.js').Erfassung} Erfassung */
/** @typedef {import('../abgleich.js').Entscheidung} Entscheidung */
/** @typedef {import('../abgleich.js').Auftrag} Auftrag */

export function knoten() {
  const einstellungen = $('Einstellungen').first().json;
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
  const format = einstellungen.format === 'wissensbasis' ? 'wissensbasis' : 'standard';
  const plan = planen({ repoDateien, ideen, erfassungen, entscheidungen, auftraege, format, jetzt: new Date().toISOString() });
  // Sichtbar in der Ausführung bzw. im Log von n8n: nur Pfad und Grund, keine Inhalte.
  for (const hinweis of plan.hinweise) console.log(`wissen-sync: ${hinweis}`); // eslint-disable-line no-console
  const ziel = { zweig: String(einstellungen.zweig), autorEmail: String(einstellungen.autorEmail) };
  return schritte(plan).map((s) => ({
    json: {
      ...s,
      forgejo: s.commit === null ? null : forgejoAnfrage(s.commit, ziel),
      upsert_base64: upsertParameter(s.upsert),
      rueckmeldung_base64: upsertParameter(s.rueckmeldung),
    },
  }));
}
