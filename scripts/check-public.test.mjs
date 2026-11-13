import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, chmod } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkText, scanRepo, parseTerms, loadPrivateTerms } from './check-public.mjs';

// Este archivo también pasa por el chequeo: todo lo que casa con una regla se
// arma por partes para que el archivo no se delate a sí mismo.
const ROLE_WORD = 'service' + '_role';
const SECRET_WORD = 'sb' + '_secret_';
const CL_LIVE = 'cl_' + 'live_';
const ANTHROPIC = 'sk-' + 'ant-';
const PEM = '-'.repeat(5) + 'BEGIN';
// Palabra inventada que hace de término privado en las pruebas.
const TERM = 'zarzamoravioleta';

test('detecta un término privado sin distinguir mayúsculas', () => {
  assert.deepEqual(checkText('x.md', 'contentleader escribe, ZarzaMoraVioleta publica', [TERM]), [
    { path: 'x.md', line: 1, rule: 'private-term' },
  ]);
});

const cases = [
  [ROLE_WORD, ROLE_WORD],
  [SECRET_WORD + 'abc', SECRET_WORD],
  [CL_LIVE + 'abcdefghijkl1234', 'real-looking-key'],
  ['AIza' + 'a'.repeat(35), 'google-key'],
  [ANTHROPIC + 'api03-x', 'anthropic-key'],
  ['ghp_' + 'a'.repeat(24), 'github-token'],
  [PEM + ' PRIVATE KEY-----', 'private-key'],
  ['npm_' + 'a'.repeat(30), 'npm-token'],
];
for (const [line, rule] of cases) {
  test(`regla ${rule}`, () => {
    const found = checkText('f.txt', line);
    assert.deepEqual(found.map((f) => f.rule), [rule]);
  });
}

test('las palabras no distinguen mayúsculas pero las llaves sí', () => {
  assert.equal(checkText('f', ROLE_WORD.toUpperCase()).length, 1);
  assert.equal(checkText('f', CL_LIVE.toUpperCase() + 'abcdefghijkl1234').length, 0);
});

test('los placeholders y la URL pública no casan con ninguna regla', () => {
  assert.deepEqual(checkText('f', 'Authorization: Bearer ' + CL_LIVE + 'xxxxxxxx'), []);
  assert.deepEqual(checkText('f', 'https://api.contentleader.ai/v1'), []);
});

test('reporta el número de línea', () => {
  const found = checkText('f', 'uno\ndos\n' + ROLE_WORD);
  assert.equal(found[0].line, 3);
});

test('varios términos privados en una línea dan un solo hallazgo', () => {
  assert.deepEqual(checkText('f', 'zarzamoravioleta y otratermino', [TERM, 'otratermino']), [
    { path: 'f', line: 1, rule: 'private-term' },
  ]);
});

test('scanRepo salta .git, node_modules, dist y binarios', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-public-'));
  await mkdir(join(root, 'a'));
  await mkdir(join(root, 'node_modules'));
  await mkdir(join(root, 'dist'));
  await mkdir(join(root, '.git'));
  await writeFile(join(root, 'README.md'), 'limpio\n');
  await writeFile(join(root, 'a', 'b.md'), ROLE_WORD + '\n');
  await writeFile(join(root, 'node_modules', 'x.md'), ROLE_WORD + '\n');
  await writeFile(join(root, 'dist', 'y.md'), ROLE_WORD + '\n');
  await writeFile(join(root, '.git', 'z'), ROLE_WORD + '\n');
  await writeFile(join(root, 'img.png'), ROLE_WORD + '\n');
  const findings = await scanRepo(root);
  assert.deepEqual(findings, [{ path: 'a/b.md', line: 1, rule: ROLE_WORD }]);
});

async function tmp() {
  return mkdtemp(join(tmpdir(), 'check-public-'));
}

test('un byte UTF-8 inválido no esconde una palabra prohibida', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.concat([Buffer.from('hola ' + ROLE_WORD + ' '), Buffer.from([0xff])]));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 1, rule: ROLE_WORD }]);
});

test('un \\0 antes de una llave no esconde la llave', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.json'), Buffer.from('\0\nx ' + CL_LIVE + 'abcdefghijkl1234'));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.json', line: 2, rule: 'real-looking-key' }]);
});

