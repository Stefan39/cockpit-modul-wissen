// @ts-check
/**
 * n8n-Code-Knoten „Dateien“: je Ideen-Datei aus der Ordnerliste ein Item mit `pfad`, damit „Datei lesen“ sie einzeln holt.
 * Ohne Dateien (leerer oder fehlender Ordner) ein Item mit `pfad: null`, damit die Kette weiterläuft; „Datei lesen“ fragt
 * dann nur die Version von Forgejo ab und „Plan“ übergeht die Antwort.
 */
import { ideenPfade } from '../abgleich.js';

export function knoten() {
  const pfade = ideenPfade($('Forgejo Ordner lesen').first().json);
  return pfade.length === 0 ? [{ json: { pfad: null } }] : pfade.map((pfad) => ({ json: { pfad } }));
}
