import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkText, scanRepo } from './check-public.mjs';

test('detecta una palabra prohibida sin distinguir mayúsculas', () => {
  assert.deepEqual(checkText('x.md', 'contentleader escribe, Zztercero publica'), [
    { path: 'x.md', line: 1, rule: 'zztercero' },
  ]);
});

const cases = [
  ['service_role', 'service_role'],
  ['sb_secret_abc', 'sb_secret_'],
  ['https://servicio.zzhost.example', 'zzhost.example'],
  ['persona@zzempresa.example', 'zzempresa'],
  ['/home/zzusuario/x', '/home/zzusuario'],
  ['cl_live_abcdefghijkl1234', 'real-looking-key'],
  ['AIza' + 'a'.repeat(35), 'google-key'],
  ['sk-ant-api03-x', 'anthropic-key'],
  ['ghp_' + 'a'.repeat(24), 'github-token'],
  ['-----BEGIN PRIVATE KEY-----', 'private-key'],
  ['proyecto abcdefghijklmnopqrst', 'abcdefghijklmnopqrst'],
  ['desplegado en Zzproveedor', 'zzproveedor'],
  ['npm_' + 'a'.repeat(30), 'npm-token'],
];
for (const [line, rule] of cases) {
  test(`regla ${rule}`, () => {
    const found = checkText('f.txt', line);
    assert.deepEqual(found.map((f) => f.rule), [rule]);
  });
}

test('las palabras no distinguen mayúsculas pero las llaves sí', () => {
  assert.equal(checkText('f', 'SERVICE_ROLE').length, 1);
  assert.equal(checkText('f', 'CL_LIVE_abcdefghijkl1234').length, 0);
});

test('los placeholders y la URL pública no casan con ninguna regla', () => {
  assert.deepEqual(checkText('f', 'Authorization: Bearer cl_live_xxxxxxxx'), []);
  assert.deepEqual(checkText('f', 'https://api.contentleader.ai/v1'), []);
});

test('reporta el número de línea', () => {
  const found = checkText('f', 'uno\ndos\nservice_role');
  assert.equal(found[0].line, 3);
});

test('scanRepo salta .git, node_modules, dist y binarios', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-public-'));
  await mkdir(join(root, 'a'));
  await mkdir(join(root, 'node_modules'));
  await mkdir(join(root, 'dist'));
  await mkdir(join(root, '.git'));
  await writeFile(join(root, 'README.md'), 'limpio\n');
  await writeFile(join(root, 'a', 'b.md'), 'service_role\n');
  await writeFile(join(root, 'node_modules', 'x.md'), 'service_role\n');
  await writeFile(join(root, 'dist', 'y.md'), 'service_role\n');
  await writeFile(join(root, '.git', 'z'), 'service_role\n');
  await writeFile(join(root, 'img.png'), 'service_role\n');
  const findings = await scanRepo(root);
  assert.deepEqual(findings, [{ path: 'a/b.md', line: 1, rule: 'service_role' }]);
});

test('scanRepo salta un archivo binario sin extensión conocida sin tronar', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-public-'));
  await writeFile(join(root, 'blob'), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28]));
  assert.deepEqual(await scanRepo(root), []);
});

test('el hallazgo no contiene el texto encontrado', () => {
  const text = ['AIza' + 'b'.repeat(35), 'ghp_' + 'c'.repeat(24), 'sk-ant-api03-zzz'].join('\n');
  const dump = JSON.stringify(checkText('f', text));
  for (const s of ['AIza', 'ghp_', 'sk-ant-']) assert.ok(!dump.includes(s));
});