test('UTF-16 con BOM se decodifica y se revisa (no queda limpio)', async () => {
  const root = await tmp();
  const terms = [TERM];
  await writeFile(join(root, 'le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('un ZarzaMoraVioleta', 'utf16le')]));
  const be = Buffer.from('un ZarzaMoraVioleta', 'utf16le').swap16();
  await writeFile(join(root, 'be.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
  const rules = (await scanRepo(root, { terms })).map((f) => `${f.path}:${f.rule}`).sort();
  assert.deepEqual(rules, ['be.txt:private-term', 'le.txt:private-term']);
});

test('UTF-16LE sin BOM con un término privado', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.from('x zarzamoravioleta y', 'utf16le'));
  assert.deepEqual(await scanRepo(root, { terms: [TERM] }), [{ path: 'a.md', line: 1, rule: 'private-term' }]);
});

test('UTF-16BE sin BOM con una llave armada por partes', async () => {
  const root = await tmp();
  const key = CL_LIVE + 'abcdefghijkl1234';
  await writeFile(join(root, 'a.md'), Buffer.from('uno\n' + key, 'utf16le').swap16());
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 2, rule: 'real-looking-key' }]);
});

test('UTF-32LE sin BOM', async () => {
  const root = await tmp();
  const cps = [...('x ' + ROLE_WORD)].map((c) => c.codePointAt(0));
  const buf = Buffer.alloc(cps.length * 4);
  cps.forEach((cp, i) => buf.writeUInt32LE(cp, i * 4));
  await writeFile(join(root, 'a.md'), buf);
  assert.deepEqual(await scanRepo(root), [{ path: 'a.md', line: 1, rule: ROLE_WORD }]);
});

test('BOM con número impar de bytes no truena y se revisa', async () => {
  const root = await tmp();
  const body = Buffer.from('un ' + ROLE_WORD, 'utf16le').swap16();
  await writeFile(join(root, 'a.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), body, Buffer.from([0x00])]));
  assert.deepEqual(await scanRepo(root), [{ path: 'a.txt', line: 1, rule: ROLE_WORD }]);
});

test('un hallazgo visible en varias vistas no se duplica', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ROLE_WORD, 'utf16le')]));
  await writeFile(join(root, 'b.md'), ROLE_WORD + '\n');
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
  await writeFile(join(outside, 'real.md'), ROLE_WORD + '\n');
  await symlink(join(outside, 'real.md'), join(root, 'link.md'));
  await symlink(join(root, 'no-existe'), join(root, 'roto.md'));
  const rules = (await scanRepo(root)).map((f) => `${f.path}:${f.line}:${f.rule}`).sort();
  assert.deepEqual(rules, [`link.md:1:${ROLE_WORD}`, 'roto.md:0:unreadable']);
});

test('no se entra a symlinks de directorios (sin ciclos ni salir del repo)', async () => {
  const root = await tmp();
  const outside = await tmp();
  await writeFile(join(outside, 'x.md'), ROLE_WORD + '\n');
  await symlink(outside, join(root, 'dir'));
  await symlink(root, join(root, 'ciclo'));
  assert.deepEqual(await scanRepo(root), []);
});

test('reglas más anchas: github_pat_ y llaves con guiones', () => {
  assert.deepEqual(checkText('f', 'github_pat_' + 'A_1'.repeat(10)).map((f) => f.rule), ['github-token']);
  assert.deepEqual(checkText('f', CL_LIVE + 'abc-def_ghijklm').map((f) => f.rule), ['real-looking-key']);
  assert.deepEqual(checkText('f', CL_LIVE + 'xxxxxxxx'), []);
});

const SCRIPT = fileURLToPath(new URL('./check-public.mjs', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const WARNING = 'Aviso: no hay .check-public.local; solo se revisaron las reglas públicas.\n';

// Sin la variable del entorno de quien corre las pruebas, que podría traer términos.
function run(args, env = {}) {
  const base = { ...process.env };
  delete base.CHECK_PUBLIC_EXTRA;
  return spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...base, ...env } });
}

test('modo script: directorio sucio sale 1 con ruta:línea regla y sin el texto', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'ok\nAIza' + 'z'.repeat(35) + '\n');
  const r = run([SCRIPT, root]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'a.md:2 google-key\n');
});

test('modo script: directorio limpio sale 0 sin salida', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'limpio\n');
  await writeFile(join(root, '.check-public.local'), TERM + '\n');
  const r = run([SCRIPT, root]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});

test('modo script invocado por un symlink también revisa', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), ROLE_WORD + '\n');
  const link = join(await tmp(), 'cp.mjs');
  await symlink(SCRIPT, link);
  const r = run([link, root]);
  assert.equal(r.status, 1);
});

