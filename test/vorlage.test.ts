/**
 * Die n8n-Vorlage `vorlagen/wissen-sync.n8n.json` (E10, E11): aktuell zu ihren Quellen, Zugänge nur als Credential-Namen,
 * keine Geheimnisse und keine echten Adressen, und die eingebetteten Code-Knoten laufen mit Testdaten so, wie n8n sie aufruft.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { base64NachText, blobSha, textNachBase64, upsertParameter } from '../vorlagen/abgleich.js';
import { codeEinbetten, VORLAGE_DATEI, vorlageBauen } from '../scripts/vorlage-bauen.mjs';

interface Knoten {
  readonly name: string;
  readonly type: string;
  readonly parameters: Record<string, unknown>;
  readonly credentials?: Record<string, Record<string, unknown>>;
  readonly executeOnce?: boolean;
}

interface Workflow {
  readonly name: string;
  readonly nodes: Knoten[];
  readonly connections: Record<string, { main: { node: string }[][] }>;
  readonly settings: Record<string, unknown>;
}

const text = readFileSync(VORLAGE_DATEI, 'utf8');
const workflow = JSON.parse(text) as Workflow;

function knoten(name: string): Knoten {
  const k = workflow.nodes.find((n) => n.name === name);
  if (k === undefined) throw new Error(`Knoten ${name} fehlt`);
  return k;
}

function code(name: string): string {
  const js = knoten(name).parameters.jsCode;
  if (typeof js !== 'string') throw new Error(`${name} ohne jsCode`);
  return js;
}

interface Item {
  json: Record<string, unknown>;
  pairedItem?: { item: number };
}

/** Führt einen Code-Knoten aus wie n8n: `$('Knoten')` liefert die Ausgaben anderer Knoten, `$input` die eigene Eingabe. */
function ausfuehren(name: string, daten: Record<string, Record<string, unknown>[]>, eingabe: Record<string, unknown>[] = []): Item[] {
  const items = (knotenName: string): Item[] => (daten[knotenName] ?? []).map((json) => ({ json }));
  const $ = (knotenName: string): unknown => ({
    isExecuted: knotenName in daten,
    first: () => items(knotenName)[0] ?? { json: {} },
    all: () => items(knotenName),
    itemMatching: (i: number) => items(knotenName)[i],
  });
  const $input = { all: () => eingabe.map((json) => ({ json })) };
  // Genau so führt n8n den Code-Knoten aus: als Funktionsrumpf mit `$` und `$input`.
  const lauf = new Function('$', '$input', code(name)) as (a: unknown, b: unknown) => Item[];
  return lauf($, $input);
}

