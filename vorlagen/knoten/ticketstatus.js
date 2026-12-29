// @ts-check
/**
 * n8n-Code-Knoten „Ticketstatus“: macht aus der Antwort von Jira den Parameter für „Ticketstatus speichern“. Eine Störung
 * beendet den Lauf nicht: der letzte Stand bleibt, nach 24 Stunden meldet es das Cockpit.
 */
import { textNachBase64, ticketstatusAus } from '../abgleich.js';

export function knoten() {
  const gefragt = /** @type {string[]} */ ($('Ticketabfrage').first().json.schluessel);
  const antwort = $input.all()[0]?.json ?? {};
  const ergebnis = ticketstatusAus(antwort, gefragt);
  if (ergebnis.gestoert) {
    const { statusCode } = antwort;
    // eslint-disable-next-line no-console
    console.log(`wissen-sync: Ticketstatus nicht lesbar (${typeof statusCode === 'number' ? `HTTP ${String(statusCode)}` : 'keine Antwort'}), der letzte Stand bleibt`);
  }
  return [{ json: { ticketstatus_base64: textNachBase64(JSON.stringify(ergebnis)) } }];
}
