import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, chmod } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

async function tmp() {
  return mkdtemp(join(tmpdir(), 'check-public-'));
}

test('un byte UTF-8 inválido no esconde una palabra prohibida', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.concat([Buffer.from('hola service_role '), Buffer.from([0xff])]));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 1, rule: 'service_role' }]);
});

test('un \\0 antes de una llave no esconde la llave', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.json'), Buffer.from('\0\nx cl_live_abcdefghijkl1234'));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.json', line: 2, rule: 'real-looking-key' }]);
});

test('UTF-16 con BOM se decodifica y se revisa (no queda limpio)', async () => {
  const root = await tmp();
  await writeFile(join(root, 'le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('un Zztercero', 'utf16le')]));
  const be = Buffer.from('un Zztercero', 'utf16le').swap16();
  await writeFile(join(root, 'be.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
  const rules = (await scanRepo(root)).map((f) => `${f.path}:${f.rule}`).sort();
  assert.deepEqual(rules, ['be.txt:zztercero', 'le.txt:zztercero']);
});

test('UTF-16LE sin BOM con una palabra prohibida', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.from('x zztercero y', 'utf16le'));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 1, rule: 'zztercero' }]);
});

test('UTF-16BE sin BOM con una llave armada por partes', async () => {
  const root = await tmp();
  const key = 'cl_' + 'live_' + 'abcdefghijkl1234';
  await writeFile(join(root, 'a.md'), Buffer.from('uno\n' + key, 'utf16le').swap16());
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 2, rule: 'real-looking-key' }]);
});

test('UTF-32LE sin BOM', async () => {
  const root = await tmp();
  const cps = [...'x zztercero'].map((c) => c.codePointAt(0));
  const buf = Buffer.alloc(cps.length * 4);
  cps.forEach((cp, i) => buf.writeUInt32LE(cp, i * 4));
  await writeFile(join(root, 'a.md'), buf);
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 1, rule: 'zztercero' }]);
});

test('BOM con número impar de bytes no truena y se revisa', async () => {
  const root = await tmp();
  const body = Buffer.from('un zztercero', 'utf16le').swap16();
  await writeFile(join(root, 'a.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), body, Buffer.from([0x00])]));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.txt', line: 1, rule: 'zztercero' }]);
});

test('un hallazgo visible en varias vistas no se duplica', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('zztercero', 'utf16le')]));
  await writeFile(join(root, 'b.md'), 'zztercero\n');
  assert.equal((await scanRepo(root)).length, 2);
});

test('un directorio que no se puede listar produce unreadable', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root lee todo');
  const root = await tmp();
  await mkdir(join(root, 'cerrado'));
  await chmod(join(root, 'cerrado'), 0o000);
  try {
    assert.deepEqual(await scanRepo(root), [{ path: 'cerrado', line: 0, rule: 'unreadable' }]);
  } finally {
    await chmod(join(root, 'cerrado'), 0o755);
  }
});

test('un archivo ilegible produce unreadable en línea 0', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root lee todo');
  const root = await tmp();
  await writeFile(join(root, 'secreto.md'), 'x');
  await chmod(join(root, 'secreto.md'), 0o000);
  assert.deepEqual(await scanRepo(root), [{ path: 'secreto.md', line: 0, rule: 'unreadable' }]);
});

test('se siguen los symlinks a archivos y un symlink roto es unreadable', async () => {
  const root = await tmp();
  const outside = await tmp();
  await writeFile(join(outside, 'real.md'), 'service_role\n');
  await symlink(join(outside, 'real.md'), join(root, 'link.md'));
  await symlink(join(root, 'no-existe'), join(root, 'roto.md'));
  const rules = (await scanRepo(root)).map((f) => `${f.path}:${f.line}:${f.rule}`).sort();
  assert.deepEqual(rules, ['link.md:1:service_role', 'roto.md:0:unreadable']);
});

test('no se entra a symlinks de directorios (sin ciclos ni salir del repo)', async () => {
  const root = await tmp();
  const outside = await tmp();
  await writeFile(join(outside, 'x.md'), 'service_role\n');
  await symlink(outside, join(root, 'dir'));
  await symlink(root, join(root, 'ciclo'));
  assert.deepEqual(await scanRepo(root), []);
});

test('reglas más anchas: github_pat_ y llaves con guiones', () => {
  assert.deepEqual(checkText('f', 'github_pat_' + 'A_1'.repeat(10)).map((f) => f.rule), ['github-token']);
  assert.deepEqual(checkText('f', 'cl_live_abc-def_ghijklm').map((f) => f.rule), ['real-looking-key']);
  assert.deepEqual(checkText('f', 'cl_live_xxxxxxxx'), []);
});

const SCRIPT = fileURLToPath(new URL('./check-public.mjs', import.meta.url));

test('modo script: directorio sucio sale 1 con ruta:línea regla y sin el texto', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'ok\nAIza' + 'z'.repeat(35) + '\n');
  const r = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'a.md:2 google-key\n');
});

test('modo script: directorio limpio sale 0 sin salida', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'limpio\n');
  const r = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('modo script invocado por un symlink también revisa', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'service_role\n');
  const link = join(await tmp(), 'cp.mjs');
  await symlink(SCRIPT, link);
  const r = spawnSync(process.execPath, [link, root], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});

test('el hallazgo no contiene el texto encontrado', () => {
  const text = ['AIza' + 'b'.repeat(35), 'ghp_' + 'c'.repeat(24), 'sk-ant-api03-zzz'].join('\n');
  const dump = JSON.stringify(checkText('f', text));
  for (const s of ['AIza', 'ghp_', 'sk-ant-']) assert.ok(!dump.includes(s));
});

test('cli/LICENSE idéntica a LICENSE: sin hallazgo; alterada: cli-license-copy', async () => {
  const root = await tmp();
  await mkdir(join(root, 'cli'));
  await writeFile(join(root, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 contentleader\n');
  await writeFile(join(root, 'cli', 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 contentleader\n');
  assert.deepEqual(await scanRepo(root), []);

  await writeFile(join(root, 'cli', 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 otra persona\n');
  assert.deepEqual(await scanRepo(root), [{ path: 'cli/LICENSE', line: 0, rule: 'cli-license-copy' }]);
});

test('sin cli/LICENSE no hay hallazgo de copia (de que falte se encarga el chequeo del paquete)', async () => {
  const root = await tmp();
  await writeFile(join(root, 'LICENSE'), 'MIT License\n');
  assert.deepEqual(await scanRepo(root), []);
});
