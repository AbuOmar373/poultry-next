import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Next bundles the UI. Public CSS and dictionaries share a cache revision
// with the preview entry, whose URL also identifies the live client to deployment probes.
const version = createHash('sha256');
const dictionaries = ['main', 'reports', 'forms', 'units', 'accounting'];
for (const file of ['farm.js', 'farm.css', ...dictionaries.map(name => 'i18n/' + name + '.json')]) {
  version.update(readFileSync(join(process.cwd(), 'public', file)));
}
const revision = version.digest('hex').slice(0, 16);
export const farmEntry = `/farm.js?v=${revision}`;
export const farmStyles = `/farm.css?v=${revision}`;
