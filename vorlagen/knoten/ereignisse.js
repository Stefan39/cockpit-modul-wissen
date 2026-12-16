// @ts-check
/**
 * n8n-Code-Knoten „Ereignisse aufteilen“: je Ereignis eines Schritts ein Item mit dem Rumpf für `POST /intern/ereignis`,
 * gepaart mit dem Eingangs-Item. Läuft erst, nachdem die Idee gespeichert (und die Erfassung quittiert) ist.
 */

export function knoten() {
  return $input.all().flatMap((_, i) => {
    const ereignisse = /** @type {unknown[]} */ ($('Plan').itemMatching(i).json.ereignisse ?? []);
    return ereignisse.map((rumpf) => ({ json: { rumpf }, pairedItem: { item: i } }));
  });
}
