#!/usr/bin/env node
// Revisa la forma de las skills de skills/. Un agente lee cada SKILL.md sin
// más contexto para decidir si usa el conector, la API o el CLI, y cómo; si a
// un `curl` le falta una cabecera, o una skill de pago no dice cómo retomar un
// trabajo sin pedirlo otra vez, el agente falla con la persona enfrente. Este
// chequeo atrapa esos olvidos antes de publicar.
// Solo reporta códigos de problema, nunca el texto, igual que check-public.
import { readdir, readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// `tool` es la herramienta del conector de contentleader (el servidor MCP) que
// hace lo mismo que la skill.
export const SKILLS = {
  'suena-a-robot': { needsKey: false, tool: 'suena_a_robot' },
  'brand-kit': { needsKey: false, tool: 'brand_kit_desde_url' },
  generar: { needsKey: true, tool: 'generar' },
  carrusel: { needsKey: true, tool: 'carrusel' },
};

const NAME_RE = /^[a-z0-9-]{1,64}$/;
const API_PREFIX = 'https://api.contentleader.ai/v1/';
const MAX_LINES = 200;
const CLI_START = '<!-- cli:start -->';
const CLI_END = '<!-- cli:end -->';
// Rodea la frase que remite al CLI desde fuera del bloque (por ejemplo, "mira
// el final de esta skill"): la variante de ClawHub la quita junto con el bloque.
const POINTER_START = '<!-- cli:pointer:start -->';
const POINTER_END = '<!-- cli:pointer:end -->';
const POINTER_BLOCK = /<!-- cli:pointer:start -->[\s\S]*?<!-- cli:pointer:end -->/g;
// Rodea lo que la skill dice del conector de contentleader (MCP). La variante de
// ClawHub lo quita entero: ahí no hay navegador para conectar la cuenta, así que
// nada sobre el conector debe quedar fuera de este bloque.
const MCP_START = '<!-- mcp:start -->';
const MCP_END = '<!-- mcp:end -->';
const MCP_BLOCK = /<!-- mcp:start -->[\s\S]*?<!-- mcp:end -->/g;
const MCP_ONLY = ['`/mcp`', '`estado_trabajo`', '`listar_marcas`', '`brand_kit_desde_url`'];

function parseFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  return m[1].split('\n');
}

// Una sola línea a propósito: los registros de skills leen `description` con
// parsers distintos y un escalar de YAML en varias líneas (o con > y |) no
// siempre sobrevive. Siempre entre comillas dobles: la descripción lleva ": "
// y sin comillas YAML la tomaría por otro mapeo y el frontmatter no cargaría.
function descriptionOk(lines) {
  const keyLine = /^[A-Za-z][\w-]*:/;
  // Una línea que no empieza con "llave:" es la continuación de otra.
  if (lines.some((l) => l.trim() !== '' && !keyLine.test(l))) return false;
  const line = lines.find((l) => l.startsWith('description:'));
  if (line === undefined) return false;
  const quoted = line.slice('description:'.length).trim();
  if (quoted.length < 2 || !quoted.startsWith('"') || !quoted.endsWith('"')) return false;
  const value = quoted.slice(1, -1);
  const length = [...value].length;
  return length >= 60 && length <= 500;
}

