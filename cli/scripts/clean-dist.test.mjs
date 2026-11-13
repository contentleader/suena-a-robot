import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./clean-dist.mjs', import.meta.url));
const PKG = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));

test('clean-dist borra dist/ con todo lo que tenga, incluido un .js que ya no sale de ninguna fuente', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cl-clean-'));
  const dist = join(root, 'dist');
  await mkdir(join(dist, 'commands'), { recursive: true });
  await writeFile(join(dist, 'modulo-renombrado.js'), 'viejo');
  await writeFile(join(dist, 'commands', 'otro.js'), 'viejo');
  const r = spawnSync(process.execPath, [SCRIPT, dist], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(dist), false);
});

test('clean-dist sin dist/ no falla', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cl-clean-'));
  const r = spawnSync(process.execPath, [SCRIPT, join(root, 'dist')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('build limpia dist/ antes de compilar, con Node y no con rm (también en Windows)', () => {
  assert.equal(PKG.scripts.build, 'node scripts/clean-dist.mjs && tsc -p .');
});

test('package.json trae keywords y bugs para la página de npm', () => {
  assert.deepEqual(PKG.keywords, ['español', 'contenido', 'marketing', 'cli', 'ia']);
  assert.deepEqual(PKG.bugs, { url: 'https://github.com/contentleader/suena-a-robot/issues' });
});
