/**
 * Das Paket, wie es der Installer des Kerns aus dem Repo holt, aber aus dem Arbeitsbaum gebaut: alle Dateien, die git
 * kennt oder kennen würde. Ohne Netz und ohne Datenbank. Kein Testfall.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import type { Paket } from '@stefan39/cockpit/installer/paket';

export const COMMIT = 'a'.repeat(40);

/**
 * `wurzel` ist der Arbeitsbaum oder der Ordner eines früheren Stands (`test/fixtures/<version>`). `alsVersion` ersetzt die
 * Version im Manifest: der Installer nimmt anderen Inhalt nur unter einer höheren an.
 */
export function paketLesen(wurzel = '.', alsVersion?: string): Paket {
  const lesen = (pfad: string): Buffer => {
    const inhalt = readFileSync(path.join(wurzel, pfad));
    if (pfad !== 'cockpit-modul.yaml' || alsVersion === undefined) return inhalt;
    return Buffer.from(inhalt.toString('utf8').replace(/^version: .*$/m, `version: ${alsVersion}`));
  };
  const pfade = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: wurzel, encoding: 'utf8' })
    .split('\0')
    .filter((pfad) => pfad !== '' && existsSync(path.join(wurzel, pfad)))
    .sort();
  const dateien = new Map(
    pfade.filter((pfad) => pfad === 'cockpit-modul.yaml' || pfad.endsWith('.sql')).map((pfad) => [pfad, lesen(pfad).toString('utf8')]),
  );
  const summe = createHash('sha256');
  for (const pfad of pfade) {
    summe.update(`${pfad}\0`).update(lesen(pfad)).update('\n');
  }
  const { version } = parse(dateien.get('cockpit-modul.yaml') ?? '') as { version: string };
  return {
    quelle: { besitzer: 'Stefan39', repo: 'cockpit-modul-wissen', fremd: false },
    version,
    commit: COMMIT,
    inhaltSumme: summe.digest('hex'),
    dateien,
    // Alle Dateien: der Installer (ab 2.10) holt daraus die Vorlagen, die das Manifest bei einem Agenten nennt.
    roh: new Map(pfade.map((pfad) => [pfad, lesen(pfad)])),
    pfade,
  };
}
