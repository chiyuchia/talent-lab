import { build } from 'esbuild';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

// Next copies root env files independently of output tracing. Strip only these
// generated copies; runtime secrets are supplied by the deployment environment.
const standalone = '.next/standalone';
for (const name of await readdir(standalone).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
})) {
  if (/^\.env(?:\.|$)/.test(name)) await rm(join(standalone, name));
}

await build({ entryPoints: ['scripts/init-db.ts'], bundle: true, platform: 'node',
  target: 'node24', format: 'esm', outfile: '.db-tools/init-db.mjs' });
