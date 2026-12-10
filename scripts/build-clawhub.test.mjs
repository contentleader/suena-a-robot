import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClawhubSkill, buildAll, METADATA_LINE } from './build-clawhub.mjs';
import { SKILLS, checkSkill } from './check-skills.mjs';
import { checkText } from './check-public.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./build-clawhub.mjs', import.meta.url));
const NAMES = Object.keys(SKILLS);

const frontmatter = (text) => /^---\n([\s\S]*?)\n---\n/.exec(text)[1].split('\n');
const field = (text, key) => frontmatter(text).find((l) => l.startsWith(`${key}:`));

test('buildClawhubSkill sustituye el bloque cli, marcadores incluidos, y agrega metadata tras description', () => {
  const source = '---\nname: x\ndescription: "d"\n---\n\n# x\n\nantes\n\n<!-- cli:start -->\nnpx algo\n<!-- cli:end -->\n\ndespués\n';
  const out = buildClawhubSkill(source, 'solo HTTP\n');
  assert.equal(out, `---\nname: x\ndescription: "d"\n${METADATA_LINE}\n---\n\n# x\n\nantes\n\nsolo HTTP\n\ndespués\n`);
});

test('buildClawhubSkill quita el bloque cli:pointer con sus marcadores', () => {
  const source =
    '---\nname: x\ndescription: "d"\n---\n\nantes.\n\n<!-- cli:pointer:start -->\nCon el CLI es más fácil: mira el final.\n<!-- cli:pointer:end -->\n\n## Key\n\n<!-- cli:start -->\nnpx algo\n<!-- cli:end -->\n';
  const out = buildClawhubSkill(source, 'solo HTTP\n');
  assert.equal(out, `---\nname: x\ndescription: "d"\n${METADATA_LINE}\n---\n\nantes.\n\n## Key\n\nsolo HTTP\n`);
  const two = source.replace('## Key', '<!-- cli:pointer:start -->\notra\n<!-- cli:pointer:end -->\n\n## Key');
  assert.throws(() => buildClawhubSkill(two, 'r'));
});

test('buildClawhubSkill quita el bloque del conector con su título: en ClawHub no hay navegador para conectarlo', () => {
  const source =
    '---\nname: x\ndescription: "d"\n---\n\nantes.\n\n<!-- mcp:start -->\n## Con el conector\n\nUsa `x` o corre `/mcp`.\n<!-- mcp:end -->\n\n## Cómo\n\n## Key\n\n<!-- cli:start -->\nnpx algo\n<!-- cli:end -->\n';
  const out = buildClawhubSkill(source, 'solo HTTP\n');
  assert.equal(out, `---\nname: x\ndescription: "d"\n${METADATA_LINE}\n---\n\nantes.\n\n## Cómo\n\n## Key\n\nsolo HTTP\n`);
  const two = source.replace('## Cómo', '<!-- mcp:start -->\notro\n<!-- mcp:end -->\n\n## Cómo');
  assert.throws(() => buildClawhubSkill(two, 'r'));
});

test('ninguna variante menciona el conector', async () => {
  const built = await buildAll(ROOT);
  for (const name of NAMES) {
    for (const word of ['mcp:', '/mcp', 'conector', 'estado_trabajo', 'listar_marcas', 'brand_kit_desde_url']) {
      assert.ok(!built[name].includes(word), `${name}: ${word}`);
    }
  }
});

test('buildClawhubSkill se niega si no hay exactamente un bloque cli', () => {
  assert.throws(() => buildClawhubSkill('---\nname: x\ndescription: "d"\n---\nsin bloque\n', 'r'));
  const two = '---\nname: x\ndescription: "d"\n---\n<!-- cli:start -->a<!-- cli:end -->\n<!-- cli:start -->b<!-- cli:end -->\n';
  assert.throws(() => buildClawhubSkill(two, 'r'));
});

test('la línea metadata es una sola línea y su valor es el JSON de openclaw', () => {
  assert.ok(!METADATA_LINE.includes('\n'));
  const value = JSON.parse(METADATA_LINE.slice('metadata:'.length).trim());
  assert.equal(value.openclaw.primaryEnv, 'CONTENTLEADER_API_KEY');
  assert.equal(value.openclaw.homepage, 'https://contentleader.ai');
  // Sin requires.env: las skills que funcionan sin key no deben quedar ocultas.
  assert.equal(value.openclaw.requires, undefined);
});

