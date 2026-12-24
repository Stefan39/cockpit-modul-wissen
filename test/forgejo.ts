/** Ein nachgestelltes Forgejo mit den drei Aufrufen der Vorlage; die Dateien liegen im Speicher. Kein Testfall. */
import { base64NachText, blobSha, textNachBase64 } from '../vorlagen/abgleich.js';
import type { Anfrage, Antwort } from './n8n.js';

export const antwort = (body: unknown, statusCode = 200): Antwort => ({ statusCode, headers: {}, body });

export function forgejo(dateien: Map<string, string>, anfrage: Anfrage): Antwort {
  const pfad = anfrage.url.pathname;
  if (anfrage.methode === 'POST') {
    const rumpf = JSON.parse(anfrage.rumpf ?? '') as { files: { path: string; content: string }[] };
    for (const d of rumpf.files) dateien.set(d.path, base64NachText(d.content));
    return antwort({}, 201);
  }
  if (pfad.endsWith('/contents/ideen')) return antwort([...dateien.keys()].map((path) => ({ type: 'file', path })));
  const path = pfad.slice(pfad.indexOf('/contents/') + '/contents/'.length);
  const inhalt = dateien.get(path);
  return inhalt === undefined ? antwort({}, 404) : antwort({ type: 'file', path, sha: blobSha(inhalt), content: textNachBase64(inhalt) });
}