// Bloques de código con cerca de ``` o de ~~~; Markdown acepta las dos y un
// curl en cualquiera de ellas es un comando que el agente puede copiar.
const FENCE = /^(```|~~~)[^\n]*\n([\s\S]*?)^\1/gm;

// Cada comando `curl` de los bloques de código, con las líneas continuadas
// por "\" ya unidas.
function curlCommands(text) {
  const commands = [];
  for (const block of text.matchAll(FENCE)) {
    const joined = block[2].replace(/\\\n/g, ' ');
    for (const line of joined.split('\n')) {
      if (line.trim().startsWith('#')) continue;
      if (/(^|[\s;|&(])curl\s/.test(line)) commands.push(line);
    }
  }
  return commands;
}

const DATA_ARG = /(?:^|\s)(?:-d|--data(?:-raw|-binary|-urlencode)?)\s+('[^']*'|"[^"]*"|\S+)/g;

// Los `curl` en código en línea suelen ser descargas con una URL de ejemplo
// ('URL'), que no llevan cabeceras de la API. Lo que no puede pasar es que
// nombren otro host: eso se revisa igual que en un bloque.
function inlineCurlHostProblem(text) {
  const prose = text.replace(FENCE, '');
  for (const m of prose.matchAll(/`([^`\n]+)`/g)) {
    if (!/(^|[\s;|&(])curl\s/.test(m[1])) continue;
    const urls = m[1].replace(DATA_ARG, ' ').match(/https?:\/\/[^\s'"]+/g) ?? [];
    if (urls.some((u) => !u.startsWith(API_PREFIX))) return true;
  }
  return false;
}

// El bloque cli vive dentro de "## Key": ahí lo busca quien llega a esa
// sección desde el resto de la skill, y la variante de ClawHub pone en su
// lugar cómo conseguir la key.
function cliBlockInKey(text, block) {
  const at = text.indexOf(block);
  const headings = [...text.matchAll(/^## (.*)$/gm)];
  const owner = headings.filter((h) => h.index < at).pop();
  if (!owner || owner[1].trim() !== 'Key') return false;
  const next = headings.find((h) => h.index > at);
  return next === undefined || next.index > at + block.length;
}

function checkCurl(command) {
  const problems = [];
  if (!command.includes('X-CL-Client: skill')) problems.push('curl-header');
  // Las URL dentro del cuerpo (la del sitio en brand-kit) no son el destino.
  const urls = command.replace(DATA_ARG, ' ').match(/https?:\/\/[^\s'"]+/g) ?? [];
  if (urls.length === 0 || urls.some((u) => !u.startsWith(API_PREFIX))) problems.push('curl-host');
  // Sin este header la API responde 400 antes de mirar la key.
  const sendsBody = /-X\s*POST\b/.test(command) || DATA_ARG.test(command);
  DATA_ARG.lastIndex = 0;
  if (sendsBody && !command.includes('Content-Type: application/json')) problems.push('curl-content-type');
  return problems;
}

export function checkSkill(dirName, text) {
  const found = new Set();
  const lines = parseFrontmatter(text);
  if (lines === null) {
    found.add('frontmatter');
  } else {
    const nameLine = lines.find((l) => l.startsWith('name:'));
    const name = nameLine?.slice('name:'.length).trim();
    if (name !== dirName || !NAME_RE.test(name)) found.add('name-mismatch');
    if (!descriptionOk(lines)) found.add('description-format');
  }
  if (!/^\*\*English:\*\*/m.test(text)) found.add('no-english-summary');

  const commands = curlCommands(text);
  if (commands.length === 0) found.add('no-curl');
  for (const c of commands) for (const p of checkCurl(c)) found.add(p);
  if (inlineCurlHostProblem(text)) found.add('curl-host');

  if (!text.includes('signup_url')) found.add('no-signup-url');
  if (!text.includes('npx contentleader login')) found.add('no-login-hint');
  if (!text.includes('CONTENTLEADER_API_KEY')) found.add('no-api-key-env');
  if (SKILLS[dirName]?.needsKey) {
    if (!text.includes('Authorization: Bearer')) found.add('no-bearer');
    if (!text.includes('no publica en redes')) found.add('no-publish-disclaimer');
  }

  // El conector va primero: si el agente ya lo tiene, es el camino sin key ni
  // shell, y en las de pago es el único que no cobra dos veces si se repite una
  // petición. Por eso el bloque va antes de cualquier comando, nombra la
  // herramienta, dice cómo conectarlo y, en las de pago, cómo retomar un
  // trabajo y por qué no se pide otra vez por otra vía.
  const mcpBlocks = text.match(MCP_BLOCK) ?? [];
  const mcpStarts = text.split(MCP_START).length - 1;
  const mcpEnds = text.split(MCP_END).length - 1;
  if (mcpStarts !== 1 || mcpEnds !== 1 || mcpBlocks.length !== 1) {
    found.add('mcp-block-count');
  } else {
    const mcp = mcpBlocks[0];
    const firstFence = text.search(/^(```|~~~)/m);
    if (firstFence !== -1 && text.indexOf(mcp) > firstFence) found.add('mcp-block-place');
    const tool = SKILLS[dirName]?.tool;
    // Una carpeta que no es de las cuatro ya la reporta skills-set.
    if (tool !== undefined && !mcp.includes(`\`${tool}\``)) found.add('mcp-tool');
    if (!mcp.includes('`/mcp`')) found.add('mcp-connect');
    if (SKILLS[dirName]?.needsKey && (!mcp.includes('`estado_trabajo`') || !mcp.includes('diez minutos'))) {
      found.add('mcp-no-repeat');
    }
    const rest = text.replace(mcp, '');
    if (MCP_ONLY.some((w) => rest.includes(w))) found.add('mcp-outside-block');
  }

  // Todo lo que usa `npx` vive en un único bloque marcado: la variante de
  // ClawHub (solo HTTP) lo sustituye entero y no debe quedar ningún npx suelto.
  const starts = text.split(CLI_START).length - 1;
  const ends = text.split(CLI_END).length - 1;
  const blocks = text.match(/<!-- cli:start -->[\s\S]*?<!-- cli:end -->/g) ?? [];
  if (starts !== 1 || ends !== 1 || blocks.length !== 1) found.add('cli-block-count');
  else if (!cliBlockInKey(text, blocks[0])) found.add('cli-block-place');

  const pointerStarts = text.split(POINTER_START).length - 1;
  const pointerEnds = text.split(POINTER_END).length - 1;
  const pointers = text.match(POINTER_BLOCK) ?? [];
  if (pointerStarts > 1 || pointerStarts !== pointerEnds || pointers.length !== pointerStarts) {
    found.add('cli-pointer-count');
  }
  // El bloque del conector también cuenta como "dentro": la variante de ClawHub
  // lo quita entero, y ahí el CLI es la forma de consultar sin cobrar un
  // trabajo que el conector ya creó.
  const outside = [...blocks, ...pointers, ...mcpBlocks].reduce((t, b) => t.replace(b, ''), text);
  if (/\bnpx\b/.test(outside)) found.add('npx-outside-cli');

  if (text.replace(/\n+$/, '').split('\n').length > MAX_LINES) found.add('too-long');

  const order = [
    'frontmatter', 'name-mismatch', 'description-format', 'no-english-summary',
    'no-curl', 'curl-header', 'curl-host', 'curl-content-type',
    'no-signup-url', 'no-login-hint', 'no-api-key-env', 'no-bearer', 'no-publish-disclaimer',
    'mcp-block-count', 'mcp-block-place', 'mcp-tool', 'mcp-connect', 'mcp-no-repeat', 'mcp-outside-block',
    'cli-block-count', 'cli-block-place', 'cli-pointer-count', 'npx-outside-cli', 'too-long',
  ];
  return order.filter((p) => found.has(p));
}

export function checkSkillsSet(names) {
  const expected = Object.keys(SKILLS).sort();
  const actual = [...names].sort();
  return expected.length === actual.length && expected.every((n, i) => n === actual[i]) ? [] : ['skills-set'];
}

export async function checkRepo(root) {
  const dir = join(root, 'skills');
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    /* sin skills/: lo reporta skills-set */
  }
  const problems = checkSkillsSet(names);
  for (const name of Object.keys(SKILLS)) {
    let text;
    try {
      text = await readFile(join(dir, name, 'SKILL.md'), 'utf8');
    } catch {
      problems.push(`${name}: missing`);
      continue;
    }
    for (const p of checkSkill(name, text)) problems.push(`${name}: ${p}`);
  }
  return problems;
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
  const problems = await checkRepo(root);
  for (const p of problems) console.log(p);
  process.exit(problems.length ? 1 : 0);
}
