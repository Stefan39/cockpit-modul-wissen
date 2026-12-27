/**
 * Ein nachgestelltes Forgejo mit den Aufrufen der Vorlage; Dateien und Branches liegen im Speicher. Die Fehlercodes sind die
 * von Forgejo: 404 Zweig fehlt, 409 SHA passt nicht, 422 Branch oder Datei gibt es schon. Kein Testfall.
 */
import { base64NachText, blobSha, textNachBase64 } from '../vorlagen/abgleich.js';
import type { Anfrage, Antwort } from './n8n.js';

export const antwort = (body: unknown, statusCode = 200): Antwort => ({ statusCode, headers: {}, body });

const HAUPTZWEIG = 'main';

/** Ein Branch: der Stand des Hauptzweigs beim Anlegen und die Dateien, die der Branch ändert. */
interface Zweig {
  readonly basis: ReadonlyMap<string, string>;
  readonly geaendert: ReadonlyMap<string, string>;
}
export type Zweige = Map<string, Zweig>;

function schreiben(dateien: Map<string, string>, zweige: Zweige, anfrage: Anfrage): Antwort {
  const rumpf = JSON.parse(anfrage.rumpf ?? '') as {
    branch: string;
    new_branch?: string;
    files: { operation: string; path: string; content: string; sha?: string }[];
  };
  if (rumpf.branch !== HAUPTZWEIG) return antwort({ message: 'branch does not exist' }, 404);
  if (rumpf.new_branch !== undefined && zweige.has(rumpf.new_branch)) return antwort({ message: 'branch already exists' }, 422);
  // Wie Forgejo: `update` nur mit dem SHA des jetzigen Stands, `create` nur ohne vorhandene Datei; sonst wird nichts geschrieben.
  for (const d of rumpf.files) {
    const jetzt = dateien.get(d.path);
    if (d.operation === 'create' && jetzt !== undefined) return antwort({ message: 'file already exists' }, 422);
    if (d.operation !== 'create' && (jetzt === undefined || blobSha(jetzt) !== d.sha)) return antwort({ message: 'sha does not match' }, 409);
  }
  const geaendert = new Map(rumpf.files.map((d) => [d.path, base64NachText(d.content)]));
  if (rumpf.new_branch === undefined) for (const [path, inhalt] of geaendert) dateien.set(path, inhalt);
  else zweige.set(rumpf.new_branch, { basis: new Map(dateien), geaendert });
  return antwort({}, 201);
}

export function forgejo(dateien: Map<string, string>, anfrage: Anfrage, zweige: Zweige = new Map()): Antwort {
  const pfad = anfrage.url.pathname;
  if (anfrage.methode === 'POST') return schreiben(dateien, zweige, anfrage);
  if (pfad === '/api/v1/version') return antwort({ version: '9.0.0' });
  const zweig = /\/branches\/(.+)$/.exec(pfad)?.[1];
  if (zweig !== undefined) {
    const name = decodeURIComponent(zweig);
    return name === HAUPTZWEIG || zweige.has(name) ? antwort({ name, commit: { id: 'c'.repeat(40), timestamp: '2026-12-24T09:00:00Z' } }) : antwort({}, 404);
  }
  if (pfad.endsWith('/contents/ideen')) return antwort([...dateien.keys()].map((path) => ({ type: 'file', path })));
  const path = pfad.slice(pfad.indexOf('/contents/') + '/contents/'.length);
  const inhalt = dateien.get(path);
  return inhalt === undefined ? antwort({}, 404) : antwort({ type: 'file', path, sha: blobSha(inhalt), content: textNachBase64(inhalt) });
}

/**
 * Was der Prüfworkflow tut: den Branch auf den Hauptzweig übernehmen und löschen. Hat jemand dieselbe Datei inzwischen auf dem
 * Hauptzweig geändert, lehnt er ab, und der Branch bleibt stehen.
 */
export function uebernehmenUndLoeschen(dateien: Map<string, string>, zweige: Zweige, name: string): boolean {
  const zweig = zweige.get(name);
  if (zweig === undefined) throw new Error(`Branch ${name} fehlt`);
  if ([...zweig.geaendert.keys()].some((path) => dateien.get(path) !== zweig.basis.get(path))) return false;
  for (const [path, inhalt] of zweig.geaendert) dateien.set(path, inhalt);
  zweige.delete(name);
  return true;
}
