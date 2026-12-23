import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The browser loads these files directly from public, outside Next's hashed bundles.
const version = createHash('sha256');
for (const file of ['farm.js', 'farm.css', 'i18n/main.json']) {
  version.update(readFileSync(join(process.cwd(), 'public', file)));
}
const revision = version.digest('hex').slice(0, 16);
export const farmScript = `/farm.js?v=${revision}`;
export const farmStyles = `/farm.css?v=${revision}`;
