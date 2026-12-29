/**
 * Die Abgleich-Logik der n8n-Vorlage (`vorlagen/abgleich.js`, E10): Frontmatter, Status, Kennungen und `planen`. Reine
 * Funktionen, keine Datenbank, kein Netz.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  base64NachText,
  bereichAusErfassung,
  bereichAusRepo,
  blobSha,
  branchAnfrage,
  branchHaengt,
  ereignisTitel,
  felderSetzen,
  forgejoAnfrage,
  frontmatterLesen,
  frontmatterSchreiben,
  nurTicketsErgaenzt,
  planen,
  repoDateienAus,
  schritte,
  slug,
  statusNachCockpit,
  statusNachRepo,
  textNachBase64,
  ticketsAusRepo,
  ticketsEintragen,
  upsertParameter,
} from '../vorlagen/abgleich.js';
import type { Auftrag, Eingabe, Entscheidung, Erfassung, IdeeZeile, Plan, RepoDatei } from '../vorlagen/abgleich.js';

const JETZT = '2026-12-16T10:00:00.000Z';

function datei(pfad: string, inhalt: string): RepoDatei {
  return { pfad, sha: blobSha(inhalt), inhalt };
}

function ideeText(felder: Record<string, string>, rumpf = 'Worum es geht.\n'): string {
  const zeilen = Object.entries(felder).map(([k, v]) => `${k}: ${v}`);
  return `---\n${zeilen.join('\n')}\n---\n\n${rumpf}`;
}

function eingabe(teil: Partial<Eingabe>): Eingabe {
  return { repoDateien: [], ideen: [], erfassungen: [], entscheidungen: [], jetzt: JETZT, ...teil };
}

function erfassung(id: string, werte: Record<string, string>, konto = 'konto-anna'): Erfassung {
  return { id, werte, von: { id: konto, name: 'Anna Albers' }, am: '2026-12-16T09:12:00.000Z' };
}

function entscheidung(id: string, wert: string, begruendung: string | null = null, am = '2026-12-16T09:30:00.000Z'): Entscheidung {
  return { id, wert, von: 'Erika Beispiel', am, begruendung };
}

/** Wendet einen Plan so an, wie es der Workflow täte: Commits ins Repo, Upserts in `wissen.idee`, Quittungen entfernen Erfassungen. */
function anwenden(vorher: Eingabe, plan: Plan): Eingabe {
  const dateien = new Map(vorher.repoDateien.map((d) => [d.pfad, d]));
  for (const commit of plan.commits) {
    dateien.set(commit.pfad, { pfad: commit.pfad, sha: commit.neuer_sha, inhalt: commit.inhalt });
  }
  const ideen = new Map(vorher.ideen.map((i) => [i.id, i]));
  for (const upsert of plan.upserts) {
    ideen.set(upsert.id, { ...upsert, erstellt_von_konto: ideen.get(upsert.id)?.erstellt_von_konto ?? upsert.erstellt_von_konto });
  }
  const quittiert = new Set(plan.quittungen.map((q) => q.erfassung));
  return {
    ...vorher,
    repoDateien: [...dateien.values()],
    ideen: [...ideen.values()],
    erfassungen: vorher.erfassungen.filter((e) => !quittiert.has(e.id)),
  };
}

/** Ein Lauf und ein zweiter auf seinem Ergebnis; der zweite darf nichts mehr tun. */
function zweimal(start: Eingabe): { erster: Plan; zweiter: Plan; danach: Eingabe } {
  const erster = planen(start);
  const danach = anwenden(start, erster);
  return { erster, zweiter: planen(danach), danach };
}

function nichtsZuTun(plan: Plan): void {
  expect(plan.commits).toEqual([]);
  expect(plan.ereignisse).toEqual([]);
  expect(plan.quittungen).toEqual([]);
  expect(plan.upserts).toEqual([]);
}

describe('branchAnfrage: ein Commit mit allen Dateien auf einen neuen Branch', () => {
  const ziel = { zweig: 'main', schreibBranch: 'chat/cockpit-ideen', autorEmail: 'wissen-sync@example.invalid' };
  const start = eingabe({ erfassungen: [erfassung('3', { titel: 'Erste' }), erfassung('4', { titel: 'Zweite' })] });

  it('mehrere Dateien: gemeinsame Nachricht; eine Datei: ihre eigene', () => {
    const { commits, ...rest } = planen({ ...start, schreibweg: 'branch' });
    expect([rest.upserts, rest.quittungen, rest.ereignisse]).toEqual([[], [], []]);
    const person = { name: 'wissen-sync', email: ziel.autorEmail };
    expect(branchAnfrage(commits, ziel)).toEqual({
      branch: 'main',
      new_branch: 'chat/cockpit-ideen',
      message: expect.stringMatching(/^wissen\(ideen\): 2 Änderungen aus dem Cockpit übernommen\n\nWarum: [^\n]+$/) as string,
      author: person,
      committer: person,
      files: commits.map((c) => ({ operation: 'create', path: c.pfad, content: textNachBase64(c.inhalt) })),
    });
    expect(branchAnfrage(commits.slice(0, 1), ziel)).toMatchObject({ message: commits[0]?.nachricht });
  });

  it('gesperrt: auch keine Commits', () => {
    nichtsZuTun(planen({ ...start, schreibweg: 'gesperrt' }));
  });
});

describe('Weg über den Branch: Nachziehen', () => {
  const N = entscheidung('suche', 'nicht_ausgereift', 'Mehr Details.');
  const LANG = Array.from({ length: 400 }, (_, i) => `- Notiz ${String(i)} von Hand, ohne Bezug zur Entscheidung`).join('\n');
  const EINTRAG = `- ${N.am} · Entscheidung: nicht_ausgereift · Erika Beispiel\n  > Mehr Details.`;
  const inhalt = (status: string, verlauf: string): string => ideeText({ title: 'Suche', status }, `Text.\n\n## Verlauf\n\n${verlauf}\n`);
  const gespeichert = (text: string): Eingabe => {
    const leer = eingabe({ repoDateien: [datei('ideen/suche.md', text)], schreibweg: 'branch' });
    const danach = anwenden(leer, planen(leer));
    return { ...danach, ideen: danach.ideen.map((z) => ({ ...z, erstellt_von_konto: 'konto-anna' })) };
  };
  const mitText = (vorher: Eingabe, text: string): Eingabe => ({ ...vorher, repoDateien: [datei('ideen/suche.md', text)] });

  it('Entscheidung aus dem gekappten Verlauf gefallen: weder unverändert noch nach Handänderungen eine Meldung', () => {
    let stand: Eingabe = { ...gespeichert(inhalt('immature', `${EINTRAG}\n${LANG}`)), entscheidungen: [N] };
    expect(stand.ideen[0]?.verlauf).not.toContain('Entscheidung:');
    const fassungen = [`${EINTRAG}\n${LANG}`, `${EINTRAG}\n${LANG}`, `${EINTRAG}\n${LANG}\n- Noch eine Notiz`, `${EINTRAG}\n- Gekürzt`, `${EINTRAG}\n- Gekürzt, Teil 2`];
    for (const verlauf of fassungen) {
      stand = mitText(stand, inhalt('immature', verlauf));
      const plan = planen(stand);
      expect(plan.ereignisse).toEqual([]);
      stand = anwenden(stand, plan);
    }
  });

  it('neue Entscheidung hinter einem gekappten Verlauf: genau eine Meldung', () => {
    const vorher = { ...gespeichert(inhalt('open', LANG)), entscheidungen: [N] };
    const { erster, zweiter } = zweimal(mitText(vorher, inhalt('immature', `${LANG}\n${EINTRAG}`)));
    expect(erster.ereignisse.map((e) => e.rumpf.schluessel)).toEqual(['wissen.idee-zurueck']);
    expect(zweiter.ereignisse).toEqual([]);
  });

  it.each([
    ['ohne Frontmatter', 'Text.\n'],
    ['Feld fehlt', '---\ntitle: A\n---\n\nText.\n'],
    ['Feld fehlt, CRLF', '---\r\ntitle: A\r\n---\r\n\r\nText.\r\n'],
    ...[
      'tickets:', 'tickets: # offen', 'tickets: null', 'tickets: ~', 'tickets: ~ # offen', 'tickets: []', 'tickets: [ ]', 'tickets: [] # siehe [x]',
      'tickets: [ABC-1]', 'tickets: [ABC-1, ABC-2]', 'tickets: [ ABC-1 ]', 'tickets: [ABC-1,]', 'tickets: ["ABC-1"] # alt', "tickets: ['ABC-1']",
      'tickets: ABC-1', 'tickets: ABC-1, ABC-2', 'tickets: ABC-1 # alt', 'tickets: "ABC-1"', "tickets: 'ABC-1'", 'tickets: "ABC-1, ABC-2"',
      'tickets:\n  - ABC-1', 'tickets:\n- ABC-1', 'tickets:\n  - "ABC-1" # alt\n  # Kommentar',
    ].map((feld) => [feld, `---\ntitle: A\n${feld}\nstatus: open\n---\n\nText.\n`]),
  ])('nurTicketsErgaenzt erkennt, was ticketsEintragen schreibt: %s', (_, davor) => {
    for (const schluessel of [['DEF-7'], ['DEF-7', 'DEF-8']]) {
      const danach = ticketsEintragen(davor, schluessel)?.inhalt ?? '';
      expect(danach).toContain('DEF-7');
      expect(nurTicketsErgaenzt(danach, schluessel, blobSha(davor))).toBe(true);
      expect(nurTicketsErgaenzt(danach.replace('Text.', 'Von Hand.'), schluessel, blobSha(davor))).toBe(false);
    }
  });
});