describe('Vorlage wissen-sync', () => {
  it('ist aktuell: npm run vorlage erzeugt genau die eingecheckte Datei', () => {
    expect(text).toBe(vorlageBauen());
  });

  it('die Code-Knoten tragen abgleich.js unverändert (nur ohne export)', () => {
    const quelle = codeEinbetten(readFileSync('vorlagen/abgleich.js', 'utf8'));
    expect(quelle).not.toMatch(/^export /m);
    expect(quelle).toContain('function planen(eingabe)');
    for (const name of ['Dateien', 'Plan']) {
      expect(code(name)).toContain(quelle);
    }
  });

  it('Takt 5 Minuten und Webhook „Jetzt abgleichen“ (POST, Header-Auth) starten dieselbe Kette', () => {
    expect(knoten('Alle 5 Minuten').parameters).toEqual({ rule: { interval: [{ field: 'minutes', minutesInterval: 5 }] } });
    const webhook = knoten('Jetzt abgleichen');
    expect(webhook.parameters).toMatchObject({ httpMethod: 'POST', authentication: 'headerAuth' });
    expect(webhook.credentials).toEqual({ httpHeaderAuth: { name: 'Webhook wissen-sync' } });
    expect(workflow.connections['Alle 5 Minuten']?.main[0]?.[0]?.node).toBe('Einstellungen');
    expect(workflow.connections['Jetzt abgleichen']?.main[0]?.[0]?.node).toBe('Einstellungen');
  });

  it('Zugänge nur als Credential-Namen: Forgejo, Cockpit, Datenbank', () => {
    const genutzt = new Set<string>();
    for (const k of workflow.nodes) {
      for (const [typ, cred] of Object.entries(k.credentials ?? {})) {
        expect(Object.keys(cred)).toEqual(['name']);
        genutzt.add(`${typ}:${String(cred.name)}`);
      }
    }
    expect([...genutzt].sort()).toEqual([
      'httpBasicAuth:Jira wissen-sync',
      'httpHeaderAuth:Cockpit wissen-sync',
      'httpHeaderAuth:Forgejo wissen-sync',
      'httpHeaderAuth:Webhook wissen-sync',
      'postgres:Cockpit DB wissen-sync',
    ]);
    for (const name of ['Schreib-Branch lesen', 'Forgejo Ordner lesen', 'Datei lesen', 'Forgejo schreiben']) {
      expect(knoten(name).credentials).toEqual({ httpHeaderAuth: { name: 'Forgejo wissen-sync' } });
    }
    for (const name of ['Erfassungen lesen', 'Entscheidungen lesen', 'Aufträge lesen', 'Quittieren', 'Ereignis senden']) {
      expect(knoten(name).credentials).toEqual({ httpHeaderAuth: { name: 'Cockpit wissen-sync' } });
    }
  });

  it('keine Geheimnisse und keine echten Adressen; Einstellungen sind Platzhalter', () => {
    expect(text).not.toMatch(/cpk_|jacomeit|Bearer |token [A-Za-z0-9]/i);
    const adressen = text.match(/https?:\/\/[^\s"'`)]+/g) ?? [];
    for (const adresse of adressen) {
      expect(adresse).toMatch(/^https:\/\/((forgejo|cockpit)\.example|api\.atlassian\.com)(\/|$)/);
    }
    const felder = (knoten('Einstellungen').parameters.assignments as { assignments: { name: string; value: string }[] }).assignments;
    expect(Object.fromEntries(felder.map((f) => [f.name, f.value]))).toEqual({
      forgejoUrl: 'https://forgejo.example',
      repo: 'beispiel/wissen-test',
      zweig: 'main',
      cockpitUrl: 'https://cockpit.example',
      autorEmail: 'wissen-sync@example.invalid',
      schreiben: 'direkt',
      schreibBranch: 'chat/cockpit-ideen',
      format: 'standard',
      jiraCloudId: '',
    });
  });

  it('SQL der Postgres-Knoten kommt aus vorlagen/sql, Lesen läuft einmal je Lauf', () => {
    expect(knoten('Ideen lesen').parameters.query).toBe(readFileSync('vorlagen/sql/ideen-lesen.sql', 'utf8'));
    expect(knoten('Ideen lesen').executeOnce).toBe(true);
    expect(knoten('Idee speichern').parameters.query).toBe(readFileSync('vorlagen/sql/idee-speichern.sql', 'utf8'));
    expect(knoten('Rückmeldung speichern').parameters.query).toBe(readFileSync('vorlagen/sql/rueckmeldung-speichern.sql', 'utf8'));
    expect((knoten('Rückmeldung speichern').parameters.options as Record<string, unknown>).queryReplacement).toBe('={{ $json.rueckmeldung_base64 }}');
    // Base64 statt JSON: n8n zerlegt den Parameter nicht an Kommas.
    expect((knoten('Idee speichern').parameters.options as Record<string, unknown>).queryReplacement).toBe("={{ $('Plan').item.json.upsert_base64 }}");
    expect(knoten('Idee speichern').parameters.query).toContain("convert_from(decode($1, 'base64'), 'UTF8')::jsonb");
    expect(knoten('Meldungen lesen').parameters.query).toBe(readFileSync('vorlagen/sql/meldungen-lesen.sql', 'utf8'));
    expect(knoten('Ergebnis festhalten').parameters.query).toBe(readFileSync('vorlagen/sql/meldung-festhalten.sql', 'utf8'));
    for (const name of ['Erfassungen lesen', 'Entscheidungen lesen', 'Aufträge lesen', 'Meldungen lesen']) {
      expect(knoten(name).executeOnce).toBe(true);
    }
  });

  it('Jira ist ab Werk aus: Knoten abgeschaltet, keine Cloud-ID; gelesen wird nur der Status', () => {
    const jira = workflow.nodes.find((k) => k.name === 'Tickets in Jira lesen') as (Knoten & { disabled?: boolean }) | undefined;
    expect(jira?.disabled).toBe(true);
    expect(jira?.credentials).toEqual({ httpBasicAuth: { name: 'Jira wissen-sync' } });
    expect(String(jira?.parameters.jsonBody)).toContain("fields: ['status']");
    expect(knoten('Tickets lesen').parameters.query).toBe(readFileSync('vorlagen/sql/tickets-lesen.sql', 'utf8'));
    expect(knoten('Ticketstatus speichern').parameters.query).toBe(readFileSync('vorlagen/sql/ticketstatus-speichern.sql', 'utf8'));
  });

  it('schreibt nacheinander: ein Commit je Anfrage, zwei Sekunden Abstand', () => {
    expect(knoten('Forgejo schreiben').parameters.options).toMatchObject({ batching: { batch: { batchSize: 1, batchInterval: 2000 } } });
  });

  it('jede Verbindung zeigt auf einen vorhandenen Knoten, jeder Knoten außer den Auslösern hat einen Vorgänger', () => {
    const namen = new Set(workflow.nodes.map((n) => n.name));
    const ziele = new Set<string>();
    for (const [von, ausgang] of Object.entries(workflow.connections)) {
      expect(namen.has(von)).toBe(true);
      for (const zweig of ausgang.main) {
        for (const ziel of zweig) {
          expect(namen.has(ziel.node)).toBe(true);
          ziele.add(ziel.node);
        }
      }
    }
    const ohneVorgaenger = workflow.nodes.filter((n) => !ziele.has(n.name) && n.type !== 'n8n-nodes-base.stickyNote').map((n) => n.name);
    expect(ohneVorgaenger.sort()).toEqual(['Alle 5 Minuten', 'Jetzt abgleichen']);
    expect(workflow.settings).toMatchObject({ executionOrder: 'v1' });
  });

  describe('Code-Knoten mit Testdaten', () => {
    const einstellungen = { forgejoUrl: 'https://forgejo.example', repo: 'beispiel/wissen-test', zweig: 'main', cockpitUrl: 'https://cockpit.example', autorEmail: 'wissen-sync@example.invalid' };
    const inhalt = '---\ntitle: Aus dem Repo\nstatus: open\n---\n\nText.\n';
    const ordner = { statusCode: 200, body: [{ type: 'file', path: 'ideen/aus-dem-repo.md', name: 'aus-dem-repo.md' }, { type: 'file', path: 'ideen/_index.md', name: '_index.md' }] };

    it('Dateien: eine Anfrage je Ideen-Datei, bei leerem oder fehlendem Ordner ein Leerlauf', () => {
      expect(ausfuehren('Dateien', { 'Forgejo Ordner lesen': [ordner] }).map((i) => i.json)).toEqual([{ pfad: 'ideen/aus-dem-repo.md' }]);
      expect(ausfuehren('Dateien', { 'Forgejo Ordner lesen': [{ statusCode: 404, body: {} }] }).map((i) => i.json)).toEqual([{ pfad: null }]);
    });

    it('Plan: Schritte je Idee mit fertigem Forgejo-Rumpf; Leerlauf-Antworten und leere Datenbank stören nicht', () => {
      const ergebnis = ausfuehren('Plan', {
        Einstellungen: [einstellungen],
        'Forgejo Ordner lesen': [ordner],
        'Datei lesen': [{ statusCode: 200, body: { type: 'file', path: 'ideen/aus-dem-repo.md', sha: blobSha(inhalt), content: textNachBase64(inhalt) } }],
        'Ideen lesen': [{}],
        'Erfassungen lesen': [{ erfassungen: [{ id: '3', werte: { titel: 'Neu', bereich: 'Technik' }, von: { id: 'konto-1', name: 'Anna' }, am: '2026-12-16T09:00:00.000Z' }] }],
        'Entscheidungen lesen': [{ entscheidungen: [] }],
      });
      expect(ergebnis.map((i) => [i.json.idee, i.json.commit !== null, i.json.quittung !== null])).toEqual([
        ['neu', true, true],
        ['aus-dem-repo', false, false],
      ]);
      expect(ergebnis[0]?.json.forgejo).toMatchObject({ branch: 'main', files: [{ operation: 'create', path: 'ideen/neu.md' }] });
      expect(ergebnis[1]?.json.forgejo).toBeNull();
      const gespeichert = ergebnis.map((schritt) => JSON.parse(base64NachText(String(schritt.json.upsert_base64))) as unknown);
      // Die Meldung reist mit der Idee: eine Anweisung speichert beides.
      expect(gespeichert).toEqual([
        { ...(ergebnis[0]?.json.upsert as object), meldungen: [{ schluessel: 'idee-neu:neu', rumpf: { schluessel: 'wissen.idee-neu', daten: { titel: 'Neu', idee: 'neu' } } }] },
        ergebnis[1]?.json.upsert,
      ]);
    });

    it.each([
      ['wissensbasis', 'unsortiert'],
      ['standard', 'technik'],
      ['', 'technik'],
      [undefined, 'technik'],
    ])('Plan: Einstellung format %s', (format, area) => {
      const [schritt] = ausfuehren('Plan', {
        Einstellungen: [{ ...einstellungen, ...(format === undefined ? {} : { format }) }],
        'Forgejo Ordner lesen': [{ statusCode: 404, body: {} }],
        'Datei lesen': [{ statusCode: 200, body: { version: '9.0.0' } }],
        'Ideen lesen': [{}],
        'Erfassungen lesen': [{ erfassungen: [{ id: '3', werte: { titel: 'Neu', bereich: 'Technik' }, von: { id: 'konto-1', name: 'Anna' }, am: '2026-12-16T09:00:00.000Z' }] }],
        'Entscheidungen lesen': [{ entscheidungen: [] }],
        'Aufträge lesen': [{ statusCode: 200, body: { auftraege: [] } }],
      });
      expect((schritt?.json.commit as { inhalt: string }).inhalt).toContain(`\narea: ${area}\n`);
    });

    it('Plan: 404 auf ideen/ bei lebenden Ideen bricht ab, ohne Ideen ist es ein leeres Repo', () => {
      const daten = (ideen: Record<string, unknown>[]): Record<string, Record<string, unknown>[]> => ({
        Einstellungen: [einstellungen],
        'Forgejo Ordner lesen': [{ statusCode: 404, body: {} }],
        'Datei lesen': [{ statusCode: 200, body: { version: '9.0.0' } }],
        'Ideen lesen': ideen,
        'Erfassungen lesen': [{ erfassungen: [] }],
        'Entscheidungen lesen': [{ entscheidungen: [] }],
      });
      const lebend = { id: 'a', pfad: 'ideen/a.md', titel: 'A', beschreibung: null, bereich: null, status: 'offen', verlauf: null, erstellt_von_konto: null, blob_sha: null, konflikt: null, geloescht_am: null, geloescht_von: null };
      expect(() => ausfuehren('Plan', daten([lebend]))).toThrow(/404/);
      expect(ausfuehren('Plan', daten([{ ...lebend, geloescht_am: '2026-12-01T00:00:00.000Z', geloescht_von: 'wissen-sync' }]))).toEqual([]);
      expect(ausfuehren('Plan', daten([{}]))).toEqual([]);
    });

    it.each([[{}], [{ entscheidungen: 'x' }], [{ fehler: 'x' }]])('Plan: ohne Liste der Entscheidungen (%j) bricht der Lauf ab', (gelesen) => {
      expect(() =>
        ausfuehren('Plan', {
          Einstellungen: [einstellungen],
          'Forgejo Ordner lesen': [ordner],
          'Datei lesen': [{ statusCode: 200, body: { type: 'file', path: 'ideen/aus-dem-repo.md', sha: blobSha(inhalt), content: textNachBase64(inhalt) } }],
          'Ideen lesen': [{}],
          'Erfassungen lesen': [{ erfassungen: [] }],
          'Entscheidungen lesen': [gelesen],
          'Aufträge lesen': [{ statusCode: 200, body: { auftraege: [] } }],
        }),
      ).toThrow(/Entscheidungen lesen/);
    });

    it('Plan: bricht ab, wenn eine gelistete Datei nicht gelesen werden konnte', () => {
      expect(() =>
        ausfuehren('Plan', {
          Einstellungen: [einstellungen],
          'Forgejo Ordner lesen': [ordner],
          'Datei lesen': [{ statusCode: 500, body: {} }],
          'Ideen lesen': [{}],
          'Erfassungen lesen': [{ erfassungen: [] }],
          'Entscheidungen lesen': [{ entscheidungen: [] }],
        }),
      ).toThrow(/nicht lesbar/);
    });

    it('Plan: Hinweise erscheinen in der Ausgabe, mit Pfad und Grund, ohne Inhalte', () => {
      const protokoll = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        ausfuehren('Plan', {
          Einstellungen: [einstellungen],
          'Forgejo Ordner lesen': [ordner],
          'Datei lesen': [{ statusCode: 200, body: { type: 'file', path: 'ideen/aus-dem-repo.md', sha: 'a'.repeat(40), content: Buffer.from('geheim: Müller\n', 'latin1').toString('base64') } }],
          'Ideen lesen': [{}],
          'Erfassungen lesen': [{ erfassungen: [] }],
          'Entscheidungen lesen': [{ entscheidungen: [] }],
        });
        expect(protokoll.mock.calls).toEqual([['wissen-sync: ideen/aus-dem-repo.md: kein gültiges UTF-8, Datei bleibt unangetastet']]);
      } finally {
        protokoll.mockRestore();
      }
    });

    it('Ereignisse aufteilen: ein Item je offener Meldung; liegengebliebene nur als Hinweis', () => {
      const protokoll = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const rumpf = { schluessel: 'wissen.idee-neu', daten: { titel: 'A', idee: 'a' } };
        expect(ausfuehren('Ereignisse aufteilen', {}, [{ offen: [{ id: 3, rumpf }, { id: 5, rumpf }], liegengeblieben: [] }])).toEqual([
          { json: { id: 3, rumpf }, pairedItem: { item: 0 } },
          { json: { id: 5, rumpf }, pairedItem: { item: 0 } },
        ]);
        expect(protokoll).not.toHaveBeenCalled();
        expect(ausfuehren('Ereignisse aufteilen', {}, [{ offen: [], liegengeblieben: ['idee-neu:a', 'idee-neu:b'] }])).toEqual([]);
        expect(protokoll.mock.calls).toEqual([['wissen-sync: 2 Meldungen nach 10 Versuchen nicht mehr gesendet: idee-neu:a, idee-neu:b']]);
      } finally {
        protokoll.mockRestore();
      }
    });

    it('Meldefehler: nur 401 und 403, je Status einmal', () => {
      const lauf = (...antworten: Record<string, unknown>[]) => ausfuehren('Meldefehler', { 'Ereignis senden': antworten }).map((i) => i.json);
      expect(lauf({ statusCode: 201 }, { statusCode: 500 }, { error: { message: 'x' } })).toEqual([]);
      expect(lauf({ statusCode: 401 }, { statusCode: 201 }, { statusCode: 401 }, { statusCode: 403 })).toEqual([
        { meldung: 'wissen-sync gestört: Melden ans Cockpit (HTTP 401, HTTP 403), der übrige Abgleich ist gelaufen' },
      ]);
    });

    it('upsertParameter: ohne Idee nur die Meldungen, ohne beides null', () => {
      const lesen = (base64: string): unknown => JSON.parse(base64NachText(base64));
      const meldung = { schluessel: 'speichern-haengt:c', rumpf: { schluessel: 'wissen.speichern-haengt', daten: { titel: 'T' } } };
      expect(lesen(upsertParameter(null))).toBeNull();
      expect(lesen(upsertParameter(null, [meldung]))).toEqual({ meldungen: [meldung] });
    });
  });
});
