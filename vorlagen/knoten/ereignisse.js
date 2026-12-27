// @ts-check
/**
 * n8n-Code-Knoten „Ereignisse aufteilen“: je offener Meldung aus „Meldungen lesen“ ein Item mit ihrer `id` und dem Rumpf für
 * `POST /intern/ereignis`. Was nach 10 Versuchen liegen bleibt, steht nur als Hinweis im Lauf.
 */

/** So viele Schlüssel nennt der Hinweis. */
const MAX_GENANNT = 10;

export function knoten() {
  const zeile = /** @type {{ offen?: { id: number, rumpf: unknown }[], liegengeblieben?: string[] }} */ ($input.all()[0]?.json ?? {});
  const liegen = zeile.liegengeblieben ?? [];
  if (liegen.length > 0) {
    const genannt = [...liegen.slice(0, MAX_GENANNT), ...(liegen.length > MAX_GENANNT ? ['…'] : [])].join(', ');
    // eslint-disable-next-line no-console
    console.log(`wissen-sync: ${String(liegen.length)} ${liegen.length === 1 ? 'Meldung' : 'Meldungen'} nach 10 Versuchen nicht mehr gesendet: ${genannt}`);
  }
  return (zeile.offen ?? []).map(({ id, rumpf }) => ({ json: { id, rumpf }, pairedItem: { item: 0 } }));
}
