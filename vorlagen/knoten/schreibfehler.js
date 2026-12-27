// @ts-check
/**
 * n8n-Code-Knoten „Schreibfehler“: läuft nach allen Ideen und gibt höchstens ein Item aus, mit der Meldung für „Schreiben
 * gestört“. 409 und 422 zählen nicht: die Datei wurde inzwischen geändert, oder Datei bzw. Branch gibt es schon; der nächste
 * Lauf plant neu. Die Meldung nennt nur den Status, nie Dateiinhalt oder den Text der Antwort.
 */

export function knoten() {
  const schreiben = $('Forgejo schreiben');
  if (!schreiben.isExecuted) return [];
  const fehler = schreiben
    .all()
    .map((i) => i.json.statusCode)
    .filter((status) => status !== 201 && status !== 409 && status !== 422)
    .map((status) => (typeof status === 'number' ? `HTTP ${String(status)}` : 'keine Antwort'));
  if (fehler.length === 0) return [];
  return [{ json: { meldung: `wissen-sync gestört: Schreiben ins Repo (${[...new Set(fehler)].join(', ')}), der übrige Abgleich ist gelaufen` } }];
}
