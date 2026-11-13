// Recorre dist/ a mano en vez de depender de los globs de `node --test`: así
// la lista de pruebas que corre es explícita y no cambia con la versión de Node.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (entry.name.endsWith('.test.js')) out.push(full);
  }
  return out;
}

let files = [];
try {
  files = collect(dist);
} catch {
  // dist/ inexistente: se trata igual que "sin pruebas".
}
if (files.length === 0) {
  // Un `npm test` que no corre ninguna prueba no puede pasar.
  console.error('No se encontró ningún *.test.js en dist/.');
  process.exit(1);
}
// Las pruebas de estos scripts (check-pack) corren con las del CLI para que
// también pasen por la matriz de Node de CI.
const scriptTests = readdirSync(here).filter((name) => name.endsWith('.test.mjs')).map((name) => join(here, name));
const result = spawnSync(process.execPath, ['--test', ...files, ...scriptTests], { stdio: 'inherit' });
process.exit(result.status ?? 1);