test('el hallazgo no contiene el texto encontrado', () => {
  const text = ['AIza' + 'b'.repeat(35), 'ghp_' + 'c'.repeat(24), ANTHROPIC + 'api03-zzz', 'una zarzamoravioleta'].join('\n');
  const dump = JSON.stringify(checkText('f', text, [TERM]));
  for (const s of ['AIza', 'ghp_', ANTHROPIC, TERM]) assert.ok(!dump.includes(s));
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

// --- Términos privados: viven fuera del repo, en .check-public.local ---

test('parseTerms ignora vacías, comentarios y términos de menos de 4 caracteres', () => {
  const text = '# lista local\n\n  ZarzaMoraVioleta  \nabc\n   # otro comentario\nabcd\r\n';
  assert.deepEqual(parseTerms(text), [TERM, 'abcd']);
});

test('un término del archivo local se detecta sin distinguir mayúsculas', async () => {
  const root = await tmp();
  await writeFile(join(root, '.check-public.local'), '# términos\nZARZAMORAVIOLETA\n');
  await writeFile(join(root, 'a.md'), 'limpio\nuna zarzaMoraVioleta aquí\n');
  const { terms, hasLocalFile } = await loadPrivateTerms(root, {});
  assert.equal(hasLocalFile, true);
  assert.deepEqual(await scanRepo(root, { terms }), [{ path: 'a.md', line: 2, rule: 'private-term' }]);
});

test('un término corto del archivo local se ignora', async () => {
  const root = await tmp();
  await writeFile(join(root, '.check-public.local'), 'abc\n');
  await writeFile(join(root, 'a.md'), 'abc abc abc\n');
  const { terms } = await loadPrivateTerms(root, {});
  assert.deepEqual(await scanRepo(root, { terms }), []);
});

test('comentarios y líneas vacías del archivo local no se buscan', async () => {
  const root = await tmp();
  await writeFile(join(root, '.check-public.local'), '# nota larga del dueño\n\n');
  await writeFile(join(root, 'a.md'), '# nota larga del dueño\n');
  const { terms } = await loadPrivateTerms(root, {});
  assert.deepEqual(terms, []);
  assert.deepEqual(await scanRepo(root, { terms }), []);
});

test('CHECK_PUBLIC_EXTRA suma términos separados por comas', async () => {
  const root = await tmp();
  const { terms, hasLocalFile } = await loadPrivateTerms(root, { CHECK_PUBLIC_EXTRA: ' otratermino , ab,Zarzamoravioleta' });
  assert.equal(hasLocalFile, false);
  assert.deepEqual(terms.sort(), ['otratermino', TERM]);
});

test('el archivo local no se revisa a sí mismo', async () => {
  const root = await tmp();
  await writeFile(join(root, '.check-public.local'), TERM + '\n');
  const { terms } = await loadPrivateTerms(root, {});
  assert.deepEqual(await scanRepo(root, { terms }), []);
});

test('modo script: la salida de un término privado no contiene el término', async () => {
  const root = await tmp();
  await writeFile(join(root, '.check-public.local'), TERM + '\n');
  await writeFile(join(root, 'a.md'), 'ok\nla ZarzaMoraVioleta\n');
  const r = run([SCRIPT, root]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'a.md:2 private-term\n');
  assert.ok(!(r.stdout + r.stderr).toLowerCase().includes(TERM));
});

test('modo script: CHECK_PUBLIC_EXTRA también cuenta', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'la zarzamoravioleta\n');
  const r = run([SCRIPT, root], { CHECK_PUBLIC_EXTRA: TERM });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'a.md:1 private-term\n');
});

test('modo script sin archivo local: avisa en stderr y revisa solo las reglas públicas', async () => {
  const clean = await tmp();
  await writeFile(join(clean, 'a.md'), 'la zarzamoravioleta\n');
  const ok = run([SCRIPT, clean]);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '');
  assert.equal(ok.stderr, WARNING);

  const dirty = await tmp();
  await writeFile(join(dirty, 'a.md'), ROLE_WORD + '\n');
  const bad = run([SCRIPT, dirty]);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, `a.md:1 ${ROLE_WORD}\n`);
  assert.equal(bad.stderr, WARNING);
});

test('el script y su prueba ya no se excluyen: un término presente en ambos se encuentra en ambos', async () => {
  // Archivo local temporal fuera del repo, con una palabra que hoy está en los dos archivos.
  const local = await tmp();
  await writeFile(join(local, '.check-public.local'), 'scanRepo\n');
  const { terms } = await loadPrivateTerms(local, {});
  const paths = new Set((await scanRepo(REPO_ROOT, { terms })).map((f) => f.path));
  assert.ok(paths.has('scripts/check-public.mjs'));
  assert.ok(paths.has('scripts/check-public.test.mjs'));
});

test('el script y su prueba pasan las reglas públicas sin exclusiones', async () => {
  const findings = (await scanRepo(REPO_ROOT)).filter((f) => f.path.startsWith('scripts/check-public'));
  assert.deepEqual(findings, []);
});

test('modo script: sin archivo local pero con términos por la variable, no avisa (sí se revisaron)', async () => {
  const root = await tmp();
  await writeFile(join(root, 'a.md'), 'limpio\n');
  const r = run([SCRIPT, root], { CHECK_PUBLIC_EXTRA: TERM });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
});
