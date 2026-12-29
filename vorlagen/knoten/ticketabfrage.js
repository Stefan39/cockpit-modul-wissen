// @ts-check
/**
 * n8n-Code-Knoten „Ticketabfrage“: ein Item mit den Ticketschlüsseln für die Sammelabfrage in Jira, oder keins: ohne
 * `jiraCloudId` ist die Prüfung aus, ohne Tickets gibt es nichts zu fragen.
 */

export function knoten() {
  const cloudId = $('Einstellungen').first().json.jiraCloudId ?? '';
  if (cloudId === '') return [];
  // Sie steht in der Adresse der Anfrage.
  if (typeof cloudId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cloudId)) {
    throw new Error('wissen-sync gestört: Einstellung „jiraCloudId“ ist keine Cloud-ID, Ticketstatus nicht geprüft, der übrige Abgleich ist gelaufen');
  }
  const schluessel = $input.all()[0]?.json.schluessel;
  return Array.isArray(schluessel) && schluessel.length > 0 ? [{ json: { schluessel } }] : [];
}