test('la salida de cada skill: sin npx ni comandos del CLI, mismo name y description, con metadata', async () => {
  const built = await buildAll(ROOT);
  assert.deepEqual(Object.keys(built).sort(), [...NAMES].sort());
  for (const name of NAMES) {
    const source = await readFile(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    const out = built[name];
    assert.ok(!/\bnpx\b/.test(out), `${name}: npx`);
    assert.ok(!out.includes('cli:start') && !out.includes('cli:end'), `${name}: marcadores`);
    assert.ok(!out.includes('contentleader login'), `${name}: login`);
    assert.equal(field(out, 'name'), field(source, 'name'));
    assert.equal(field(out, 'description'), field(source, 'description'));
    const metadata = frontmatter(out).filter((l) => l.startsWith('metadata:'));
    assert.deepEqual(metadata, [METADATA_LINE]);
    assert.equal(JSON.parse(metadata[0].slice('metadata:'.length)).openclaw.primaryEnv, 'CONTENTLEADER_API_KEY');
  }
});

test('generar y carrusel conservan la key por cabecera, X-CL-Client y el aviso de no publicar', async () => {
  const built = await buildAll(ROOT);
  for (const name of ['generar', 'carrusel']) {
    assert.ok(built[name].includes('Authorization: Bearer $CONTENTLEADER_API_KEY'), name);
    assert.ok(built[name].includes('X-CL-Client: skill'), name);
    assert.ok(built[name].includes('no publica en redes'), name);
    assert.ok(built[name].includes('https://contentleader.ai/conectar?ref=skill'), name);
  }
});

test('lo generado en disco: solo SKILL.md por skill, sin bit de ejecución, al día y limpio', async () => {
  assert.deepEqual((await readdir(join(ROOT, 'clawhub'))).sort(), [...NAMES].sort());
  const built = await buildAll(ROOT);
  for (const name of NAMES) {
    const dir = join(ROOT, 'clawhub', name);
    assert.deepEqual(await readdir(dir), ['SKILL.md'], name);
    const file = join(dir, 'SKILL.md');
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o111, 0, `${name}: ejecutable`);
    const text = await readFile(file, 'utf8');
    assert.equal(text, built[name], `${name}: desactualizado`);
    assert.deepEqual(checkText(`clawhub/${name}/SKILL.md`, text), [], name);
    // La variante no tiene bloque cli, ni npx, ni el del conector; todo lo demás cumple.
    assert.deepEqual(checkSkill(name, text), ['no-login-hint', 'mcp-block-count', 'cli-block-count'], name);
  }
});

test('ninguna variante menciona el CLI fuera del texto de reemplazo', async () => {
  const built = await buildAll(ROOT);
  for (const name of NAMES) {
    const replacement = (await readFile(join(ROOT, 'scripts', 'clawhub', `${name}.http.md`), 'utf8')).replace(/\n+$/, '');
    assert.ok(built[name].includes(replacement), name);
    assert.ok(!/\bCLI\b/.test(built[name].replace(replacement, '')), `${name}: menciona el CLI`);
    assert.ok(!built[name].includes('cli:pointer'), `${name}: marcador`);
  }
});

test('el reemplazo empieza por cómo conseguir la key, sin anunciar que no hay CLI', async () => {
  for (const name of NAMES) {
    const text = await readFile(join(ROOT, 'scripts', 'clawhub', `${name}.http.md`), 'utf8');
    assert.ok(!/\bCLI\b/.test(text), name);
  }
});

test('generar y carrusel comprueban la key antes de llamar, también sin CLI', async () => {
  const built = await buildAll(ROOT);
  for (const name of ['generar', 'carrusel']) {
    const source = await readFile(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    for (const text of [source, built[name]]) {
      const check = text.indexOf('test -n "$CONTENTLEADER_API_KEY"');
      const firstCurl = text.indexOf('curl -sS');
      assert.ok(check !== -1 && check < firstCurl, `${name}: la comprobación va antes del primer curl`);
      // Esos curl mandan la cabecera siempre: sin key, el 401 nunca dice "Falta la API key".
      assert.ok(!text.includes('Falta la API key'), name);
    }
  }
});

test('los textos de reemplazo no traen comandos del CLI', async () => {
  for (const name of NAMES) {
    const text = await readFile(join(ROOT, 'scripts', 'clawhub', `${name}.http.md`), 'utf8');
    assert.ok(!/\bnpx\b/.test(text) && !text.includes('contentleader login') && !text.includes('cli:'), name);
    assert.ok(text.includes('https://contentleader.ai/conectar?ref=skill'), name);
    assert.ok(text.includes('CONTENTLEADER_API_KEY'), name);
  }
});

async function tempCopy() {
  const dir = await mkdtemp(join(tmpdir(), 'cl-clawhub-'));
  await cp(join(ROOT, 'skills'), join(dir, 'skills'), { recursive: true });
  await cp(join(ROOT, 'scripts', 'clawhub'), join(dir, 'scripts', 'clawhub'), { recursive: true });
  return dir;
}
const runScript = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('--check: 0 con todo fresco; 1 si falta, si se editó a mano o si sobra un archivo', async () => {
  const dir = await tempCopy();
  try {
    assert.equal(runScript('--check', dir).status, 1, 'sin generar todavía');
    const build = runScript(dir);
    assert.equal(build.status, 0, build.stderr);
    if (process.platform !== 'win32') {
      for (const name of NAMES) assert.equal((await stat(join(dir, 'clawhub', name, 'SKILL.md'))).mode & 0o777, 0o644);
    }
    assert.equal(runScript('--check', dir).status, 0);

    const file = join(dir, 'clawhub', 'generar', 'SKILL.md');
    const original = await readFile(file, 'utf8');
    await writeFile(file, original + '\nEditado a mano.\n');
    const stale = runScript('--check', dir);
    assert.equal(stale.status, 1);
    assert.ok(stale.stdout.includes('clawhub/generar/SKILL.md'), stale.stdout);
    await writeFile(file, original);
    assert.equal(runScript('--check', dir).status, 0);

    await writeFile(join(dir, 'clawhub', 'generar', 'run.sh'), 'echo hola\n');
    assert.equal(runScript('--check', dir).status, 1);
    // Generar de nuevo quita lo que sobra.
    assert.equal(runScript(dir).status, 0);
    assert.equal(runScript('--check', dir).status, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
