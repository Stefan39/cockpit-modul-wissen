/**
 * Das laufende Cockpit für die Datenbank-Tests: die Seiten des Kerns, die Agenten-API mit einem echten Token und ein Lauf der
 * n8n-Vorlage dagegen (nur Forgejo ist nachgestellt). Kein Testfall.
 */
import { expect } from 'vitest';
import type pg from 'pg';
import type { Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { buildApp } from '@stefan39/cockpit/server/app';
import { antwort, forgejo } from './forgejo.js';
import { KONTO } from './hilfen.js';
import type { Instanz } from './instanz.js';
import { ausfuehren, type Anfrage, type Antwort, type Workflow } from './n8n.js';

/** Ein Betriebs-Admin mit zweitem Faktor. */
export const ADMIN: Zugang = { angemeldet: true, rolle: 'betriebs_admin', zweiterFaktorAktiv: true, benutzerId: KONTO };

function app(instanz: Instanz): ReturnType<typeof buildApp> {
  const sitzungLesen: SitzungLesen = () => Promise.resolve({ sitzungVorhanden: true, zweiterFaktorAktiv: true });
  return buildApp({ nodeEnv: 'test' }, { pool: instanz.pool, leser: instanz.leser, jetzt: () => new Date(), sitzungLesen, zugangLesen: () => Promise.resolve(ADMIN) });
}

/** Eine Seite, wie der Betriebs-Admin sie sieht. */
export async function seite(instanz: Instanz, url: string): Promise<{ status: number; html: string }> {
  const server = app(instanz);
  try {
    await server.ready();
    const gelesen = await server.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
    return { status: gelesen.statusCode, html: gelesen.body };
  } finally {
    await server.close();
  }
}

/** Ein Token vom Server-Kommando: an kein Modul gebunden, wie vor 2.10. */
export async function konsolenToken(instanz: Instanz): Promise<string> {
  const erzeugt = await instanz.befehl(['api-token-erzeugen', '--name', `wissen-sync-${String(Date.now())}`, '--scope', 'vorgang_lesen', '--scope', 'modul_schreiben']);
  const token = /cpk_[A-Za-z0-9_-]+/.exec(erzeugt.ausgabe)?.[0] ?? '';
  expect([erzeugt.code, token === '']).toEqual([0, false]);
  return token;
}

/** Die echte Agenten-API des Kerns. */
export async function agentenApi(instanz: Instanz, token: string, anfrage: Anfrage): Promise<Antwort> {
  const server = app(instanz);
  try {
    await server.ready();
    const gelesen = await server.inject({
      method: anfrage.methode as 'GET' | 'POST',
      url: anfrage.url.pathname + anfrage.url.search,
      headers: { host: 'cockpit.example.org', authorization: `Bearer ${token}`, ...(anfrage.rumpf === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(anfrage.rumpf === undefined ? {} : { payload: anfrage.rumpf }),
    });
    return antwort(gelesen.json(), gelesen.statusCode);
  } finally {
    await server.close();
  }
}

export interface LaufUmgebung {
  /** Das Ideen-Repo. */
  readonly dateien: Map<string, string>;
  readonly api: (anfrage: Anfrage) => Promise<Antwort>;
  /** Die Verbindung der Postgres-Knoten. */
  readonly agent: pg.Pool | pg.Client;
}

export async function vorlageLaufen(vorlage: Workflow, { dateien, api, agent }: LaufUmgebung): Promise<void> {
  await ausfuehren(vorlage, {
    lauf: '1',
    http: (anfrage) => (anfrage.url.hostname === 'forgejo.example' ? Promise.resolve(forgejo(dateien, anfrage)) : api(anfrage)),
    sql: async (query, parameter) => (await agent.query<Record<string, unknown>>(query, parameter)).rows,
  });
}

/** Eine Idee als Datei im Repo. */
export const ideenDatei = (titel: string, status = 'open'): string => `---\ntitle: ${titel}\nstatus: ${status}\n---\n\nText zu ${titel}.\n`;
