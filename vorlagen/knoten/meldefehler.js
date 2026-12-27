// @ts-check
/**
 * n8n-Code-Knoten „Meldefehler“: läuft ganz am Ende und gibt höchstens ein Item aus, mit der Meldung für „Melden gestört“. Nur
 * 401 und 403 zählen: der Zugang stimmt nicht, und von selbst wird das nicht besser. Alles andere hält „Ergebnis festhalten“ als
 * Versuch fest, der nächste Lauf wiederholt es.
 */

export function knoten() {
  const senden = $('Ereignis senden');
  if (!senden.isExecuted) return [];
  const status = new Set(
    senden
      .all()
      .map((i) => i.json.statusCode)
      .filter((s) => s === 401 || s === 403),
  );
  if (status.size === 0) return [];
  const liste = [...status].map((s) => `HTTP ${String(s)}`).join(', ');
  return [{ json: { meldung: `wissen-sync gestört: Melden ans Cockpit (${liste}), der übrige Abgleich ist gelaufen` } }];
}