describe('Hilfen', () => {
  it('blobSha rechnet wie git hash-object, auch mit Umlauten', () => {
    for (const text of ['', 'hallo\n', '---\ntitle: „Über“ ß\n---\n\nÄrger 😀\n']) {
      const erwartet = execFileSync('git', ['hash-object', '--stdin'], { input: Buffer.from(text, 'utf8') }).toString().trim();
      expect(blobSha(text)).toBe(erwartet);
    }
  });

  it('Base64 hin und zurück wie Buffer, mit Zeilenumbrüchen aus Forgejo', () => {
    const text = 'Idee „Grün“ 😀\nzweite Zeile\n';
    expect(textNachBase64(text)).toBe(Buffer.from(text, 'utf8').toString('base64'));
    const mitUmbruch = Buffer.from(text, 'utf8').toString('base64').replace(/(.{8})/g, '$1\n');
    expect(base64NachText(mitUmbruch)).toBe(text);
  });

  it('Status: Repo englisch, Cockpit deutsch, in beide Richtungen', () => {
    const paare = [['open', 'offen'], ['planned', 'geplant'], ['immature', 'nicht_ausgereift'], ['rejected', 'verworfen'], ['done', 'erledigt']] as const;
    for (const [repo, cockpit] of paare) {
      expect(statusNachCockpit(repo)).toBe(cockpit);
      expect(statusNachRepo(cockpit)).toBe(repo);
    }
    expect(statusNachCockpit(' Planned ')).toBe('geplant');
    expect(statusNachCockpit('geplant')).toBe('geplant');
    expect(statusNachCockpit('in-progress')).toBeNull();
    expect(statusNachCockpit(undefined)).toBeNull();
    expect(statusNachRepo('unbekannt')).toBeNull();
  });

  it('Bereich: Wort aus dem Formular wird Schlüssel, Unbekanntes wird sonstiges', () => {
    expect(bereichAusErfassung('Produkt')).toBe('produkt');
    expect(bereichAusErfassung('technik')).toBe('technik');
    expect(bereichAusErfassung('Marketing')).toBe('sonstiges');
    expect(bereichAusErfassung(undefined)).toBe('sonstiges');
    expect(bereichAusRepo('unsortiert')).toBe('unsortiert');
    expect(bereichAusRepo('Technik')).toBe('technik');
    expect(bereichAusRepo('Qualität & Test')).toBe('sonstiges');
    expect(bereichAusRepo(undefined)).toBeNull();
  });

  it('slug: Umlaute, Sonderzeichen, Länge 40, reservierte Kennung', () => {
    expect(slug('Wissensbasis durchsuchbar!')).toBe('wissensbasis-durchsuchbar');
    expect(slug('Größere Übersicht für Ärzte')).toBe('groessere-uebersicht-fuer-aerzte');
    expect(slug('Café')).toBe('cafe');
    expect(slug('😀')).toBe('idee');
    expect(slug('erfassen')).toBe('erfassen-idee');
    const lang = slug('a'.repeat(30) + ' ' + 'b'.repeat(30));
    expect(lang.length).toBeLessThanOrEqual(40);
    expect(lang).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
    expect(lang.endsWith('-')).toBe(false);
  });

  it('ereignisTitel hält die Freitext-Regeln des Kerns ein', () => {
    expect(ereignisTitel('  Zeile eins\nZeile\tzwei  ')).toBe('Zeile eins Zeile zwei');
    expect(ereignisTitel('a\u202Eb\u200Bc\uFEFFd\u0000e\u0007f\u2066g')).toBe('abcdefg');
    expect(ereignisTitel('\u200B \n')).toBe('Ohne Titel');
    const lang = ereignisTitel('x'.repeat(200));
    expect([...lang].length).toBe(120);
    expect(lang.endsWith('…')).toBe(true);
    // Kein halbes Surrogat-Paar am Schnitt.
    const emoji = ereignisTitel('😀'.repeat(130));
    expect([...emoji].length).toBe(120);
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('Frontmatter', () => {
  const beispiel = [
    '---',
    'title: Autonome Entwicklungspipeline',
    'type: idea',
    'status: done',
    'area: unsortiert',
    'summary: "Stefans Idee — mit: Doppelpunkt und \\"Zitat\\""',
    'tickets: [COPI-189, COPI-211, JAC-732]',
    'tags:',
    '  - cockpit',
    '  - ki',
    "source: 'memory:areas/x'",
    'updated: 2026-11-02',
    '---',
    '',
    '- Punkt eins',
    '',
  ].join('\n');

  it('liest Skalare, Anführungszeichen, Listen und den Rumpf', () => {
    const { daten, rumpf } = frontmatterLesen(beispiel);
    expect(daten).toEqual({
      title: 'Autonome Entwicklungspipeline',
      type: 'idea',
      status: 'done',
      area: 'unsortiert',
      summary: 'Stefans Idee — mit: Doppelpunkt und "Zitat"',
      tickets: ['COPI-189', 'COPI-211', 'JAC-732'],
      tags: ['cockpit', 'ki'],
      source: 'memory:areas/x',
      updated: '2026-11-02',
    });
    expect(rumpf).toBe('\n- Punkt eins\n');
  });

  it('ohne Frontmatter: leere Daten, ganzer Text ist Rumpf; CRLF und BOM werden normalisiert', () => {
    expect(frontmatterLesen('Nur Text\n')).toEqual({ daten: {}, rumpf: 'Nur Text\n', roh: {} });
    expect(frontmatterLesen('\uFEFF---\r\ntitle: A\r\n---\r\nText\r\n').daten).toEqual({ title: 'A' });
  });

  it('schreibt unveränderte Felder Zeichen für Zeichen zurück, geänderte neu', () => {
    const { daten, rumpf, roh } = frontmatterLesen(beispiel);
    expect(frontmatterSchreiben(daten, rumpf, roh)).toBe(beispiel);
    const geaendert = frontmatterSchreiben({ ...daten, status: 'planned' }, rumpf, roh);
    expect(geaendert).toBe(beispiel.replace('status: done', 'status: planned'));
  });

  it('Rundreise für heikle Werte: jeder geschriebene Wert liest sich gleich zurück', () => {
    const daten = {
      title: 'Titel: mit Doppelpunkt # und Raute',
      a: '---',
      b: 'true',
      c: '12',
      d: ' führendes Leerzeichen',
      e: 'Zeile\u2028Trenner\u0085NEL',
      f: "'einfach' und \"doppelt\" und \\",
      g: '2026-12-16',
      h: ['eins', 'zwei, drei', '[x]'],
      i: '',
    };
    const text = frontmatterSchreiben(daten, '\nRumpf\n');
    expect(frontmatterLesen(text).daten).toEqual(daten);
    expect(text).toContain('g: 2026-12-16\n');
    expect(text).not.toMatch(/[\u2028\u0085]/);
  });
});

describe('Werte, die YAML als Zahl läse (COPI-281)', () => {
  const geschrieben = (wert: string | string[]): string => frontmatterSchreiben({ title: wert }, '').split('\n')[1] ?? '';

  it.each(['1e5', '1E+5', '1.5e-3', '1.e5', '0x1f', '0X1F', '0o17', '0b101', '1_000', '1_000.5', '.inf', '.5', '12'])('%s steht in Anführungszeichen, auch in einer Liste', (wert) => {
    expect(geschrieben(wert)).toBe(`title: "${wert}"`);
    expect(geschrieben([wert])).toBe(`title: ["${wert}"]`);
    for (const version of ['1.1', '1.2'] as const) expect(parse(geschrieben(wert), { version })).toEqual({ title: wert });
  });

  it.each(['2026-12-16', '3 Ideen', '2-Faktor', '3D-Druck', '1e5 Aufrufe', '0xyz', '1_000 Euro', '24/7', '5e', 'e5', 'v1.2'])('%s bleibt ohne Anführungszeichen', (wert) => {
    expect(geschrieben(wert)).toBe(`title: ${wert}`);
  });
});

describe('repoDateienAus', () => {
  const ordner = (eintraege: unknown[]): unknown => ({ statusCode: 200, body: eintraege });
  const antwort = (pfad: string, inhalt: string): unknown => ({ statusCode: 200, body: { type: 'file', path: pfad, sha: blobSha(inhalt), content: textNachBase64(inhalt) } });

  it('nimmt nur Ideen-Dateien und dekodiert sie', () => {
    const dateien = repoDateienAus(
      ordner([
        { type: 'file', path: 'ideen/a.md', name: 'a.md' },
        { type: 'file', path: 'ideen/_index.md', name: '_index.md' },
        { type: 'dir', path: 'ideen/bilder', name: 'bilder' },
        { type: 'file', path: 'ideen/notiz.txt', name: 'notiz.txt' },
      ]),
      [antwort('ideen/a.md', 'Text\n')],
    );
    expect(dateien).toEqual([{ pfad: 'ideen/a.md', sha: blobSha('Text\n'), inhalt: 'Text\n' }]);
  });

  it('fehlender Ordner ist ein leeres Repo', () => {
    expect(repoDateienAus({ statusCode: 404, body: { message: 'not found' } }, [])).toEqual([]);
  });

  it('bricht ab, wenn der Ordner oder eine Datei nicht lesbar war, statt Ideen als gelöscht zu sehen', () => {
    expect(() => repoDateienAus({ statusCode: 500, body: {} }, [])).toThrow(/Ordner/);
    expect(() => repoDateienAus(ordner([{ type: 'file', path: 'ideen/a.md', name: 'a.md' }]), [{ statusCode: 502, body: {} }])).toThrow(/ideen\/a\.md/);
  });
});

describe('planen', () => {
  describe('neue Datei im Repo', () => {
    it('wird Upsert mit Kennung aus dem Pfad und meldet idee-neu, wenn sie offen ist', () => {
      const inhalt = ideeText({ title: 'Suche im Wissen', type: 'idea', status: 'open', area: 'Technik', summary: 'Kurz' }, 'Lang beschrieben.\n');
      const plan = planen(eingabe({ repoDateien: [datei('ideen/Suche_im_Wissen.md', inhalt)], ideen: [ALT_GELOESCHT] }));
      expect(plan.commits).toEqual([]);
      expect(plan.upserts).toEqual([
        {
          id: 'suche-im-wissen',
          pfad: 'ideen/Suche_im_Wissen.md',
          titel: 'Suche im Wissen',
          beschreibung: 'Lang beschrieben.',
          bereich: 'technik',
          status: 'offen',
          verlauf: null,
          erstellt_von_konto: null,
          blob_sha: blobSha(inhalt),
          konflikt: null,
          geloescht_am: null,
          geloescht_von: null,
          tickets: null,
        },
      ]);
      expect(plan.ereignisse).toEqual([
        { idee: 'suche-im-wissen', schluessel: 'idee-neu:suche-im-wissen', rumpf: { schluessel: 'wissen.idee-neu', daten: { titel: 'Suche im Wissen', idee: 'suche-im-wissen' } } },
      ]);
    });

    it('nimmt cockpit_id aus dem Frontmatter, ohne Titel den Dateinamen, ohne Status offen; geplante melden nichts', () => {
      const plan = planen(eingabe({
        repoDateien: [
          datei('ideen/x.md', ideeText({ cockpit_id: 'meine-idee', status: 'planned' })),
          datei('ideen/ohne-alles.md', 'Nur Text\n'),
        ],
        ideen: [ALT_GELOESCHT],
      }));
      expect(plan.upserts.map((u) => [u.id, u.titel, u.status, u.beschreibung])).toEqual([
        ['ohne-alles', 'ohne-alles', 'offen', 'Nur Text'],
        ['meine-idee', 'x', 'geplant', 'Worum es geht.'],
      ]);
      expect(plan.ereignisse.map((e) => e.idee)).toEqual(['ohne-alles']);
    });

    it('ungültige oder doppelte cockpit_id: Kennung aus dem Pfad, eindeutig mit Suffix', () => {
      const plan = planen(eingabe({
        repoDateien: [
          datei('ideen/a.md', ideeText({ cockpit_id: 'gleich' })),
          datei('ideen/b.md', ideeText({ cockpit_id: 'gleich' })),
          datei('ideen/c.md', ideeText({ cockpit_id: 'Nicht Gültig!' })),
          datei('ideen/erfassen.md', ideeText({ cockpit_id: 'erfassen' })),
          datei('ideen/gleich.md', ideeText({})),
        ],
      }));
      expect(plan.upserts.map((u) => [u.pfad, u.id])).toEqual([
        ['ideen/a.md', 'gleich'],
        ['ideen/b.md', 'b'],
        ['ideen/c.md', 'c'],
        ['ideen/erfassen.md', 'erfassen-idee'],
        ['ideen/gleich.md', 'gleich-2'],
      ]);
    });

    it('eine bekannte Datei behält die Kennung ihrer Zeile, auch wenn cockpit_id im Frontmatter geändert wurde', () => {
      const inhalt = ideeText({ title: 'A', cockpit_id: 'neu-erfunden' });
      const plan = planen(eingabe({ repoDateien: [datei('ideen/a.md', inhalt)], ideen: [zeile('alt-1', 'ideen/a.md')] }));
      expect(plan.upserts.map((u) => u.id)).toEqual(['alt-1']);
      expect(plan.ereignisse).toEqual([]);
    });

    it('umbenannte Datei mit cockpit_id bleibt dieselbe Idee, nichts wird gelöscht', () => {
      const plan = planen(eingabe({
        repoDateien: [datei('ideen/neuer-name.md', ideeText({ title: 'A', cockpit_id: 'alt-1' }))],
        ideen: [zeile('alt-1', 'ideen/alter-name.md')],
      }));
      expect(plan.upserts).toHaveLength(1);
      expect(plan.upserts[0]).toMatchObject({ id: 'alt-1', pfad: 'ideen/neuer-name.md', geloescht_am: null });
    });

    it('Dateien außerhalb der Pfadregel werden übergangen', () => {
      const plan = planen(eingabe({ repoDateien: [datei('ideen/_index.md', 'x'), datei('ideen/unter/a.md', 'x'), datei('README.md', 'x')] }));
      nichtsZuTun(plan);
    });
  });

  describe('neue Erfassung', () => {
    const neue = erfassung('12', { titel: 'Wissensbasis durchsuchbar', beschreibung: 'Volltext über alle Notizen.', bereich: 'Produkt' });

    it('wird Commit ideen/<slug>.md mit status open, Quittung, Upsert mit Ersteller und Ereignis idee-neu', () => {
      const plan = planen(eingabe({ erfassungen: [neue] }));
      expect(plan.commits).toHaveLength(1);
      const commit = plan.commits[0];
      expect(commit).toMatchObject({ idee: 'wissensbasis-durchsuchbar', pfad: 'ideen/wissensbasis-durchsuchbar.md', sha: null });
      expect(commit?.neuer_sha).toBe(blobSha(commit?.inhalt ?? ''));
      const { daten, rumpf } = frontmatterLesen(commit?.inhalt ?? '');
      expect(daten).toEqual({
        title: 'Wissensbasis durchsuchbar',
        type: 'idea',
        status: 'open',
        area: 'produkt',
        summary: 'Volltext über alle Notizen.',
        created: '2026-12-16',
        updated: '2026-12-16',
        cockpit_id: 'wissensbasis-durchsuchbar',
        cockpit_erfassung: '12',
      });
      expect(rumpf).toBe('\nVolltext über alle Notizen.\n');
      expect(plan.quittungen).toEqual([{ idee: 'wissensbasis-durchsuchbar', erfassung: '12', vorgang_id: 'wissensbasis-durchsuchbar' }]);
      expect(plan.upserts).toEqual([
        expect.objectContaining({ id: 'wissensbasis-durchsuchbar', status: 'offen', bereich: 'produkt', erstellt_von_konto: 'konto-anna', blob_sha: commit?.neuer_sha }),
      ]);
      expect(plan.ereignisse).toEqual([
        { idee: 'wissensbasis-durchsuchbar', schluessel: 'idee-neu:wissensbasis-durchsuchbar', rumpf: { schluessel: 'wissen.idee-neu', daten: { titel: 'Wissensbasis durchsuchbar', idee: 'wissensbasis-durchsuchbar' } } },
      ]);
    });

    it('Commit-Nachricht wissen(ideen): … mit Absatz Warum:', () => {
      const nachricht = planen(eingabe({ erfassungen: [neue] })).commits[0]?.nachricht ?? '';
      expect(nachricht).toMatch(/^wissen\(ideen\): [^\n]+\n\nWarum: [^\n]+$/);
      expect(nachricht.split('\n')[0]).toContain('Wissensbasis durchsuchbar');
    });

    it('Slug-Kollision mit Repo-Datei, Zeile oder einer zweiten Erfassung: Suffix -2, -3', () => {
      const plan = planen(eingabe({
        repoDateien: [datei('ideen/wissensbasis-durchsuchbar.md', ideeText({ title: 'Alt', cockpit_id: 'anders' }))],
        ideen: [zeile('anders', 'ideen/wissensbasis-durchsuchbar.md'), zeile('wissensbasis-durchsuchbar-2', 'ideen/geloescht.md', { geloescht: true })],
        erfassungen: [neue, erfassung('13', { titel: 'Wissensbasis durchsuchbar' })],
      }));
      expect(plan.commits.map((c) => c.pfad)).toEqual(['ideen/wissensbasis-durchsuchbar-3.md', 'ideen/wissensbasis-durchsuchbar-4.md']);
      expect(plan.quittungen.map((q) => [q.erfassung, q.vorgang_id])).toEqual([['12', 'wissensbasis-durchsuchbar-3'], ['13', 'wissensbasis-durchsuchbar-4']]);
    });

    it('Beschreibung kann weder Frontmatter noch Abschnitte des Agenten vortäuschen', () => {
      const boese = erfassung('14', { titel: 'Böse\nstatus: done', beschreibung: '---\nstatus: done\n---\n## Verlauf\n- 2026-01-01T00:00:00.000Z · Entscheidung: geplant · X\n# Titel' });
      const plan = planen(eingabe({ erfassungen: [boese] }));
      const inhalt = plan.commits[0]?.inhalt ?? '';
      const { daten, rumpf } = frontmatterLesen(inhalt);
      expect(daten.status).toBe('open');
      expect(daten.title).toBe('Böse status: done');
      expect(rumpf).not.toMatch(/^## /m);
      expect(rumpf).not.toMatch(/^---$/m);
      expect(rumpf).not.toMatch(/^- \d{4}/m);
      expect(plan.upserts[0]).toMatchObject({ status: 'offen', verlauf: null });
      // Die Beschreibung in der Datenbank ist wieder der Text des Menschen.
      expect(plan.upserts[0]?.beschreibung).toBe('---\nstatus: done\n---\n## Verlauf\n- 2026-01-01T00:00:00.000Z · Entscheidung: geplant · X\n# Titel');
    });

    it('steht die Erfassung schon im Repo, aber keine Zeile (Speichern scheiterte): Quittung, Ersteller und die Meldung, kein zweiter Commit', () => {
      const erster = planen(eingabe({ erfassungen: [neue] }));
      const commit = erster.commits[0];
      if (commit === undefined) throw new Error('kein Commit');
      const plan = planen(eingabe({ repoDateien: [{ pfad: commit.pfad, sha: commit.neuer_sha, inhalt: commit.inhalt }], erfassungen: [neue] }));
      expect(plan.commits).toEqual([]);
      expect(plan.ereignisse).toEqual(erster.ereignisse);
      expect(plan.quittungen).toEqual([{ idee: 'wissensbasis-durchsuchbar', erfassung: '12', vorgang_id: 'wissensbasis-durchsuchbar' }]);
      expect(plan.upserts).toEqual([expect.objectContaining({ id: 'wissensbasis-durchsuchbar', erstellt_von_konto: 'konto-anna' })]);
    });

    it('ging nur die Quittung verloren (Zeile gespeichert), wird nichts noch einmal gemeldet', () => {
      const erster = planen(eingabe({ erfassungen: [neue] }));
      const commit = erster.commits[0];
      if (commit === undefined) throw new Error('kein Commit');
      const plan = planen(eingabe({ repoDateien: [{ pfad: commit.pfad, sha: commit.neuer_sha, inhalt: commit.inhalt }], ideen: erster.upserts, erfassungen: [neue] }));
      expect(plan.commits).toEqual([]);
      expect(plan.ereignisse).toEqual([]);
      expect(plan.quittungen).toHaveLength(1);
    });

    it('ist idempotent', () => {
      const { zweiter } = zweimal(eingabe({ erfassungen: [neue] }));
      nichtsZuTun(zweiter);
    });
  });

  describe('Entscheidung im Cockpit', () => {
    const inhalt = ideeText({ title: 'Suche', type: 'idea', status: 'open', area: 'technik', cockpit_id: 'suche' }, 'Beschreibung.\n');
    const repo = datei('ideen/suche.md', inhalt);
    const synchron = zeile('suche', 'ideen/suche.md', { blob_sha: repo.sha, titel: 'Suche', beschreibung: 'Beschreibung.', bereich: 'technik' });

    it('verworfen mit Begründung: Commit mit neuem Status und Abschnitt ## Verlauf', () => {
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.\nLieber später.')] }));
      expect(plan.konflikte).toEqual([]);
      expect(plan.commits).toHaveLength(1);
      const commit = plan.commits[0];
      expect(commit).toMatchObject({ idee: 'suche', pfad: 'ideen/suche.md', sha: repo.sha });
      const { daten, rumpf } = frontmatterLesen(commit?.inhalt ?? '');
      expect(daten.status).toBe('rejected');
      expect(daten.updated).toBe('2026-12-16');
      expect(rumpf).toBe(
        '\nBeschreibung.\n\n## Verlauf\n\n- 2026-12-16T09:30:00.000Z · Entscheidung: verworfen · Erika Beispiel\n  > Zu teuer.\n  > Lieber später.\n',
      );
      expect(commit?.nachricht).toMatch(/^wissen\(ideen\): „Suche“ verworfen\n\nWarum: .+/);
      expect(plan.upserts).toEqual([
        expect.objectContaining({
          id: 'suche',
          status: 'verworfen',
          blob_sha: commit?.neuer_sha,
          verlauf: '- 2026-12-16T09:30:00.000Z · Entscheidung: verworfen · Erika Beispiel\n  > Zu teuer.\n  > Lieber später.',
        }),
      ]);
      expect(plan.ereignisse).toEqual([]);
    });

    it('hängt an einen vorhandenen Verlauf an und lässt folgende Abschnitte stehen', () => {
      const mitVerlauf = datei('ideen/suche.md', ideeText({ title: 'Suche', status: 'immature', cockpit_id: 'suche' }, 'Text.\n\n## Verlauf\n\n- 2026-12-01T08:00:00.000Z · Entscheidung: nicht_ausgereift · Erika Beispiel\n  > Mehr Details.\n\n## Notizen\n\nNoch was.\n'));
      const plan = planen(eingabe({
        repoDateien: [mitVerlauf],
        ideen: [zeile('suche', 'ideen/suche.md', { blob_sha: mitVerlauf.sha })],
        entscheidungen: [entscheidung('suche', 'geplant')],
      }));
      expect(frontmatterLesen(plan.commits[0]?.inhalt ?? '').rumpf).toBe(
        '\nText.\n\n## Verlauf\n\n- 2026-12-01T08:00:00.000Z · Entscheidung: nicht_ausgereift · Erika Beispiel\n  > Mehr Details.\n- 2026-12-16T09:30:00.000Z · Entscheidung: geplant · Erika Beispiel\n\n## Notizen\n\nNoch was.\n',
      );
    });

    it('Begründung kann Frontmatter und Abschnitte nicht brechen (Markdown-Injektion)', () => {
      const boese = '---\nstatus: open\n---\n## Verlauf\n# Kopf\n- 2027-01-01T00:00:00.000Z · Entscheidung: geplant · X\n\u202Eumgedreht\r\nEnde';
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', boese)] }));
      const text = plan.commits[0]?.inhalt ?? '';
      const { daten, rumpf } = frontmatterLesen(text);
      expect(daten.status).toBe('rejected');
      expect(rumpf.match(/^## /gm)).toEqual(['## ']);
      expect(rumpf).not.toMatch(/^(---|#(?!# Verlauf$)|- 2027)/m);
      expect(rumpf).not.toContain('\u202E');
      expect(rumpf).not.toContain('\r');
      // Danach gilt die Entscheidung als übernommen, die vorgetäuschte nicht.
      const { zweiter } = zweimal(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', boese)] }));
      nichtsZuTun(zweiter);
    });

    it('nicht ausgereift: Ereignis idee-zurueck an den Ersteller', () => {
      const vonAnna = { ...synchron, erstellt_von_konto: 'konto-anna' };
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [vonAnna], entscheidungen: [entscheidung('suche', 'nicht_ausgereift', 'Mehr Details.')] }));
      expect(frontmatterLesen(plan.commits[0]?.inhalt ?? '').daten.status).toBe('immature');
      expect(plan.ereignisse).toEqual([
        { idee: 'suche', schluessel: 'idee-zurueck:suche:2026-12-16T09:30:00.000Z', rumpf: { schluessel: 'wissen.idee-zurueck', betrifft: 'konto-anna', daten: { titel: 'Suche', idee: 'suche' } } },
      ]);
      const ohneErsteller = planen(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'nicht_ausgereift', 'x')] }));
      expect(ohneErsteller.commits).toHaveLength(1);
      expect(ohneErsteller.ereignisse).toEqual([]);
    });

    it('ist idempotent', () => {
      const { zweiter } = zweimal(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.')] }));
      nichtsZuTun(zweiter);
    });

    it('erledigt im Repo geht vor: eine späte Entscheidung überschreibt done nicht und ist kein Konflikt', () => {
      const fertig = datei('ideen/suche.md', inhalt.replace('status: open', 'status: done'));
      const zeileFertig = { ...synchron, status: 'erledigt', blob_sha: fertig.sha };
      nichtsZuTun(planen(eingabe({ repoDateien: [fertig], ideen: [zeileFertig], entscheidungen: [entscheidung('suche', 'verworfen', 'x')] })));
      const geaendert = planen(eingabe({ repoDateien: [fertig], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', 'x')] }));
      expect(geaendert.konflikte).toEqual([]);
      expect(geaendert.commits).toEqual([]);
      expect(geaendert.upserts).toEqual([expect.objectContaining({ status: 'erledigt', blob_sha: fertig.sha })]);
    });

    it('Sonderzeichen im Titel landen wörtlich im Betreff', () => {
      const mitDollar = datei('ideen/suche.md', inhalt.replace('title: Suche', () => 'title: "Preis $& $1 %t"'));
      const plan = planen(eingabe({ repoDateien: [mitDollar], ideen: [{ ...synchron, blob_sha: mitDollar.sha }], entscheidungen: [entscheidung('suche', 'geplant')] }));
      expect(plan.commits[0]?.nachricht.split('\n')[0]).toBe('wissen(ideen): „Preis $& $1 %t“ geplant');
    });

    it('unbekannte Werte und Entscheidungen zu unbekannten Ideen werden übergangen', () => {
      nichtsZuTun(planen(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', 'irgendwas'), entscheidung('fremd', 'geplant')] })));
    });

    it('Datei im Repo geändert und neuere Entscheidung: Konflikt, kein Commit, Meldung nur einmal (E9)', () => {
      const geaendert = datei('ideen/suche.md', inhalt.replace('Beschreibung.', 'Von Hand geändert.'));
      const start = eingabe({ repoDateien: [geaendert], ideen: [synchron], entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.')] });
      const plan = planen(start);
      expect(plan.commits).toEqual([]);
      expect(plan.konflikte).toEqual([{ idee: 'suche', pfad: 'ideen/suche.md', grund: expect.stringContaining('verworfen') as unknown }]);
      const marke = `${geaendert.sha}|2026-12-16T09:30:00.000Z|verworfen`;
      expect(plan.ereignisse).toEqual([{ idee: 'suche', schluessel: `konflikt:suche:${marke}`, rumpf: { schluessel: 'wissen.konflikt', daten: { titel: 'Suche', idee: 'suche' } } }]);
      // Nur die Konfliktmarke ändert sich; blob_sha bleibt, sonst überschriebe der nächste Lauf die Änderung.
      expect(plan.upserts).toEqual([{ ...synchron, konflikt: marke, tickets: null }]);
      const { zweiter } = zweimal(start);
      expect(zweiter.konflikte).toHaveLength(1);
      nichtsZuTun(zweiter);
    });

    it('Konflikt löst sich: Mensch setzt den Status im Repo wie entschieden, dann hängt der Agent den Verlauf an', () => {
      const angeglichen = datei('ideen/suche.md', inhalt.replace('Beschreibung.', 'Von Hand geändert.').replace('status: open', 'status: rejected'));
      const start = eingabe({
        repoDateien: [angeglichen],
        ideen: [{ ...synchron, konflikt: 'alt' }],
        entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.')],
      });
      const erster = planen(start);
      expect(erster.commits).toEqual([]);
      expect(erster.konflikte).toEqual([]);
      expect(erster.upserts).toEqual([expect.objectContaining({ blob_sha: angeglichen.sha, konflikt: null, status: 'verworfen', beschreibung: 'Von Hand geändert.' })]);
      const zweiter = planen(anwenden(start, erster));
      expect(zweiter.commits).toHaveLength(1);
      expect(frontmatterLesen(zweiter.commits[0]?.inhalt ?? '').rumpf).toContain('## Verlauf');
      const dritter = planen(anwenden(anwenden(start, erster), zweiter));
      nichtsZuTun(dritter);
    });

    it('Konflikt löst sich: Datei auf den abgeglichenen Stand zurückgesetzt, dann wird die Entscheidung geschrieben', () => {
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [{ ...synchron, konflikt: 'alt' }], entscheidungen: [entscheidung('suche', 'verworfen', 'x')] }));
      expect(plan.commits).toHaveLength(1);
      expect(plan.upserts[0]?.konflikt).toBeNull();
    });

    it('nach „nicht ausgereift“ überarbeitet der Ersteller und setzt open: kein Konflikt, Status offen', () => {
      const zurueck = entscheidung('suche', 'nicht_ausgereift', 'Mehr Details.');
      const { danach } = zweimal(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [zurueck] }));
      const alt = danach.repoDateien[0];
      if (alt === undefined) throw new Error('keine Datei');
      const ueberarbeitet = datei(alt.pfad, alt.inhalt.replace('status: immature', 'status: open').replace('Beschreibung.', 'Jetzt mit Details.'));
      const plan = planen({ ...danach, repoDateien: [ueberarbeitet] });
      expect(plan.konflikte).toEqual([]);
      expect(plan.commits).toEqual([]);
      expect(plan.upserts).toEqual([expect.objectContaining({ status: 'offen', beschreibung: 'Jetzt mit Details.', blob_sha: ueberarbeitet.sha })]);
    });
  });

  describe('Änderungen im Repo ohne Entscheidung', () => {
    it('Statuswechsel im Repo ändert nur wissen.idee.status', () => {
      const repo = datei('ideen/a.md', ideeText({ title: 'A', status: 'done', area: 'technik', cockpit_id: 'a' }));
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [zeile('a', 'ideen/a.md', { titel: 'A' })] }));
      expect(plan.commits).toEqual([]);
      expect(plan.ereignisse).toEqual([]);
      expect(plan.upserts).toEqual([expect.objectContaining({ id: 'a', status: 'erledigt', blob_sha: repo.sha })]);
    });

    it('gelöschte Datei: Zeile wird markiert, nicht gelöscht; bleibt markiert', () => {
      const start = eingabe({ ideen: [zeile('weg', 'ideen/weg.md'), zeile('schon-weg', 'ideen/schon-weg.md', { geloescht: true })] });
      const { erster, zweiter } = zweimal(start);
      expect(erster.upserts).toEqual([expect.objectContaining({ id: 'weg', geloescht_am: JETZT, geloescht_von: 'wissen-sync' })]);
      expect(erster.commits).toEqual([]);
      nichtsZuTun(zweiter);
    });

    it('wiederhergestellte Datei mit cockpit_id hebt die Löschmarke auf', () => {
      const repo = datei('ideen/weg.md', ideeText({ title: 'Idee weg', cockpit_id: 'weg' }));
      const plan = planen(eingabe({ repoDateien: [repo], ideen: [zeile('weg', 'ideen/weg.md', { geloescht: true })] }));
      expect(plan.upserts).toEqual([expect.objectContaining({ id: 'weg', geloescht_am: null, geloescht_von: null })]);
    });

    it('unveränderte Datei: nichts zu tun', () => {
      const repo = datei('ideen/a.md', ideeText({ title: 'A', status: 'open', area: 'technik', cockpit_id: 'a' }));
      const { zweiter, danach } = zweimal(eingabe({ repoDateien: [repo] }));
      nichtsZuTun(zweiter);
      expect(danach.ideen).toHaveLength(1);
    });
  });

  it('Gesamtlauf aus allem ist idempotent', () => {
    const start = eingabe({
      repoDateien: [
        datei('ideen/a.md', ideeText({ title: 'A', status: 'open', cockpit_id: 'a' })),
        datei('ideen/b.md', ideeText({ title: 'B', status: 'open' })),
      ],
      ideen: [zeile('a', 'ideen/a.md', { titel: 'A', blob_sha: blobSha(ideeText({ title: 'A', status: 'open', cockpit_id: 'a' })) }), zeile('c', 'ideen/c.md')],
      erfassungen: [erfassung('1', { titel: 'Neu', bereich: 'Betrieb' })],
      entscheidungen: [entscheidung('a', 'geplant')],
    });
    const { erster, zweiter } = zweimal(start);
    expect(erster.commits).toHaveLength(2);
    nichtsZuTun(zweiter);
  });
});

describe('schritte und forgejoAnfrage', () => {
  it('bündelt je Idee: Commit, Upsert, Quittung, Ereignisse in dieser Reihenfolge', () => {
    const plan = planen(eingabe({ erfassungen: [erfassung('12', { titel: 'Neu' })], ideen: [zeile('weg', 'ideen/weg.md')] }));
    const liste = schritte(plan);
    expect(liste.map((s) => [s.idee, s.commit !== null, s.upsert !== null, s.quittung !== null, s.meldungen.length])).toEqual([
      ['neu', true, true, true, 1],
      ['weg', false, true, false, 0],
    ]);
  });

  it('Forgejo (POST …/contents, mehrere Dateien): create für neue Dateien, update mit SHA für vorhandene, Autor wissen-sync', () => {
    const neu = planen(eingabe({ erfassungen: [erfassung('12', { titel: 'Neu' })] })).commits[0];
    if (neu === undefined) throw new Error('kein Commit');
    const einstellungen = { zweig: 'main', autorEmail: 'wissen-sync@example.invalid' };
    expect(forgejoAnfrage(neu, einstellungen)).toEqual({
      branch: 'main',
      message: neu.nachricht,
      author: { name: 'wissen-sync', email: 'wissen-sync@example.invalid' },
      committer: { name: 'wissen-sync', email: 'wissen-sync@example.invalid' },
      files: [{ operation: 'create', path: 'ideen/neu.md', content: textNachBase64(neu.inhalt) }],
    });
    const alt = { ...neu, sha: 'a'.repeat(40) };
    expect(forgejoAnfrage(alt, einstellungen).files).toEqual([{ operation: 'update', path: 'ideen/neu.md', content: textNachBase64(neu.inhalt), sha: 'a'.repeat(40) }]);
  });
});

describe('Fix-Runde 1', () => {
  const T0 = '2026-12-01T08:00:00.000Z';
  const T1 = '2026-12-10T08:00:00.000Z';
  const marke = (am: string, wert: string): string => `- ${am} · Entscheidung: ${wert} · Erika Beispiel`;
  const mitVerlauf = (status: string, verlauf: string): RepoDatei =>
    datei('ideen/suche.md', ideeText({ title: 'Suche', status, cockpit_id: 'suche' }, `Text.\n\n## Verlauf\n\n${verlauf}\n`));
  /** Stand nach einem Lauf, in dem `bisher` galt (passend zum Verlauf der Datei): Zeile passt zur Datei. */
  const synchron = (d: RepoDatei, bisher: Entscheidung[]): Eingabe => {
    const start = eingabe({ repoDateien: [d], entscheidungen: bisher });
    return anwenden(start, planen(start));
  };

  it('Verlauf über 10.000 Zeichen: die geltende ältere Entscheidung gilt weiter als übernommen', () => {
    const fuell = Array.from({ length: 200 }, (_, i) => `  Notiz ${String(i)} ${'y'.repeat(80)}`).join('\n');
    const d = mitVerlauf('open', `${marke(T0, 'verworfen')}\n  > Zu teuer.\n${fuell}`);
    expect(d.inhalt.length).toBeGreaterThan(17000);
    const plan = planen({ ...synchron(d, [entscheidung('suche', 'verworfen', 'Zu teuer.', T0)]), entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.', T0)] });
    expect(plan.commits).toEqual([]);
    expect(plan.konflikte).toEqual([]);
    nichtsZuTun(plan);
  });

  it('zurückgenommen, frühere Entscheidung gilt wieder: Eintrag „zurückgenommen“, frühere neu, Status zurück', () => {
    const d = mitVerlauf('rejected', `${marke(T0, 'nicht_ausgereift')}\n  > Mehr Details.\n${marke(T1, 'verworfen')}\n  > Zu teuer.`);
    const start = { ...synchron(d, [entscheidung('suche', 'verworfen', 'Zu teuer.', T1)]), entscheidungen: [entscheidung('suche', 'nicht_ausgereift', 'Mehr Details.', T0)] };
    const { erster, zweiter } = zweimal(start);
    expect(erster.commits).toHaveLength(1);
    const { daten, rumpf } = frontmatterLesen(erster.commits[0]?.inhalt ?? '');
    expect(daten.status).toBe('immature');
    expect(rumpf.trimEnd().split('\n').slice(-3)).toEqual([`- ${JETZT} · Entscheidung zurückgenommen`, marke(T0, 'nicht_ausgereift'), '  > Mehr Details.']);
    expect(erster.upserts).toEqual([expect.objectContaining({ status: 'nicht_ausgereift' })]);
    expect(erster.commits[0]?.nachricht).toMatch(/^wissen\(ideen\): „Suche“ Entscheidung zurückgenommen\n\nWarum: /);
    nichtsZuTun(zweiter);
  });

  it('zurückgenommen, keine Entscheidung mehr: Eintrag „zurückgenommen“, Status open', () => {
    const d = mitVerlauf('rejected', `${marke(T1, 'verworfen')}\n  > Zu teuer.`);
    const { erster, zweiter } = zweimal({ ...synchron(d, [entscheidung('suche', 'verworfen', 'Zu teuer.', T1)]), entscheidungen: [] });
    const { daten, rumpf } = frontmatterLesen(erster.commits[0]?.inhalt ?? '');
    expect(daten.status).toBe('open');
    expect(rumpf.trimEnd().split('\n').at(-1)).toBe(`- ${JETZT} · Entscheidung zurückgenommen`);
    expect(erster.upserts).toEqual([expect.objectContaining({ status: 'offen' })]);
    expect(erster.ereignisse).toEqual([]);
    nichtsZuTun(zweiter);
  });

  it('letzter Eintrag passt zur geltenden Entscheidung: nichts zu tun', () => {
    const d = mitVerlauf('rejected', `${marke(T0, 'nicht_ausgereift')}\n${marke(T1, 'verworfen')}`);
    nichtsZuTun(planen({ ...synchron(d, [entscheidung('suche', 'verworfen', null, T1)]), entscheidungen: [entscheidung('suche', 'verworfen', null, T1)] }));
  });

  it('Rücknahme bei von Hand geänderter Datei: Konflikt, kein Commit', () => {
    const d = mitVerlauf('rejected', marke(T1, 'verworfen'));
    const sync = synchron(d, [entscheidung('suche', 'verworfen', null, T1)]);
    const geaendert = datei(d.pfad, d.inhalt.replace('Text.', 'Von Hand.'));
    const plan = planen({ ...sync, repoDateien: [geaendert], entscheidungen: [] });
    expect(plan.commits).toEqual([]);
    expect(plan.konflikte).toHaveLength(1);
    expect(plan.ereignisse.map((e) => e.rumpf.schluessel)).toEqual(['wissen.konflikt']);
  });

  it('volle Liste (500 Entscheidungen): eine fehlende gilt nicht als zurückgenommen', () => {
    const d = mitVerlauf('rejected', marke(T1, 'verworfen'));
    const andere = Array.from({ length: 500 }, (_, i) => entscheidung(`andere-${String(i)}`, 'geplant'));
    nichtsZuTun(planen({ ...synchron(d, [entscheidung('suche', 'verworfen', null, T1)]), entscheidungen: andere }));
  });

  it('404 auf ideen/ ist nur ohne lebende Ideen ein leeres Repo, sonst Abbruch', () => {
    expect(repoDateienAus({ statusCode: 404, body: {} }, [], 0)).toEqual([]);
    expect(() => repoDateienAus({ statusCode: 404, body: {} }, [], 3)).toThrow(/404.*3/);
  });

  it('upsertParameter: Base64 ohne Kommas, dekodiert genau das JSON', () => {
    const upsert = planen(eingabe({ repoDateien: [datei('ideen/a.md', ideeText({ title: 'A, B und „C“ 😀' }))] })).upserts[0] ?? null;
    const param = upsertParameter(upsert);
    expect(param).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(JSON.parse(base64NachText(param))).toEqual(upsert);
    expect(base64NachText(upsertParameter(null))).toBe('null');
  });

  it('Frontmatter: __proto__ ist ein gewöhnlicher Schlüssel, kein Prototyp', () => {
    const { daten } = frontmatterLesen('---\n__proto__: boese\nconstructor: x\n---\n');
    expect(Object.getPrototypeOf(daten)).toBeNull();
    expect(Object.keys(daten)).toEqual(['__proto__', 'constructor']);
    expect(({} as Record<string, unknown>).boese).toBeUndefined();
  });
});

describe('Abschluss-Fixwelle', () => {
  const geloescht = (id: string, pfad: string): IdeeZeile => zeile(id, pfad, { geloescht: true });
  const lebend = zeile('andere', 'ideen/andere.md', { titel: 'Andere', blob_sha: blobSha(ideeText({ title: 'Andere', cockpit_id: 'andere' })) });
  const andereDatei = datei('ideen/andere.md', ideeText({ title: 'Andere', cockpit_id: 'andere' }));

  it('neue Datei am Pfad einer gelöschten Idee: neue Kennung, idee-neu, keine geerbte Entscheidung', () => {
    const neu = datei('ideen/suche.md', ideeText({ title: 'Ganz neu', status: 'open' }));
    const start = eingabe({
      repoDateien: [andereDatei, neu],
      ideen: [lebend, geloescht('suche', 'ideen/suche.md')],
      entscheidungen: [entscheidung('suche', 'verworfen', 'Alt.')],
    });
    const { erster, zweiter } = zweimal(start);
    expect(erster.commits).toEqual([]);
    expect(erster.konflikte).toEqual([]);
    expect(erster.upserts.filter((u) => u.pfad === 'ideen/suche.md')).toEqual([expect.objectContaining({ id: 'suche-2', status: 'offen', geloescht_am: null, titel: 'Ganz neu' })]);
    expect(erster.upserts.some((u) => u.id === 'suche')).toBe(false);
    expect(erster.ereignisse).toEqual([{ idee: 'suche-2', schluessel: 'idee-neu:suche-2', rumpf: { schluessel: 'wissen.idee-neu', daten: { titel: 'Ganz neu', idee: 'suche-2' } } }]);
    nichtsZuTun(zweiter);
  });

  it('wiederhergestellte Datei mit ihrer cockpit_id belebt die gelöschte Zeile', () => {
    const zurueck = datei('ideen/suche.md', ideeText({ title: 'Suche', status: 'open', cockpit_id: 'suche' }));
    const { erster, zweiter } = zweimal(eingabe({ repoDateien: [andereDatei, zurueck], ideen: [lebend, geloescht('suche', 'ideen/suche.md')] }));
    expect(erster.upserts).toEqual([expect.objectContaining({ id: 'suche', pfad: 'ideen/suche.md', geloescht_am: null, geloescht_von: null })]);
    expect(erster.ereignisse).toEqual([]);
    nichtsZuTun(zweiter);
  });

  it('Konflikt an einer belebten Zeile reicht nie die gelöschte Zeile durch', () => {
    const zurueck = datei('ideen/suche.md', ideeText({ title: 'Suche', status: 'open', cockpit_id: 'suche' }, 'Text.\n\n## Verlauf\n\n- 2026-12-01T08:00:00.000Z · Entscheidung: geplant · X\n'));
    const plan = planen(eingabe({ repoDateien: [andereDatei, zurueck], ideen: [lebend, geloescht('suche', 'ideen/suche.md')], entscheidungen: [entscheidung('suche', 'verworfen', 'x')] }));
    expect(plan.konflikte).toHaveLength(1);
    expect(plan.upserts).toEqual([expect.objectContaining({ id: 'suche', geloescht_am: null, geloescht_von: null, blob_sha: null })]);
  });

  it('erster Lauf (wissen.idee leer): keine idee-neu für Repo-Dateien, Erfassungen melden weiter', () => {
    const plan = planen(eingabe({
      repoDateien: [datei('ideen/a.md', ideeText({ title: 'A', status: 'open' })), datei('ideen/b.md', ideeText({ title: 'B', status: 'open' }))],
      erfassungen: [erfassung('1', { titel: 'Neu' })],
    }));
    expect(plan.upserts).toHaveLength(3);
    expect(plan.ereignisse.map((e) => e.idee)).toEqual(['neu']);
  });

  it('Pfade über 300 Zeichen: übergangen mit Hinweis, nichts geschrieben', () => {
    const lang = `ideen/${'a'.repeat(300)}.md`;
    const plan = planen(eingabe({ repoDateien: [datei(lang, ideeText({ title: 'Lang' }))] }));
    nichtsZuTun(plan);
    expect(plan.hinweise).toEqual([expect.stringContaining('300')]);
  });
});

describe('Ticketschlüssel erledigter Aufträge', () => {
  const inhalt = ideeText({ title: 'Suche', type: 'idea', status: 'planned', area: 'technik', cockpit_id: 'suche' }, 'Beschreibung.\n');
  const repo = datei('ideen/suche.md', inhalt);
  const synchron = zeile('suche', 'ideen/suche.md', { blob_sha: repo.sha, titel: 'Suche', beschreibung: 'Beschreibung.', bereich: 'technik', status: 'geplant' });
  const auftrag = (schluessel: string, vorgang = 'suche', faehigkeit = 'ticket'): Auftrag => ({
    id: '7',
    vorgang_id: vorgang,
    faehigkeit,
    schluessel,
    url: `https://beispiel.atlassian.net/browse/${schluessel}`,
    erledigt_am: '2026-12-16T09:40:00.000Z',
  });
  const start = (teil: Partial<Eingabe> = {}): Eingabe => eingabe({ repoDateien: [repo], ideen: [synchron], auftraege: [auftrag('ABC-7')], ...teil });

  it('schreibt tickets: [<schluessel>] und sonst nichts; der zweite Lauf tut nichts', () => {
    const { erster, zweiter, danach } = zweimal(start());
    expect(erster.commits).toHaveLength(1);
    expect(erster.commits[0]?.inhalt).toBe(inhalt.replace('cockpit_id: suche\n', 'cockpit_id: suche\ntickets: [ABC-7]\n'));
    expect(erster.commits[0]).toMatchObject({ idee: 'suche', sha: repo.sha });
    expect(erster.commits[0]?.nachricht).toMatch(/^wissen\(ideen\): „Suche“ Ticket ABC-7 eingetragen\n\nWarum: .+/);
    // Nur der Schlüssel kommt dazu: keine Überarbeitung.
    expect(erster.upserts).toEqual([{ ...synchron, blob_sha: erster.commits[0]?.neuer_sha, tickets: 'ABC-7', still: true }]);
    expect(erster.ereignisse).toEqual([]);
    nichtsZuTun(zweiter);
    expect(danach.ideen[0]?.status).toBe('geplant');
  });

  it.each([
    ['fehlt', '', 'tickets: [ABC-7]'],
    ['leer', 'tickets:', 'tickets: [ABC-7]'],
    ['leere Liste', 'tickets: []', 'tickets: [ABC-7]'],
    ['null', 'tickets: null', 'tickets: [ABC-7]'],
    ['nur Kommentar', 'tickets: # noch keine', 'tickets: [ABC-7] # noch keine'],
    ['Flussliste', 'tickets: [JAC-1, "X: y"]', 'tickets: [JAC-1, "X: y", ABC-7]'],
    ['Flussliste mit Kommentar', 'tickets: [JAC-1] # siehe [Board]', 'tickets: [JAC-1, ABC-7] # siehe [Board]'],
    ['Blockliste', 'tickets:\n  - JAC-1\n  - JAC-2 # alt', 'tickets:\n  - JAC-1\n  - JAC-2 # alt\n  - ABC-7'],
    ['Blockliste ohne Einzug', 'tickets:\n- JAC-1', 'tickets:\n- JAC-1\n- ABC-7'],
    ['einzelner Wert', 'tickets: JAC-1', 'tickets: [JAC-1, ABC-7]'],
    ['Aufzählung als Text', 'tickets: "JAC-1, JAC-2"', 'tickets: [JAC-1, JAC-2, ABC-7]'],
  ])('Frontmatter-Schreibweise %s', (_, vorher, nachher) => {
    const kopf = (feld: string): string => `---\ntitle: A\n${feld === '' ? '' : `${feld}\n`}tags: [x]\n---\nText.\n`;
    const neu = ticketsEintragen(kopf(vorher), ['ABC-7']);
    const erwartet = vorher === '' ? '---\ntitle: A\ntags: [x]\ntickets: [ABC-7]\n---\nText.\n' : kopf(nachher);
    expect(neu).toEqual({ inhalt: erwartet, neu: ['ABC-7'] });
    expect(String(frontmatterLesen(erwartet).daten.tickets)).toContain('ABC-7');
    // Ein zweites Mal ändert nichts.
    expect(ticketsEintragen(erwartet, ['ABC-7'])).toEqual({ inhalt: erwartet, neu: [] });
  });

  it('ohne Frontmatter wird eines angelegt; CRLF bleibt CRLF', () => {
    expect(ticketsEintragen('Nur Text\n', ['ABC-7'])?.inhalt).toBe('---\ntickets: [ABC-7]\n---\nNur Text\n');
    expect(ticketsEintragen('---\r\ntitle: A\r\n---\r\nText\r\n', ['ABC-7'])?.inhalt).toBe('---\r\ntitle: A\r\ntickets: [ABC-7]\r\n---\r\nText\r\n');
  });

  it('gemischte Zeilenenden bleiben je Zeile stehen; neue Zeilen nehmen den Umbruch der Nachbarzeile', () => {
    expect(ticketsEintragen('---\ntitle: A\n---\nA\nB\r\nC\n', ['ABC-7'])?.inhalt).toBe('---\ntitle: A\ntickets: [ABC-7]\n---\nA\nB\r\nC\n');
    expect(ticketsEintragen('---\ntitle: A\r\n---\nB\rC', ['ABC-7'])?.inhalt).toBe('---\ntitle: A\r\ntickets: [ABC-7]\r\n---\nB\rC');
    expect(ticketsEintragen('---\ntickets:\r\n  - A-1\r\n  - B-2\n---\n', ['ABC-7'])?.inhalt).toBe('---\ntickets:\r\n  - A-1\r\n  - B-2\n  - ABC-7\n---\n');
    expect(ticketsEintragen('\uFEFFA\r\nB\n', ['ABC-7'])?.inhalt).toBe('\uFEFF---\r\ntickets: [ABC-7]\r\n---\r\nA\r\nB\n');
  });

  it.each([
    ['doppelt, mit Kommentar', 'tickets: "JAC-1" # alt', 'tickets: [JAC-1, ABC-7] # alt'],
    ['einfach, mit Kommentar', "tickets: 'JAC-1' # alt", 'tickets: [JAC-1, ABC-7] # alt'],
    ['Kommentar mit Apostroph', "tickets: JAC-1 # it's", "tickets: [JAC-1, ABC-7] # it's"],
    ['Kommentar mit Anführungszeichen', 'tickets: JAC-1 # "alt" \'x\'', 'tickets: [JAC-1, ABC-7] # "alt" \'x\''],
  ])('Wert und Kommentar: %s', (_, vorher, nachher) => {
    expect(ticketsEintragen(`---\n${vorher}\n---\n`, ['ABC-7'])?.inhalt).toBe(`---\n${nachher}\n---\n`);
  });

  it.each([['- "ABC-7" # alt'], ["- 'ABC-7' # alt"], ['- ABC-7 # it\'s'], ['- "abc-7"']])('Blockliste: %s gilt als vorhanden', (eintrag) => {
    const text = `---\ntickets:\n  - JAC-1\n  ${eintrag}\n---\n`;
    expect(ticketsEintragen(text, ['ABC-7'])).toEqual({ inhalt: text, neu: [] });
  });

  it.each([
    ['tickets: "JAC-1" alt'],
    ["tickets: 'JAC-1'# alt"],
    ['tickets: "JAC-1'],
    ['tickets:\n  - "ABC-7" alt'],
    ["tickets:\n  - 'ABC-7"],
    ['tickets: ["A-1" x]'],
    ['tickets : [JAC-1]'],
    ['"tickets": [JAC-1]'],
    ["'tickets': JAC-1"],
    ['tickets:[JAC-1]'],
  ])('nicht eindeutig %j → null', (feld) => {
    expect(ticketsEintragen(`---\ntitle: A\n${feld}\n---\n`, ['ABC-7'])).toBeNull();
  });

  it.each([
    ['--- \ntitle: A\n---\n'],
    ['---\t\ntitle: A\n---\n'],
    ['---\ntitle: A\n--- \nText\n'],
    ['---\ntitle: A\n--- \nText\n---\n'],
    ['---\ntitle: A\n... \n'],
    ['---\ntitle: A\n'],
  ])('unsauberer Zaun %j → null', (text) => {
    expect(ticketsEintragen(text, ['ABC-7'])).toBeNull();
  });

  it.each([['tickets: {a: 1}'], ['tickets: |\n  JAC-1'], ['tickets: [JAC-1,\n  JAC-2]'], ['tickets:\n  offen: JAC-1'], ['tickets:\n  - a:\n      - b'], ['tickets: *anker']])(
    'unlesbare Form %j bleibt unangetastet',
    (feld) => {
      const text = `---\ntitle: A\n${feld}\n---\n`;
      expect(ticketsEintragen(text, ['ABC-7'])).toBeNull();
      const d = datei('ideen/suche.md', text);
      const plan = planen(start({ repoDateien: [d], ideen: [{ ...synchron, titel: 'A', blob_sha: d.sha }] }));
      expect(plan.commits).toEqual([]);
      expect(plan.hinweise).toEqual([expect.stringContaining('ideen/suche.md')]);
    },
  );

  it('steht der Schlüssel schon dort (auch klein geschrieben), wird nichts geschrieben', () => {
    const d = datei('ideen/suche.md', inhalt.replace('area: technik', 'area: technik\ntickets: [abc-7]'));
    nichtsZuTun(planen(start({ repoDateien: [d], ideen: [{ ...synchron, blob_sha: d.sha, tickets: 'ABC-7' }] })));
  });

  it('mehrere Aufträge derselben Idee: ältester zuerst, jeder einmal', () => {
    const plan = planen(start({ auftraege: [auftrag('ABC-9'), auftrag('ABC-7'), auftrag('ABC-9')] }));
    expect(frontmatterLesen(plan.commits[0]?.inhalt ?? '').daten.tickets).toEqual(['ABC-9', 'ABC-7']);
  });

  it.each([['abc-7'], ['ABC-0'], ['ABC'], ['ABC-7]\nstatus: done'], ['ABC-7, X-1'], [' ABC-7'], ['A-1'], ['https://x/ABC-7'], ['']])(
    'kein Jira-Schlüssel %j wird nie geschrieben',
    (schluessel) => {
      nichtsZuTun(planen(start({ auftraege: [auftrag(schluessel)] })));
    },
  );

  it('andere Fähigkeiten, fremde oder gelöschte Ideen werden übergangen', () => {
    nichtsZuTun(planen(start({ auftraege: [auftrag('ABC-7', 'suche', 'anderes'), auftrag('ABC-8', 'gibt-es-nicht')] })));
    nichtsZuTun(planen(eingabe({ ideen: [zeile('weg', 'ideen/weg.md', { geloescht: true })], auftraege: [auftrag('ABC-7', 'weg')] })));
  });

  it('Datei im Repo seit dem letzten Abgleich geändert: erst übernehmen, im nächsten Lauf eintragen', () => {
    const geaendert = datei('ideen/suche.md', inhalt.replace('Beschreibung.', 'Von Hand geändert.'));
    const s = start({ repoDateien: [geaendert] });
    const erster = planen(s);
    expect(erster.commits).toEqual([]);
    expect(erster.konflikte).toEqual([]);
    expect(erster.upserts).toEqual([expect.objectContaining({ beschreibung: 'Von Hand geändert.', blob_sha: geaendert.sha })]);
    const zweiter = planen(anwenden(s, erster));
    expect(zweiter.commits[0]?.inhalt).toContain('Von Hand geändert.');
    expect(zweiter.commits[0]?.inhalt).toContain('tickets: [ABC-7]');
  });

  it('E9: wartet eine Entscheidung auf eine von Hand geänderte Datei, wird auch kein Ticket eingetragen', () => {
    const geaendert = datei('ideen/suche.md', inhalt.replace('Beschreibung.', 'Von Hand geändert.'));
    const { erster, zweiter } = zweimal(start({ repoDateien: [geaendert], entscheidungen: [entscheidung('suche', 'verworfen', 'x')] }));
    expect(erster.commits).toEqual([]);
    expect(erster.konflikte).toHaveLength(1);
    expect(erster.upserts.map((u) => u.blob_sha)).toEqual([repo.sha]);
    expect(zweiter.commits).toEqual([]);
  });

  it('Entscheidung und Ticket zugleich: ein Commit mit beidem', () => {
    const { erster, zweiter } = zweimal(start({ entscheidungen: [entscheidung('suche', 'geplant')] }));
    expect(erster.commits).toHaveLength(1);
    const { daten, rumpf } = frontmatterLesen(erster.commits[0]?.inhalt ?? '');
    expect(daten.tickets).toEqual(['ABC-7']);
    expect(daten.status).toBe('planned');
    expect(rumpf).toContain('Entscheidung: geplant');
    nichtsZuTun(zweiter);
  });

  it('erledigte Ideen bekommen den Schlüssel, der Status bleibt', () => {
    const d = datei('ideen/suche.md', inhalt.replace('status: planned', 'status: done'));
    const plan = planen(start({ repoDateien: [d], ideen: [{ ...synchron, status: 'erledigt', blob_sha: d.sha }] }));
    expect(frontmatterLesen(plan.commits[0]?.inhalt ?? '').daten).toMatchObject({ status: 'done', tickets: ['ABC-7'] });
  });
});

describe('Dateien, die kein gültiges UTF-8 sind', () => {
  const gueltig = '---\ntitle: Gut\nstatus: open\ncockpit_id: gut\n---\n\nText.\n';
  const latin1 = Buffer.from('---\ntitle: Müller\nstatus: open\ncockpit_id: suche\n---\n\nÄrger.\n', 'latin1');
  const wirft = Buffer.concat([Buffer.from('---\ntitle: A\n---\n'), Buffer.from([0xf7, 0xbf, 0xbf, 0xbf])]);
  const surrogat = Buffer.concat([Buffer.from('---\ntitle: A\n---\n'), Buffer.from([0xed, 0xa0, 0x80])]);
  const lesen = (bytes: Buffer, sha: string): RepoDatei[] =>
    repoDateienAus({ statusCode: 200, body: [{ type: 'file', path: 'ideen/suche.md' }, { type: 'file', path: 'ideen/gut.md' }] }, [
      { statusCode: 200, body: { type: 'file', path: 'ideen/suche.md', sha, content: bytes.toString('base64') } },
      { statusCode: 200, body: { type: 'file', path: 'ideen/gut.md', sha: blobSha(gueltig), content: textNachBase64(gueltig) } },
    ]);

  it.each([
    ['Latin-1', latin1, 'a'.repeat(40)],
    ['Latin-1 im SHA-256-Repo', latin1, 'a'.repeat(64)],
    ['ungültiger Codepunkt', wirft, 'b'.repeat(40)],
    ['Surrogat', surrogat, 'c'.repeat(40)],
  ])('%s: nur diese Datei bleibt unangetastet, nichts wird geschrieben oder als übernommen gebucht', (_, bytes, sha) => {
    const alt = zeile('suche', 'ideen/suche.md', { blob_sha: sha });
    const plan = planen(
      eingabe({
        repoDateien: lesen(bytes, sha),
        ideen: [alt],
        entscheidungen: [entscheidung('suche', 'verworfen', 'x')],
        auftraege: [{ id: '1', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url: '', erledigt_am: '' }],
      }),
    );
    expect(plan.commits).toEqual([]);
    expect(plan.konflikte).toEqual([]);
    expect(plan.upserts.map((u) => u.id)).toEqual(['gut']);
    expect(plan.ereignisse.map((e) => e.idee)).toEqual(['gut']);
    expect(plan.hinweise).toEqual(['ideen/suche.md: kein gültiges UTF-8, Datei bleibt unangetastet']);
  });

  it('gültiges UTF-8 mit Zeilenumbrüchen im Base64 ist lesbar', () => {
    const text = 'Grün 😀\n'.repeat(20);
    const content = textNachBase64(text).replace(/(.{60})/g, '$1\n');
    const [d] = repoDateienAus({ statusCode: 200, body: [{ type: 'file', path: 'ideen/a.md' }] }, [{ statusCode: 200, body: { type: 'file', path: 'ideen/a.md', sha: blobSha(text), content } }]);
    expect(d).toEqual({ pfad: 'ideen/a.md', sha: blobSha(text), inhalt: text });
  });

  it('eine Erfassung in einer unlesbar gewordenen Datei wird weder quittiert noch doppelt angelegt', () => {
    const bytes = Buffer.from('---\ntitle: Müller\ncockpit_erfassung: 12\n---\n', 'latin1');
    const plan = planen(eingabe({ repoDateien: lesen(bytes, 'a'.repeat(40)), erfassungen: [erfassung('12', { titel: 'Neu' })] }));
    expect(plan.quittungen).toEqual([]);
    expect(plan.commits).toEqual([]);
  });
});

/** Die Datei nach einem Lauf, in dem `wert` für die unveränderte Datei `inhalt` gilt. */
function nachEntscheidung(inhalt: string, wert: string, teil: Partial<Eingabe> = {}, begruendung: string | null = null): Plan {
  const repo = datei('ideen/suche.md', inhalt);
  const synchron = zeile('suche', 'ideen/suche.md', { blob_sha: repo.sha });
  return planen(eingabe({ repoDateien: [repo], ideen: [synchron], entscheidungen: [entscheidung('suche', wert, begruendung)], ...teil }));
}

const KOPFZEILE = '- 2026-12-16T09:30:00.000Z · Entscheidung: verworfen · Erika Beispiel';

describe('Dateien zeilengenau ändern (COPI-281)', () => {
  const schwierig = '\uFEFF---\r\n# von Hand\r\ntitle:   Suche\r\n\r\nstatus: open # bleibt\r\nupdated: 2026-11-02\r\ntags:\r\n  - a\r\n---\r\n\r\nText.\r\n\r\n## Verlauf\r\n\r\n- Notiz\r\n\r\n## Danach\r\nx\r\n';

  it('BOM, CRLF, Kommentar und Leerzeile: nur status, updated und der Verlauf ändern sich', () => {
    const plan = nachEntscheidung(schwierig, 'verworfen', {}, 'Zu teuer.\nSpäter.');
    expect(plan.hinweise).toEqual([]);
    expect(plan.commits[0]?.inhalt).toBe(
      schwierig
        .replace('status: open # bleibt', 'status: rejected # bleibt')
        .replace('updated: 2026-11-02', 'updated: 2026-12-16')
        .replace('- Notiz\r\n', `- Notiz\r\n${KOPFZEILE}\r\n  > Zu teuer.\r\n  > Später.\r\n`),
    );
  });

  it('ohne Abschnitt ## Verlauf: angehängt mit CRLF, Leerzeilen am Ende bleiben', () => {
    const kopf = '---\r\n\r\nstatus: open\r\nupdated: 2026-12-16\r\n---\r\n';
    const plan = nachEntscheidung(`${kopf}Text.\r\n\r\n\r\n`, 'verworfen');
    expect(plan.commits[0]?.inhalt).toBe(`${kopf.replace('open', 'rejected')}Text.\r\n\r\n\r\n## Verlauf\r\n\r\n${KOPFZEILE}\r\n`);
  });

  it('letzter Verlaufseintrag ohne Zeilenende: der Umbruch der Nachbarzeile', () => {
    const plan = nachEntscheidung('---\r\nstatus: open\r\n---\r\n## Verlauf\r\n- a', 'verworfen');
    expect(plan.commits[0]?.inhalt).toBe(`---\r\nstatus: rejected\r\nupdated: 2026-12-16\r\n---\r\n## Verlauf\r\n- a\r\n${KOPFZEILE}`);
  });

  it('nach dem Schreiben ist auch die CRLF-Datei übernommen: der zweite Lauf tut nichts', () => {
    const repo = datei('ideen/suche.md', schwierig);
    const start = eingabe({
      repoDateien: [repo],
      ideen: [zeile('suche', 'ideen/suche.md', { blob_sha: repo.sha })],
      entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.')],
    });
    nichtsZuTun(zweimal(start).zweiter);
  });

  it.each([
    ['doppeltes Feld status', 'status: open\nstatus: open'],
    ['status in Anführungszeichen', '"status": open'],
    ['beides', 'status: open\n"status": open'],
    ['Leerzeichen vor dem Doppelpunkt', 'status : open'],
    ['Wert über mehrere Zeilen', 'status: >-\n  open'],
    ['offenes Anführungszeichen', 'status: "open'],
    ['doppeltes Feld updated', 'status: open\nupdated: 2026-01-01\nupdated: 2026-01-01'],
  ])('%s: kein Commit, ein Hinweis, keine Meldung', (_name, felder) => {
    const plan = nachEntscheidung(`---\ntitle: Suche\n${felder}\n---\nText.\n`, 'verworfen');
    expect(plan.commits).toEqual([]);
    expect(plan.ereignisse).toEqual([]);
    expect(plan.konflikte).toEqual([]);
    expect(plan.hinweise).toEqual([expect.stringContaining('ideen/suche.md')]);
  });

  it('felderSetzen: fehlende Felder vor den schließenden Zaun, unklarer Zaun null', () => {
    expect(felderSetzen('---\ntitle: A\n---\nText', { status: 'planned', updated: '2026-12-16' })).toBe('---\ntitle: A\nstatus: planned\nupdated: 2026-12-16\n---\nText');
    expect(felderSetzen('---\r\n---\r\n', { status: 'planned' })).toBe('---\r\nstatus: planned\r\n---\r\n');
    expect(felderSetzen('---\ntitle: A\n', { status: 'planned' })).toBeNull();
    expect(felderSetzen('--- \ntitle: A\n---\n', { status: 'planned' })).toBeNull();
    expect(felderSetzen("---\nstatus: 'planned'   # x\n---\n", { status: 'planned' })).toBe("---\nstatus: 'planned'   # x\n---\n");
    expect(felderSetzen('---\nstatus: # x\n---\n', { status: 'planned' })).toBe('---\nstatus: planned # x\n---\n');
  });

  it('ohne Frontmatter wie 0.4.0', () => {
    expect(nachEntscheidung('Nur Text\n', 'verworfen').commits[0]?.inhalt).toBe(
      `---\nstatus: rejected\nupdated: 2026-12-16\n---\nNur Text\n\n## Verlauf\n\n${KOPFZEILE}\n`,
    );
  });

  it.each([
    ['LF-Frontmatter', '---\nstatus: open\nupdated: 2026-12-16\n---\na\r\nb\r\n', '---\nstatus: rejected\nupdated: 2026-12-16\n---\na\r\nb\r\n\r\n## Verlauf\r\n\r\n'],
    ['ohne Frontmatter', 'a\r\nb\r\n', '---\r\nstatus: rejected\r\nupdated: 2026-12-16\r\n---\r\na\r\nb\r\n\r\n## Verlauf\r\n\r\n'],
  ])('CRLF nur im Text bleibt (%s)', (_name, vorher, erwartet) => {
    expect(nachEntscheidung(vorher, 'verworfen').commits[0]?.inhalt).toBe(`${erwartet}${KOPFZEILE}\r\n`);
  });

  it('neue Datei: die Beschreibung endet nach 10.000 Codepunkten, nie in einem halben Surrogat-Paar', () => {
    const plan = planen(eingabe({ erfassungen: [erfassung('20', { titel: 'T', beschreibung: `${'a'.repeat(9999)}😀b` })] }));
    const inhalt = plan.commits[0]?.inhalt ?? '';
    expect(inhalt.endsWith(`\n\n${'a'.repeat(9999)}😀\n`)).toBe(true);
    expect(inhalt).not.toMatch(/\p{Surrogate}/u);
  });

  it.each([
    ['älter als heute', 'created: 2026-11-01\nupdated: 2026-11-02', '2026-12-16'],
    ['created nach heute (UTC)', 'created: 2026-12-17\nupdated: 2026-11-02', '2026-12-17'],
    ['updated nach heute', 'created: 2026-12-17\nupdated: "2026-12-18"', '2026-12-18'],
    ['kein Kalendertag', 'created: 2027-02-30\nupdated: 2027-13-01', '2026-12-16'],
    ['kein Datum', 'created: morgen\nupdated: [2027-01-01]', null],
    ['created kein Datum', 'created: [2027-01-01]\nupdated: später', '2026-12-16'],
  ])('updated ist nie früher als created oder der bisherige Wert (%s)', (_name, zeiten, erwartet) => {
    const commit = nachEntscheidung(`---\nstatus: open\n${zeiten}\n---\nText.\n`, 'verworfen').commits[0];
    if (erwartet === null) expect(commit).toBeUndefined();
    else expect(frontmatterLesen(commit?.inhalt ?? '').daten.updated).toBe(erwartet);
  });

  it('standard schreibt wie 0.4.0', () => {
    const vorher = '---\ntitle: Suche\nstatus:  open\nsummary: "a: b"\n---\n\nText.\n\n\n';
    expect(nachEntscheidung(vorher, 'verworfen', { format: 'standard' }).commits[0]?.inhalt).toBe(
      `---\ntitle: Suche\nstatus: rejected\nsummary: "a: b"\nupdated: 2026-12-16\n---\n\nText.\n\n## Verlauf\n\n${KOPFZEILE}\n`,
    );
    expect(nachEntscheidung('---\nstatus: open\n---', 'verworfen').commits[0]?.inhalt).toBe(
      `---\nstatus: rejected\nupdated: 2026-12-16\n---\n\n\n## Verlauf\n\n${KOPFZEILE}\n`,
    );
    const neu = planen(eingabe({ erfassungen: [erfassung('17', { titel: 'Neu', beschreibung: '# Titel', bereich: 'Produkt' })] })).commits[0]?.inhalt;
    expect(neu).toBe(
      '---\ntitle: Neu\ntype: idea\nstatus: open\narea: produkt\nsummary: "# Titel"\ncreated: 2026-12-16\nupdated: 2026-12-16\ncockpit_id: neu\ncockpit_erfassung: 17\n---\n\n\\# Titel\n'.replace(
        'cockpit_erfassung: 17',
        'cockpit_erfassung: "17"',
      ),
    );
  });
});

describe('Format wissensbasis (COPI-281)', () => {
  const format = 'wissensbasis';
  const neue = erfassung('17', { titel: 'Neu', beschreibung: 'Worum.', bereich: 'Produkt' });

  it.each([
    ['verworfen', 'dropped'],
    ['nicht_ausgereift', 'draft'],
    ['geplant', 'planned'],
  ])('Entscheidung %s wird status: %s', (wert, repo) => {
    const plan = nachEntscheidung('---\nstatus: open\n---\nText.\n', wert, { format });
    expect(frontmatterLesen(plan.commits[0]?.inhalt ?? '').daten.status).toBe(repo);
  });

  it('Erfassung: genau die Felder der Wissensbasis, Bereich als Tag', () => {
    const inhalt = planen(eingabe({ erfassungen: [neue], format })).commits[0]?.inhalt ?? '';
    expect(inhalt).toBe(
      '---\ntitle: Neu\ntype: idea\nstatus: open\narea: unsortiert\nsummary: Worum.\ntags: [produkt]\ncreated: 2026-12-16\nupdated: 2026-12-16\nsource: "cockpit:erfassung-17"\n---\n\nWorum.\n',
    );
  });

  it('Bereich Sonstiges ergibt kein Feld tags', () => {
    const inhalt = planen(eingabe({ erfassungen: [erfassung('18', { titel: 'Neu', bereich: 'Sonstiges' })], format })).commits[0]?.inhalt ?? '';
    expect(Object.keys(frontmatterLesen(inhalt).daten)).toEqual(['title', 'type', 'status', 'area', 'summary', 'created', 'updated', 'source']);
  });

  it.each(['standard', 'wissensbasis'] as const)('%s erkennt eine Datei mit source oder cockpit_erfassung als schon geschrieben', (f) => {
    for (const feld of ['source: "cockpit:erfassung-17"', 'cockpit_erfassung: "17"']) {
      const plan = planen(eingabe({ repoDateien: [datei('ideen/neu.md', `---\ntitle: Neu\nstatus: open\n${feld}\n---\nWorum.\n`)], erfassungen: [neue], format: f }));
      expect(plan.commits).toEqual([]);
      expect(plan.quittungen).toEqual([{ idee: 'neu', erfassung: '17', vorgang_id: 'neu' }]);
      expect(plan.ereignisse.map((e) => e.rumpf.schluessel)).toEqual(['wissen.idee-neu']);
    }
  });

  it('ist idempotent', () => {
    nichtsZuTun(zweimal(eingabe({ erfassungen: [neue], format })).zweiter);
  });
});

describe.each(['standard', 'wissensbasis'] as const)('Lesen im Format %s (COPI-281)', (format) => {
  const gelesen = (inhalt: string): IdeeZeile | undefined => planen(eingabe({ repoDateien: [datei('ideen/a.md', inhalt)], format })).upserts[0];

  it.each([
    ['dropped', 'verworfen'],
    ['draft', 'nicht_ausgereift'],
    ['active', 'geplant'],
    ['superseded', 'erledigt'],
    ['archived', 'erledigt'],
    ['immature', 'nicht_ausgereift'],
    ['rejected', 'verworfen'],
  ])('%s → %s', (repo, cockpit) => {
    expect(gelesen(ideeText({ status: repo }))?.status).toBe(cockpit);
  });

  it('lange Beschreibung behält den Anfang, der Verlauf das Ende; kein halbes Surrogat-Paar', () => {
    const zeileAusRepo = gelesen(ideeText({ status: 'open' }, `Anfang ${'x'.repeat(16000)}\n\n## Verlauf\n\n${'- n\n'.repeat(4000)}- Ende\n`));
    expect(zeileAusRepo?.beschreibung).toHaveLength(10000);
    expect(zeileAusRepo?.beschreibung?.startsWith('Anfang x')).toBe(true);
    expect(zeileAusRepo?.beschreibung?.endsWith('x…')).toBe(true);
    expect(zeileAusRepo?.verlauf?.startsWith('…')).toBe(true);
    expect(zeileAusRepo?.verlauf?.endsWith('- Ende')).toBe(true);
    const emoji = gelesen(ideeText({}, '😀'.repeat(12000)))?.beschreibung ?? '';
    expect([...emoji]).toHaveLength(10000);
    expect(emoji).not.toMatch(/\p{Surrogate}/u);
  });

  it('erfasster Text mit Backslash kommt unverändert aus der Datei zurück', () => {
    const text = '\\# Titel\n# Titel\n\\\\--- x\n  \\# eingerückt\n\\normal';
    const plan = planen(eingabe({ erfassungen: [erfassung('19', { titel: 'T', beschreibung: text })], format }));
    expect(gelesen(plan.commits[0]?.inhalt ?? '')?.beschreibung).toBe(text);
  });

  it('nach dem Update anders gelesene Zeilen: nur still nachgezogen, keine Meldung', () => {
    const lang = datei('ideen/a.md', ideeText({ title: 'A', status: 'open' }, 'x'.repeat(16000)));
    const aktiv = datei('ideen/b.md', ideeText({ title: 'B', status: 'active' }));
    const plan = planen(
      eingabe({
        repoDateien: [lang, aktiv],
        ideen: [
          zeile('a', 'ideen/a.md', { titel: 'A', blob_sha: lang.sha, beschreibung: `…${'x'.repeat(9999)}` }),
          zeile('b', 'ideen/b.md', { titel: 'B', blob_sha: aktiv.sha, beschreibung: 'Worum es geht.' }),
        ],
        format,
      }),
    );
    expect(plan.upserts.map((u) => [u.id, u.status, u.still])).toEqual([['a', 'offen', true], ['b', 'geplant', true]]);
    expect(plan.ereignisse).toEqual([]);
    expect(plan.commits).toEqual([]);
  });
});

describe('Kommentar hinter einem Wert in Anführungszeichen (COPI-281)', () => {
  it.each(['"done" # fertig', "'superseded' # x"])('status: %s gilt als erledigt, keine Entscheidung überschreibt ihn', (wert) => {
    const plan = nachEntscheidung(`---\nstatus: ${wert}\n---\nText.\n`, 'verworfen');
    expect(plan.commits).toEqual([]);
    expect(plan.upserts[0]?.status).toBe('erledigt');
  });

  it("status: 'planned' # x gilt als geplant", () => {
    const plan = planen(eingabe({ repoDateien: [datei('ideen/a.md', "---\nstatus: 'planned' # x\n---\n")] }));
    expect(plan.upserts[0]?.status).toBe('geplant');
  });

  it('gilt auch für title, cockpit_id, source und cockpit_erfassung', () => {
    expect(frontmatterLesen('---\ntitle: "A # B" # x\n---\n').daten.title).toBe('A # B');
    for (const feld of ['source: "cockpit:erfassung-17" # x', "cockpit_erfassung: '17' # x"]) {
      const inhalt = `---\ntitle: 'Neu' # x\ncockpit_id: "eigene" # x\n${feld}\n---\n`;
      const plan = planen(eingabe({ repoDateien: [datei('ideen/neu.md', inhalt)], erfassungen: [erfassung('17', { titel: 'Neu' })] }));
      expect(plan.commits).toEqual([]);
      expect(plan.quittungen).toEqual([{ idee: 'eigene', erfassung: '17', vorgang_id: 'eigene' }]);
      expect(plan.upserts[0]?.titel).toBe('Neu');
    }
  });
});

describe('Nachbesserungen aus der Prüfung (COPI-281)', () => {
  it.each(['a\r\nb\n\n\n', 'a\rb\n\n\n'])('LF-Kopf, CR im Text ohne ## Verlauf: Leerzeilen am Ende bleiben (%j)', (text) => {
    const inhalt = nachEntscheidung(`---\nstatus: open\nupdated: 2026-12-16\n---\n${text}`, 'verworfen').commits[0]?.inhalt ?? '';
    expect(inhalt.startsWith(`---\nstatus: rejected\nupdated: 2026-12-16\n---\n${text}## Verlauf`)).toBe(true);
  });

  it.each([
    ['Flow-Mapping', '{status: open}'],
    ['ganz eingerückt', '  title: A\n  status: open'],
    ['eingerückt nach Kommentar', '# x\n\n  status: open'],
  ])('Kopf als %s: felderSetzen und ticketsEintragen liefern null', (_name, kopf) => {
    const inhalt = `---\n${kopf}\n---\nText.\n`;
    expect(felderSetzen(inhalt, { status: 'planned' })).toBeNull();
    expect(ticketsEintragen(inhalt, ['ABC-7'])).toBeNull();
  });

  const ticket: Auftrag = { id: '1', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-7', url: 'https://x.example/ABC-7', erledigt_am: JETZT };

  it('Status nicht eindeutig, tickets eindeutig: nur das Ticket wird eingetragen', () => {
    const vorher = '---\nstatus: open\nstatus: open\n---\nText.\n';
    const plan = nachEntscheidung(vorher, 'verworfen', { auftraege: [ticket] });
    expect(plan.commits.map((c) => c.inhalt)).toEqual(['---\nstatus: open\nstatus: open\ntickets: [ABC-7]\n---\nText.\n']);
    expect(plan.commits[0]?.nachricht).toContain('Ticket ABC-7 eingetragen');
    expect(plan.konflikte).toEqual([]);
    expect(plan.ereignisse).toEqual([]);
    expect(plan.hinweise).toHaveLength(1);
  });

  it('auch tickets nicht eindeutig: kein Commit, zwei Hinweise', () => {
    const plan = nachEntscheidung('---\n{status: open}\n---\n', 'verworfen', { auftraege: [ticket] });
    expect(plan.commits).toEqual([]);
    expect(plan.konflikte).toEqual([]);
    expect(plan.hinweise).toHaveLength(2);
  });
});

/** Eine längst gelöschte Zeile: `wissen.idee` ist nicht leer, also kein erster Lauf (der meldet keine Repo-Dateien). */
const ALT_GELOESCHT = zeile('laengst-weg', 'ideen/laengst-weg.md', { geloescht: true });

function zeile(id: string, pfad: string, extra: Partial<IdeeZeile> & { geloescht?: boolean } = {}): IdeeZeile {
  const { geloescht, ...rest } = extra;
  return {
    id,
    pfad,
    titel: `Idee ${id}`,
    beschreibung: 'Worum es geht.',
    bereich: null,
    status: 'offen',
    verlauf: null,
    erstellt_von_konto: null,
    blob_sha: null,
    konflikt: null,
    geloescht_am: geloescht === true ? '2026-12-01T00:00:00.000Z' : null,
    geloescht_von: geloescht === true ? 'wissen-sync' : null,
    ...rest,
  };
}

describe('Rückmeldung an das Fachschema', () => {
  const inhalt = ideeText({ title: 'Suche', status: 'planned' });
  const zeile = (teil: Partial<IdeeZeile> = {}): IdeeZeile => {
    const [upsert] = planen(eingabe({ repoDateien: [datei('ideen/suche.md', inhalt)] })).upserts;
    if (upsert === undefined) throw new Error('kein Upsert');
    return { ...upsert, ...teil };
  };
  const auftrag = (teil: Partial<Auftrag>): Auftrag => ({
    id: '1', vorgang_id: 'suche', faehigkeit: 'ticket', schluessel: 'ABC-1', url: 'https://beispiel.atlassian.net/browse/ABC-1', erledigt_am: JETZT, ...teil,
  });

  it('nimmt den jüngsten https-Link des Auftrags „Ticket“, andere Fähigkeiten und Adressen nicht', () => {
    const auftraege = [
      auftrag({ faehigkeit: 'anderes', url: 'https://x.example/falsch' }),
      auftrag({ url: 'http://x.example/falsch' }),
      auftrag({ url: `https://x.example/${'x'.repeat(2000)}` }),
      auftrag({ url: 'https://x.example/neu' }),
      auftrag({ url: 'https://x.example/alt' }),
    ];
    const plan = planen(eingabe({ repoDateien: [datei('ideen/suche.md', inhalt)], ideen: [zeile()], auftraege }));
    expect(plan.rueckmeldungen).toEqual([{ id: 'suche', entscheidung: null, entschieden_am: null, ticket_url: 'https://x.example/neu' }]);
  });

  it('auch für gelöschte Zeilen; ein unbekannter Wert leert die Entscheidung; Gleiches wird nicht noch einmal geschrieben', () => {
    const weg = zeile({ geloescht_am: JETZT, geloescht_von: 'wissen-sync', entscheidung: 'geplant', entschieden_am: '2026-12-16T09:30:00.000Z' });
    expect(planen(eingabe({ ideen: [weg], entscheidungen: [entscheidung('suche', 'geplant')] })).rueckmeldungen).toEqual([]);
    expect(planen(eingabe({ ideen: [weg], entscheidungen: [entscheidung('suche', 'unbekannt')] })).rueckmeldungen).toEqual([
      { id: 'suche', entscheidung: null, entschieden_am: null, ticket_url: null },
    ]);
  });

  it('nur das Übertragen einer Entscheidung ist „still“, eine Rücknahme im Repo nicht', () => {
    const start = eingabe({ repoDateien: [datei('ideen/suche.md', inhalt)], ideen: [zeile()], entscheidungen: [entscheidung('suche', 'verworfen')] });
    const erster = planen(start);
    expect(erster.upserts.map((u) => u.still)).toEqual([true]);
    const zurueck = planen({ ...anwenden(start, erster), entscheidungen: [] });
    expect(zurueck.commits).toHaveLength(1);
    expect(zurueck.upserts.map((u) => u.still)).toEqual([undefined]);
  });
});

describe('Nachziehen nach verlorenem Speichern', () => {
  const rumpf = `Text.\n\n## Verlauf\n\n${'- Notiz\n'.repeat(2000)}`;
  const vorher = eingabe({ repoDateien: [datei('ideen/suche.md', ideeText({ title: 'Suche', status: 'open' }, rumpf))] });
  const start: Eingabe = { ...anwenden(vorher, planen(vorher)), entscheidungen: [entscheidung('suche', 'verworfen', 'Zu teuer.')] };
  const commit = planen(start).commits[0];
  const nachgezogen = (inhalt: string): IdeeZeile | undefined => planen({ ...start, repoDateien: [datei('ideen/suche.md', inhalt)] }).upserts[0];

  it('auch bei gekapptem Verlauf still; ein von Hand geänderter Eintrag oder früherer Verlauf nicht', () => {
    const geschrieben = commit?.inhalt ?? '';
    expect(nachgezogen(geschrieben)).toMatchObject({ status: 'verworfen', still: true });
    expect(nachgezogen(geschrieben.replace('Zu teuer.', 'Doch nicht.'))?.still).toBeUndefined();
    expect(nachgezogen(geschrieben.replace(/- Notiz\n(?=- 2026)/, '- Notiz von Hand\n'))?.still).toBeUndefined();
  });
});

describe('Tickets aus der Datei (COPI-281)', () => {
  const lesen = (feld: string): string | null => ticketsAusRepo(frontmatterLesen(`---\ntitle: A\n${feld}\nstatus: open\n---\n`).roh.tickets);

  it.each([
    ['Liste', 'tickets: [ABC-1071, ABC-266]', 'ABC-1071, ABC-266'],
    ['Liste mit Anführungszeichen und Kommentar', 'tickets: ["ABC-1", \'ABC-2\'] # siehe [X-9]', 'ABC-1, ABC-2'],
    ['Liste über mehrere Zeilen', 'tickets: [ABC-1, # alt\n  ABC-2,\n]', 'ABC-1, ABC-2'],
    ['einzelner Wert', 'tickets: ABC-1 # alt', 'ABC-1'],
    ['Aufzählung als Text', 'tickets: "ABC-1, ABC-2"', 'ABC-1, ABC-2'],
    ['Blockliste', 'tickets:\n  - ABC-1\n  - "ABC-2" # alt\n  # - ABC-3', 'ABC-1, ABC-2'],
    ['Blockliste ohne Einzug', 'tickets:\n- ABC-1\n- ABC-2', 'ABC-1, ABC-2'],
    ['klein geschrieben und doppelt', 'tickets: [abc-1, ABC-1]', 'ABC-1'],
    ['nur, was wie ein Schlüssel aussieht', 'tickets: [ABC-1, siehe ABC-2, "<b>", ABC-0, https://x.example/ABC-7]', 'ABC-1'],
    ['leer', 'tickets:', null],
    ['leere Liste', 'tickets: []', null],
    ['null', 'tickets: null', null],
    ['kein Schlüssel dabei', 'tickets: [später]', null],
    ['Feld fehlt', 'tags: [ABC-1]', null],
  ])('%s', (_, feld, erwartet) => {
    expect(lesen(feld)).toBe(erwartet);
  });

  it('höchstens 500 Zeichen, nur ganze Schlüssel, dann …', () => {
    const viele = Array.from({ length: 200 }, (_, i) => `ABC-${String(1000 + i)}`);
    const text = lesen(`tickets: [${viele.join(', ')}]`) ?? '';
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).toMatch(/^(ABC-\d{4}, )+…$/);
    expect(lesen(`tickets: [${viele.slice(0, 50).join(', ')}]`)).toBe(viele.slice(0, 50).join(', '));
  });

  const inhalt = ideeText({ title: 'A', status: 'open', tickets: '[ABC-1]' });
  const d = datei('ideen/a.md', inhalt);
  const stand = zeile('a', 'ideen/a.md', { titel: 'A', blob_sha: d.sha });

  it('eine Zeile ohne die Spalte wird still gefüllt, danach ist nichts mehr zu tun', () => {
    const { erster, zweiter } = zweimal(eingabe({ repoDateien: [d], ideen: [stand] }));
    expect(erster.upserts).toEqual([{ ...stand, tickets: 'ABC-1', still: true }]);
    expect([erster.ereignisse, erster.commits]).toEqual([[], []]);
    nichtsZuTun(zweiter);
  });

  it('nur die Tickets in der Datei geändert: still; zusammen mit dem Titel: nicht', () => {
    const mit = { ...stand, tickets: 'ABC-1' };
    const still = (text: string): boolean | undefined => planen(eingabe({ repoDateien: [datei('ideen/a.md', text)], ideen: [mit] })).upserts[0]?.still;
    expect(still(inhalt.replace('[ABC-1]', '[ABC-1, ABC-2]'))).toBe(true);
    expect(still(inhalt.replace('tickets: [ABC-1]\n', ''))).toBe(true);
    expect(still(inhalt.replace('[ABC-1]', '[ABC-2]').replace('title: A', 'title: B'))).toBeUndefined();
  });

  it('auch neben einem schon gemeldeten Konflikt: still gefüllt, keine zweite Meldung, blob_sha bleibt', () => {
    const start = eingabe({ repoDateien: [datei('ideen/a.md', inhalt.replace('Worum', 'Überarbeitet, worum'))], ideen: [stand], entscheidungen: [entscheidung('a', 'geplant')] });
    const danach = anwenden(start, planen(start));
    const ohne = { ...danach, ideen: danach.ideen.map((z) => ({ ...z, tickets: null })) };
    const plan = planen(ohne);
    expect(plan.upserts).toEqual([expect.objectContaining({ tickets: 'ABC-1', blob_sha: d.sha, still: true })]);
    expect(plan.ereignisse).toEqual([]);
    nichtsZuTun(planen(anwenden(ohne, plan)));
  });
});

describe('Tickets von Hand und ein Konflikt (COPI-281)', () => {
  const inhalt = ideeText({ title: 'A', status: 'open', updated: '2026-12-01' });
  const d = datei('ideen/a.md', inhalt);
  const stand = zeile('a', 'ideen/a.md', { titel: 'A', blob_sha: d.sha });
  const vonHand = inhalt.replace('Worum', 'Überarbeitet, worum');
  const mit = (tickets: string, text = vonHand): string => text.replace('status: open\n', `status: open\n${tickets}\n`);
  const lauf = (text: string, ideen: IdeeZeile[]) => {
    const start = eingabe({ repoDateien: [datei('ideen/a.md', text)], ideen, entscheidungen: [entscheidung('a', 'geplant')] });
    const plan = planen(start);
    return { plan, ideen: anwenden(start, plan).ideen };
  };

  it('Tickets und „updated“ ändern den gemeldeten Stand nicht, der Text schon', () => {
    let { plan, ideen } = lauf(vonHand, [stand]);
    expect(plan.ereignisse).toHaveLength(1);
    for (const text of [mit('tickets: [ABC-1]'), mit('tickets:\n  - ABC-1\n  - ABC-2'), mit('tickets: [ABC-3]').replace('2026-12-01', '2026-12-16'), vonHand]) {
      ({ plan, ideen } = lauf(text, ideen));
      expect([plan.ereignisse, plan.commits]).toEqual([[], []]);
      expect(plan.upserts.map((u) => u.still)).toEqual([true]);
      nichtsZuTun(lauf(text, ideen).plan);
    }
    expect(lauf(mit('tickets: [ABC-1]').replace('Überarbeitet', 'Neu'), ideen).plan.ereignisse).toHaveLength(1);
  });

  it('eine Marke aus 0.4.0 (Blob der ganzen Datei) gilt weiter: still umgestellt, keine zweite Meldung', () => {
    const text = mit('tickets: [ABC-1]');
    const alteMarke = `${blobSha(text)}|2026-12-16T09:30:00.000Z|geplant`;
    const erster = lauf(text, [{ ...stand, konflikt: alteMarke }]);
    expect(erster.plan.ereignisse).toEqual([]);
    expect(erster.plan.upserts).toEqual([expect.objectContaining({ tickets: 'ABC-1', still: true })]);
    nichtsZuTun(lauf(text, erster.ideen).plan);
  });
});

describe('Branch steht zu lange (COPI-281)', () => {
  const id = 'c'.repeat(40);
  const alt = (timestamp: unknown, sha: unknown = id) => branchHaengt({ id: sha, timestamp }, '2026-12-16T10:00:00.000Z');

  it.each([
    ['31 Minuten', '2026-12-16T09:29:00Z', true],
    ['genau 30 Minuten', '2026-12-16T09:30:00Z', false],
    ['31 Minuten, mit Zeitzone', '2026-12-16T10:29:00+01:00', true],
    ['29 Minuten, mit Zeitzone', '2026-12-16T10:31:00+01:00', false],
    ['westliche Zeitzone', '2026-12-16T04:29:00-05:00', true],
    ['in der Zukunft', '2026-12-16T11:00:00Z', false],
  ])('%s', (_, timestamp, haengt) => {
    const ergebnis = alt(timestamp);
    expect(ergebnis.hinweis).toBeNull();
    expect(ergebnis.meldung).toEqual(
      haengt
        ? { schluessel: `speichern-haengt:${id}`, rumpf: { schluessel: 'wissen.speichern-haengt', daten: { titel: 'Änderungen warten seit über 30 Minuten im Repo auf die Übernahme' } } }
        : null,
    );
  });

  it.each([['2026-12-16T09:00:00'], ['gestern'], [''], [undefined], [1765875600], ['2026-13-45T09:00:00Z']])('Zeitpunkt %j ist nicht lesbar: keine Meldung, ein Hinweis', (timestamp) => {
    expect(alt(timestamp)).toEqual({ meldung: null, hinweis: expect.stringContaining('nicht lesbar') as string });
  });

  it('ohne Commit oder mit fremder SHA: keine Meldung, ein Hinweis', () => {
    expect(alt('2026-12-16T09:00:00Z', 'x').meldung).toBeNull();
    expect(branchHaengt(undefined, JETZT)).toEqual({ meldung: null, hinweis: expect.any(String) as string });
  });
});

describe.each(['standard', 'wissensbasis'] as const)('Entscheidung „erledigt“, Format %s', (format) => {
  const GEPLANT = '2026-12-10T08:00:00.000Z';
  const ERLEDIGT = '2026-12-16T09:30:00.000Z';
  const start = (felder: Record<string, string>, teil: Partial<Eingabe> = {}): Eingabe => {
    const vorher = eingabe({ format, repoDateien: [datei('ideen/suche.md', ideeText({ title: 'Suche', ...felder }))] });
    return { ...anwenden(vorher, planen(vorher)), ...teil };
  };
  const status = (stand: Eingabe): unknown => frontmatterLesen(stand.repoDateien[0]?.inhalt ?? '').daten.status;
  const verlauf = (stand: Eingabe): string => (stand.repoDateien[0]?.inhalt ?? '').split('## Verlauf')[1]?.trim() ?? '';

  it('schreibt done und den Eintrag, danach nichts mehr', () => {
    const { erster, zweiter, danach } = zweimal(start({ status: 'planned', tickets: '[ABC-1]' }, { entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] }));
    expect([status(danach), verlauf(danach)]).toEqual(['done', `- ${ERLEDIGT} · Entscheidung: erledigt · Erika Beispiel`]);
    expect(erster.commits[0]?.nachricht).toMatch(/^wissen\(ideen\): „Suche“ erledigt\n\nWarum: /);
    expect(erster.ereignisse).toEqual([]);
    nichtsZuTun(zweiter);
  });

  it('zurückgenommen: die frühere Entscheidung gilt wieder', () => {
    const geplant = entscheidung('suche', 'geplant', null, GEPLANT);
    const eins = zweimal(start({ status: 'open' }, { entscheidungen: [geplant] })).danach;
    const zwei = zweimal({ ...eins, entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] }).danach;
    expect(status(zwei)).toBe('done');
    const { zweiter, danach } = zweimal({ ...zwei, entscheidungen: [geplant] });
    expect(status(danach)).toBe('planned');
    nichtsZuTun(zweiter);
  });

  it.each([
    ['mit Tickets wieder geplant', { status: 'planned', tickets: '[ABC-1]' }, 'planned'],
    ['ohne Tickets offen', { status: 'planned' }, 'open'],
  ])('zurückgenommen, ohne frühere Entscheidung im Cockpit: %s', (_, felder, soll) => {
    const eins = zweimal(start(felder, { entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] })).danach;
    const { zweiter, danach } = zweimal({ ...eins, entscheidungen: [] });
    expect([status(danach), verlauf(danach).split('\n').at(-1)]).toEqual([soll, `- ${JETZT} · Entscheidung zurückgenommen`]);
    nichtsZuTun(zweiter);
  });

  it('über den Branch: nach der Rücknahme gleich neu entschieden ist kein Konflikt', () => {
    let stand = zweimal(start({ status: 'planned', tickets: '[ABC-1]' }, { entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] })).danach;
    const geschrieben = planen({ ...stand, schreibweg: 'branch', entscheidungen: [] });
    expect(geschrieben.commits).toHaveLength(1);
    // Der Branch ist übernommen, die Zeile noch alt, und im Cockpit gilt schon das nächste.
    stand = { ...anwenden(stand, { ...geschrieben, upserts: [] }), schreibweg: 'branch', entscheidungen: [entscheidung('suche', 'verworfen', 'Doch nicht.', '2026-12-16T11:00:00.000Z')] };
    const plan = planen(stand);
    expect([plan.konflikte, plan.commits]).toEqual([[], []]);
    expect(planen(anwenden(stand, plan)).commits).toHaveLength(1);
  });

  it.each(['superseded', 'archived'])('nach „erledigt“ von Hand auf %s gesetzt: die Rücknahme ändert die Datei nicht', (wort) => {
    const eins = zweimal(start({ status: 'planned', tickets: '[ABC-1]' }, { entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] })).danach;
    const vonHand = { ...eins, repoDateien: [datei('ideen/suche.md', (eins.repoDateien[0]?.inhalt ?? '').replace('status: done', `status: ${wort}`))] };
    nichtsZuTun(planen({ ...anwenden(vonHand, planen(vonHand)), entscheidungen: [] }));
  });

  it('über den Branch: nach der Rücknahme von „geplant“ von Hand auf planned gesetzt ist ein Konflikt', () => {
    const eins = zweimal(start({ status: 'open' }, { entscheidungen: [entscheidung('suche', 'geplant', null, GEPLANT)] })).danach;
    const zurueck = anwenden(eins, { ...planen({ ...eins, schreibweg: 'branch', entscheidungen: [] }), upserts: [] });
    const vonHand = datei('ideen/suche.md', (zurueck.repoDateien[0]?.inhalt ?? '').replace('status: open', 'status: planned'));
    expect(planen({ ...zurueck, repoDateien: [vonHand], schreibweg: 'branch', entscheidungen: [entscheidung('suche', 'verworfen', 'Doch nicht.', ERLEDIGT)] }).konflikte).toHaveLength(1);
  });

  it('von Hand gesetztes done bleibt, auch wenn eine frühere Entscheidung zurückgenommen wird', () => {
    const geplant = entscheidung('suche', 'geplant', null, GEPLANT);
    const eins = zweimal(start({ status: 'open' }, { entscheidungen: [geplant] })).danach;
    const alt = eins.repoDateien[0]?.inhalt ?? '';
    const vonHand = { ...eins, repoDateien: [datei('ideen/suche.md', alt.replace('status: planned', 'status: done'))] };
    const nach = anwenden(vonHand, planen(vonHand));
    nichtsZuTun(planen({ ...nach, entscheidungen: [] }));
    nichtsZuTun(planen({ ...nach, entscheidungen: [entscheidung('suche', 'erledigt', null, ERLEDIGT)] }));
  });
});
