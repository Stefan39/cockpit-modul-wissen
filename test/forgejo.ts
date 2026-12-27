/**
 * Ein nachgestelltes Forgejo mit den Aufrufen der Vorlage; Dateien und Branches liegen im Speicher. Die Fehlercodes sind die
 * von Forgejo: 404 Zweig fehlt, 409 SHA passt nicht, 422 Branch oder Datei gibt es schon. Kein Testfall.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { base64NachText, blobSha, textNachBase64 } from '../vorlagen/abgleich.js';
import type { Anfrage, Antwort } from './n8n.js';

export const antwort = (body: unknown, statusCode = 200): Antwort => ({ statusCode, headers: {}, body });

const HAUPTZWEIG = 'main';

/** Ein Branch: sein letzter Commit, der Stand des Hauptzweigs beim Anlegen und die Dateien, die der Branch ändert. */
interface Zweig {
  readonly commit: { readonly id: string; readonly timestamp: string };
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
  else zweige.set(rumpf.new_branch, { commit: { id: blobSha(anfrage.rumpf ?? ''), timestamp: new Date().toISOString() }, basis: new Map(dateien), geaendert });
  return antwort({}, 201);
}

export function forgejo(dateien: Map<string, string>, anfrage: Anfrage, zweige: Zweige = new Map()): Antwort {
  const pfad = anfrage.url.pathname;
  if (anfrage.methode === 'POST') return schreiben(dateien, zweige, anfrage);
  if (pfad === '/api/v1/version') return antwort({ version: '9.0.0' });
  const zweig = /\/branches\/(.+)$/.exec(pfad)?.[1];
  if (zweig !== undefined) {
    const name = decodeURIComponent(zweig);
    const commit = zweige.get(name)?.commit;
    return commit === undefined ? antwort({}, 404) : antwort({ name, commit });
  }
  if (pfad.endsWith('/contents/ideen')) return antwort([...dateien.keys()].map((path) => ({ type: 'file', path })));
  const datei = pfad.slice(pfad.indexOf('/contents/') + '/contents/'.length);
  const inhalt = dateien.get(datei);
  return inhalt === undefined ? antwort({}, 404) : antwort({ type: 'file', path: datei, sha: blobSha(inhalt), content: textNachBase64(inhalt) });
}

/** Führt eine Datei zusammen wie `git merge`; `undefined` = Konflikt. */
function zusammenfuehren(haupt: string | undefined, basis: string | undefined, zweig: string): string | undefined {
  if (haupt === basis) return zweig;
  if (haupt === undefined || basis === undefined) return undefined;
  const ordner = mkdtempSync(path.join(tmpdir(), 'wissen-merge-'));
  try {
    const namen = [haupt, basis, zweig].map((inhalt, i) => {
      const name = path.join(ordner, String(i));
      writeFileSync(name, inhalt);
      return name;
    });
    return execFileSync('git', ['merge-file', '-p', ...namen], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
  } catch (fehler) {
    // Der Exit-Code ist die Zahl der Konflikte, ab 128 ein Fehler von git.
    const { status } = fehler as { status?: number | null };
    if (typeof status === 'number' && status > 0 && status < 128) return undefined;
    throw fehler;
  } finally {
    rmSync(ordner, { recursive: true });
  }
}

/**
 * Was der Prüfworkflow tut: den Branch auf den Hauptzweig übernehmen und löschen. Änderungen an verschiedenen Stellen derselben
 * Datei führt er zusammen; bei einem Konflikt lehnt er ab, und der Branch bleibt stehen.
 */
export function uebernehmenUndLoeschen(dateien: Map<string, string>, zweige: Zweige, name: string): boolean {
  const zweig = zweige.get(name);
  if (zweig === undefined) throw new Error(`Branch ${name} fehlt`);
  const neu = [...zweig.geaendert].map(([name, inhalt]) => [name, zusammenfuehren(dateien.get(name), zweig.basis.get(name), inhalt)] as const);
  if (neu.some(([, inhalt]) => inhalt === undefined)) return false;
  for (const [name, inhalt] of neu) dateien.set(name, inhalt ?? '');
  zweige.delete(name);
  return true;
}
