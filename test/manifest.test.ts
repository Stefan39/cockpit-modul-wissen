/**
 * Das Manifest gegen den Validator des Kerns (ohne Datenbank): Schema, Kernversion, Rechte an den Eingriffen und die
 * Werte, die View und Manifest gemeinsam kennen müssen.
 */
import { existsSync, readFileSync } from 'node:fs';
import { satisfies } from 'semver';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { manifestAusText, type ModulManifest } from '@stefan39/cockpit/module/manifest/schema';
import { KERN_VERSION, MANIFEST_DATEI, VIEW_DATEIEN } from './hilfen.js';

const TEXT = readFileSync(MANIFEST_DATEI, 'utf8');
const PAKET = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; license: string };

function geprueft(): ModulManifest {
  const ergebnis = manifestAusText(TEXT);
  if (!ergebnis.ok) {
    throw new Error(ergebnis.grund);
  }
  return ergebnis.manifest;
}

describe('Manifest cockpit-modul.yaml', () => {
  it('ist für den Validator des Kerns gültig', () => {
    const ergebnis = manifestAusText(TEXT);
    expect(ergebnis.ok ? 'gültig' : ergebnis.grund).toBe('gültig');
  });

  it('passt zur installierten Kernversion und zum Paket', () => {
    const manifest = geprueft();
    expect(satisfies(KERN_VERSION, manifest.kern)).toBe(true);
    expect(manifest.kern).toBe('>=2.10.0');
    expect(manifest.version).toBe('0.6.0');
    expect(manifest.version).toBe(PAKET.version);
    expect(manifest.lizenz).toBe(PAKET.license);
  });

  it('ist ein Fachmodul „wissen“ mit Liste+Detail, Erfassen und Entscheiden', () => {
    const manifest = geprueft();
    expect(manifest.kennung).toBe('wissen');
    expect(manifest.art).toBe('fach');
    const ansicht = manifest.ansicht;
    expect(ansicht?.ansicht).toBe('liste-detail');
    expect(ansicht?.eingriffe).toEqual(['erfassen', 'entscheiden', 'beauftragen']);
    expect(ansicht?.fach).toEqual({ schema: 'wissen', mindestens: 5 });
    expect(ansicht?.rollen).toEqual(['betriebs_admin', 'betrieb_mitarbeiter']);
    expect(manifest.agenten.map((agent) => [agent.kennung, agent.datenbank])).toEqual([['wissen-sync', true]]);
    expect(manifest.quelle).toBe('git+https://github.com/Stefan39/cockpit-modul-wissen.git');
  });

  it('bindet Erfassen und Entscheiden an die eigenen Rechte', () => {
    const manifest = geprueft();
    expect(manifest.rechte.map((recht) => recht.kennung)).toEqual(['ideen_erfassen', 'ideen_entscheiden', 'ticket_erzeugen']);
    expect(manifest.ansicht?.erfassen?.recht).toBe('ideen_erfassen');
    expect(manifest.ansicht?.entscheidung?.recht).toBe('ideen_entscheiden');
    expect(manifest.ansicht?.entscheidung?.aufgabe).toBe(true);
    expect(manifest.ansicht?.entscheidung?.hinweis).toContain('erledigt');
    expect(manifest.widgets.map((widget) => [widget.kennung, widget.recht, widget.quelle.view])).toEqual([['offen', 'ideen_entscheiden', 'v_modul_wissen_widget_offen']]);
  });

  it('beauftragt „Ticket erzeugen“ beim Modul Tickets, nur an geplanten Ideen', () => {
    const [eintrag, ...rest] = geprueft().ansicht?.auftraege ?? [];
    expect(rest).toEqual([]);
    expect(eintrag).toMatchObject({
      kennung: 'ticket',
      an: 'tickets.ticket',
      label: 'Ticket erzeugen',
      recht: 'ticket_erzeugen',
      wenn: { spalte: 'stand', werte: ['Geplant', 'Umgesetzt?'] },
      titel: 'titel',
      beschreibung: 'beschreibung',
      domains_aus: 'ticketsystem',
    });
    expect(eintrag?.domains).toBeUndefined();
    expect(eintrag?.hinweis).toContain('Stehen unter ‚Tickets im Repo‘ schon welche, brauchen Sie kein neues.');
    expect(geprueft().ansicht?.spalten.find((spalte) => spalte.name === 'tickets')).toEqual({ name: 'tickets', label: 'Tickets im Repo' });
    // Genau das Wort, das die View in `stand` liefert.
    expect(readFileSync(VIEW_DATEIEN[0], 'utf8')).toContain("WHEN 'geplant' THEN 'Geplant'");
    expect(readFileSync(VIEW_DATEIEN[0], 'utf8')).toContain("WHEN 'umgesetzt' THEN 'Umgesetzt?'");
  });

  it('filtert nach Stand und Bereich; die Domain des Ticketlinks kommt aus der Einstellung', () => {
    const ansicht = geprueft().ansicht;
    expect(ansicht?.filter).toEqual(['stand', 'bereich']);
    const spalte = ansicht?.spalten.find((eintrag) => eintrag.name === 'ticket');
    expect(spalte).toMatchObject({ format: 'link', domains_aus: 'ticketsystem' });
    expect(spalte?.domains).toBeUndefined();
  });

  it('fragt nur nach dem Ticketsystem: Pflicht, Text, mit atlassian.net vorbelegt', () => {
    expect(geprueft().einstellungen).toEqual([
      { kennung: 'ticketsystem', label: 'Domain des Ticketsystems', typ: 'text', pflicht: true, standard: 'atlassian.net' },
    ]);
  });

  it('verlangt eine Begründung genau bei „nicht ausgereift“ und „verworfen“ (F3)', () => {
    const optionen = geprueft().ansicht?.entscheidung?.optionen ?? [];
    expect(optionen.map((option) => [option.wert, option.begruendung ?? null, option.wenn])).toEqual([
      ['geplant', null, ['offen', 'nicht_ausgereift', 'geplant']],
      ['erledigt', null, ['offen', 'nicht_ausgereift', 'geplant']],
      ['nicht_ausgereift', 'pflicht', ['offen', 'nicht_ausgereift']],
      ['verworfen', 'pflicht', ['offen', 'nicht_ausgereift']],
    ]);
  });

  it('meldet die fünf Ereignisarten mit ihrer Schwere', () => {
    expect(geprueft().ereignisse.map((ereignis) => [ereignis.kennung, ereignis.schwere, ereignis.recht ?? null])).toEqual([
      ['idee-neu', 'achtung', 'ideen_entscheiden'],
      ['idee-zurueck', 'achtung', null],
      ['konflikt', 'stoerung', null],
      ['speichern-haengt', 'stoerung', null],
      ['tickets-gestoert', 'stoerung', null],
    ]);
  });

  it('jede Auswahl im Formular ist in der View als Bereich abgebildet', () => {
    const view = readFileSync(VIEW_DATEIEN[0], 'utf8');
    const bereich = geprueft().ansicht?.erfassen?.felder.find((feld) => feld.name === 'bereich');
    expect(bereich?.werte?.length).toBe(5);
    for (const wert of bereich?.werte ?? []) {
      expect(view).toContain(`WHEN '${wert.toLowerCase()}' THEN '${wert}'`);
    }
  });

  it('die Views zu Ansicht und Widget liegen im Paket', () => {
    const manifest = geprueft();
    for (const view of [manifest.ansicht?.view, ...manifest.widgets.map((widget) => widget.quelle.view)]) {
      expect(existsSync(`sql/views/${String(view)}.sql`)).toBe(true);
    }
  });

  it('erkennt ein Manifest am obersten Schlüssel (nicht als Block)', () => {
    expect((parse(TEXT) as { manifest: unknown }).manifest).toBe(1);
  });
});
