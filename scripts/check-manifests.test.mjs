import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkManifests, README_FRAGMENTS } from './check-manifests.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COPIED = ['.claude-plugin', 'mcp.json', 'README.md', 'examples', 'cli/package.json'];

// Copia del repo real (solo lo que revisa el chequeo) para mutarla sin tocar el original.
async function withCopy(mutate) {
  const dir = await mkdtemp(join(tmpdir(), 'cl-manifests-'));
  try {
    for (const path of COPIED) await cp(join(ROOT, path), join(dir, path), { recursive: true });
    await mutate(dir);
    return await checkManifests(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function editJson(dir, path, edit) {
  const file = join(dir, path);
  const data = JSON.parse(await readFile(file, 'utf8'));
  edit(data);
  await writeFile(file, JSON.stringify(data, null, 2));
}

async function editText(dir, path, edit) {
  const file = join(dir, path);
  await writeFile(file, edit(await readFile(file, 'utf8')));
}

test('el repo real no tiene problemas', async () => {
  assert.deepEqual(await checkManifests(ROOT), []);
});

test('la copia sin cambios tampoco', async () => {
  assert.deepEqual(await withCopy(async () => {}), []);
});

test('plugin.json que no es JSON', async () => {
  assert.deepEqual(await withCopy((d) => writeFile(join(d, '.claude-plugin/plugin.json'), '{ nope')), ['plugin-json']);
});

test('plugin.json con otro name', async () => {
  assert.deepEqual(await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.name = 'otro'; })), ['plugin-json']);
});

test('plugin.json ausente', async () => {
  assert.deepEqual(await withCopy((d) => rm(join(d, '.claude-plugin/plugin.json'))), ['plugin-json']);
});

test('marketplace.json sin un plugin con source ./', async () => {
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/marketplace.json', (j) => { j.plugins[0].source = './plugin'; })),
    ['marketplace-source'],
  );
  assert.deepEqual(await withCopy((d) => editJson(d, '.claude-plugin/marketplace.json', (j) => { j.plugins = []; })), ['marketplace-source']);
  assert.deepEqual(await withCopy((d) => writeFile(join(d, '.claude-plugin/marketplace.json'), 'x')), ['marketplace-source']);
});

test('versiones de los manifiestos distintas a la del CLI', async () => {
  assert.deepEqual(await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.version = '9.9.9'; })), ['version-mismatch']);
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/marketplace.json', (j) => { j.plugins[0].version = '9.9.9'; })),
    ['version-mismatch'],
  );
  assert.deepEqual(await withCopy((d) => editJson(d, 'cli/package.json', (j) => { j.version = '9.9.9'; })), ['version-mismatch']);
});

test('mcp.json con otra URL, o ilegible', async () => {
  assert.deepEqual(
    await withCopy((d) => editJson(d, 'mcp.json', (j) => { j.mcpServers.contentleader.url = 'https://evil.example/mcp'; })),
    ['mcp-url'],
  );
  assert.deepEqual(await withCopy((d) => writeFile(join(d, 'mcp.json'), '{')), ['mcp-url']);
});

test('mcp.json con cabeceras: quien no tiene key nunca llegaría a conectar su cuenta', async () => {
  assert.deepEqual(
    await withCopy((d) => editJson(d, 'mcp.json', (j) => { j.mcpServers.contentleader.headers = { Authorization: 'Bearer ${CONTENTLEADER_API_KEY}' }; })),
    ['mcp-headers'],
  );
  // Un objeto vacío tampoco: la forma correcta es no traer la llave.
  assert.deepEqual(await withCopy((d) => editJson(d, 'mcp.json', (j) => { j.mcpServers.contentleader.headers = {}; })), ['mcp-headers']);
});

test('plugin.json registra el MCP con la URL y sin cabeceras', async () => {
  assert.deepEqual(await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { delete j.mcpServers; })), ['plugin-mcp']);
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.mcpServers.contentleader.url = 'https://evil.example/mcp'; })),
    ['plugin-mcp'],
  );
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.mcpServers.contentleader.type = 'sse'; })),
    ['plugin-mcp'],
  );
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.mcpServers.contentleader.headers = { Authorization: 'Bearer x' }; })),
    ['plugin-mcp'],
  );
  // Un servidor de más también: el plugin conecta solo a contentleader.
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/plugin.json', (j) => { j.mcpServers.otro = { type: 'http', url: 'https://otro.example/mcp' }; })),
    ['plugin-mcp'],
  );
});

test('un .mcp.json en la raíz se cargaría como MCP de proyecto para quien abra el repo', async () => {
  assert.deepEqual(await withCopy((d) => writeFile(join(d, '.mcp.json'), '{"mcpServers":{}}')), ['root-mcp-json']);
});

test('README sin cada fragmento obligatorio', async () => {
  assert.deepEqual(README_FRAGMENTS, [
    'npx contentleader login',
    '/plugin marketplace add contentleader/suena-a-robot',
    '/plugin install contentleader@contentleader',
    'mcp.json',
    'LICENSE',
    'ref=skill',
    'https://mcp.contentleader.ai/mcp',
  ]);
  for (const fragment of README_FRAGMENTS) {
    const problems = await withCopy((d) => editText(d, 'README.md', (t) => t.replaceAll(fragment, 'XXX')));
    assert.deepEqual(problems, [`readme-missing:${fragment}`], fragment);
  }
});

test('README con una cifra de tope diario', async () => {
  assert.deepEqual(await withCopy((d) => editText(d, 'README.md', (t) => `${t}\nHasta 20/día sin cuenta.\n`)), ['readme-limits']);
  assert.deepEqual(await withCopy((d) => editText(d, 'README.md', (t) => `${t}\nHasta 20 / día sin cuenta.\n`)), ['readme-limits']);
});

test('falta alguno de los cuatro ejemplos', async () => {
  for (const name of ['suena-a-robot.md', 'brand-kit.md', 'carrusel.md', 'conector.md']) {
    assert.deepEqual(await withCopy((d) => rm(join(d, 'examples', name))), ['examples-missing'], name);
  }
});

test('marketplace.json sin metadata.description, o vacía', async () => {
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/marketplace.json', (j) => { delete j.metadata; })),
    ['marketplace-description'],
  );
  assert.deepEqual(
    await withCopy((d) => editJson(d, '.claude-plugin/marketplace.json', (j) => { j.metadata = { description: '  ' }; })),
    ['marketplace-description'],
  );
});
