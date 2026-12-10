#!/usr/bin/env node
// Genera la variante de las skills para ClawHub a partir de skills/.
//
// Por qué se genera en vez de mantener dos copias: las dos versiones dicen lo
// mismo de la API salvo un párrafo, y dos copias escritas a mano terminan
// desincronizadas (una corrige un campo y la otra no). Aquí la fuente es una
// sola; `--check` en CI falla si alguien edita clawhub/ a mano o se olvida de
// regenerar.
//
// Por qué ClawHub no lleva `npx`: ese registro publica skills solo HTTP, sin
// scripts ni ejecutables que el agente tenga que correr. Lo único que cambia
// es el bloque `<!-- cli:start -->…<!-- cli:end -->` de cada skill (el CLI y
// `login`), que se sustituye por scripts/clawhub/<skill>.http.md: cómo crear
// la key en la web y dejarla en CONTENTLEADER_API_KEY sin pasarla por el chat.
// La frase que remite a ese bloque desde más arriba ("mira el final de esta
// skill") va entre `<!-- cli:pointer:start -->…<!-- cli:pointer:end -->` y se
// quita: sin CLI, mandaría al agente a buscar algo que no existe. Por la misma
// razón se quita `<!-- mcp:start -->…<!-- mcp:end -->`, lo que la skill dice del
// conector de contentleader.
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILLS } from './check-skills.mjs';

// Una sola línea con JSON, el formato de `metadata.openclaw`. Sin
// `requires.env`: con él, las skills que funcionan sin key quedarían ocultas
// para quien todavía no tiene una.
export const METADATA_LINE = `metadata: ${JSON.stringify({
  openclaw: { primaryEnv: 'CONTENTLEADER_API_KEY', homepage: 'https://contentleader.ai' },
})}`;

const CLI_BLOCK = /<!-- cli:start -->[\s\S]*?<!-- cli:end -->/g;
// Con los saltos que lo siguen, para no dejar un párrafo vacío.
const POINTER_BLOCK = /<!-- cli:pointer:start -->[\s\S]*?<!-- cli:pointer:end -->\n*/g;
// Lo que la skill dice del conector de contentleader, título incluido. En
// ClawHub la conexión es solo con key: no hay navegador para aprobar el
// conector, y mencionarlo mandaría al agente a buscar herramientas que no tiene.
const MCP_BLOCK = /<!-- mcp:start -->[\s\S]*?<!-- mcp:end -->\n*/g;

export function buildClawhubSkill(source, httpReplacement) {
  const blocks = source.match(CLI_BLOCK) ?? [];
  if (blocks.length !== 1) throw new Error('la skill debe tener exactamente un bloque cli');
  const pointers = source.match(POINTER_BLOCK) ?? [];
  if (pointers.length > 1) throw new Error('la skill tiene más de un bloque cli:pointer');
  if ((source.match(MCP_BLOCK) ?? []).length > 1) throw new Error('la skill tiene más de un bloque mcp');
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!fm) throw new Error('la skill no tiene frontmatter');
  const lines = fm[1].split('\n');
  const at = lines.findIndex((l) => l.startsWith('description:'));
  if (at === -1) throw new Error('el frontmatter no tiene description');
  lines.splice(at + 1, 0, METADATA_LINE);
  const body = source
    .slice(fm[0].length)
    .replace(MCP_BLOCK, '')
    .replace(POINTER_BLOCK, '')
    .replace(blocks[0], httpReplacement.replace(/\n+$/, ''));
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

export async function buildAll(root) {
  const out = {};
  for (const name of Object.keys(SKILLS)) {
    const source = await readFile(join(root, 'skills', name, 'SKILL.md'), 'utf8');
    const replacement = await readFile(join(root, 'scripts', 'clawhub', `${name}.http.md`), 'utf8');
    out[name] = buildClawhubSkill(source, replacement);
  }
  return out;
}

async function list(dir) {
  try {
    return await readdir(dir);
  } catch {
    return null;
  }
}

/** Diferencias entre clawhub/ en disco y lo que se generaría; vacío = al día. */
export async function staleFiles(root, built) {
  const problems = [];
  const names = Object.keys(built);
  const top = (await list(join(root, 'clawhub'))) ?? [];
  for (const entry of top) if (!names.includes(entry)) problems.push(`clawhub/${entry}`);
  for (const name of names) {
    const entries = (await list(join(root, 'clawhub', name))) ?? [];
    for (const entry of entries) if (entry !== 'SKILL.md') problems.push(`clawhub/${name}/${entry}`);
    let current = null;
    try {
      current = await readFile(join(root, 'clawhub', name, 'SKILL.md'), 'utf8');
    } catch {
      /* falta: cuenta como desactualizado */
    }
    if (current !== built[name]) problems.push(`clawhub/${name}/SKILL.md`);
  }
  return problems;
}

export async function writeAll(root, built) {
  const dir = join(root, 'clawhub');
  await mkdir(dir, { recursive: true });
  // Lo que sobra se borra: en ClawHub cada skill es solo su SKILL.md.
  for (const entry of await readdir(dir)) {
    if (!(entry in built)) await rm(join(dir, entry), { recursive: true, force: true });
  }
  for (const [name, text] of Object.entries(built)) {
    const skillDir = join(dir, name);
    await mkdir(skillDir, { recursive: true });
    for (const entry of await readdir(skillDir)) {
      if (entry !== 'SKILL.md') await rm(join(skillDir, entry), { recursive: true, force: true });
    }
    const file = join(skillDir, 'SKILL.md');
    await writeFile(file, text, { mode: 0o644 });
    // `mode` solo aplica al crear el archivo y pasa por la umask; un archivo
    // que ya existía conserva sus permisos. Sin bit de ejecución, siempre.
    await chmod(file, 0o644);
  }
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const root = args.find((a) => a !== '--check') ?? fileURLToPath(new URL('..', import.meta.url));
  const built = await buildAll(root);
  if (check) {
    const problems = await staleFiles(root, built);
    for (const p of problems) console.log(`desactualizado: ${p}`);
    if (problems.length > 0) console.log('Corre `node scripts/build-clawhub.mjs` y agrega los cambios.');
    process.exit(problems.length ? 1 : 0);
  }
  await writeAll(root, built);
}
