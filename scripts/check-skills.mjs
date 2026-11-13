#!/usr/bin/env node
// Revisa la forma de las skills de skills/. Un agente lee cada SKILL.md sin
// más contexto para decidir si usa la API y cómo; si a un `curl` le falta una
// cabecera o una skill de pago no avisa que necesita key, el agente falla con
// la persona enfrente. Este chequeo atrapa esos olvidos antes de publicar.
// Solo reporta códigos de problema, nunca el texto, igual que check-public.
import { readdir, readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILLS = {
  'suena-a-robot': { needsKey: false },
  'brand-kit': { needsKey: false },
  generar: { needsKey: true },
  carrusel: { needsKey: true },
};

const NAME_RE = /^[a-z0-9-]{1,64}$/;
const API_PREFIX = 'https://api.contentleader.ai/v1/';
const MAX_LINES = 200;
const CLI_START = '<!-- cli:start -->';
const CLI_END = '<!-- cli:end -->';

function parseFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  return m[1].split('\n');
}

// Una sola línea a propósito: los registros de skills leen `description` con
// parsers distintos y un escalar de YAML en varias líneas (o con > y |) no
// siempre sobrevive. Se admite entre comillas dobles porque la descripción
// lleva ": " y sin comillas YAML la tomaría por otro mapeo.
function descriptionOk(lines) {
  const keyLine = /^[A-Za-z][\w-]*:/;
  // Una línea que no empieza con "llave:" es la continuación de otra.
  if (lines.some((l) => l.trim() !== '' && !keyLine.test(l))) return false;
  const line = lines.find((l) => l.startsWith('description:'));
  if (line === undefined) return false;
  let value = line.slice('description:'.length).trim();
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) return false;
    value = value.slice(1, -1);
  }
  if (value === '' || value === '>' || value === '|' || /^[>|][-+]?$/.test(value)) return false;
  const length = [...value].length;
  return length >= 60 && length <= 500;
}

// Cada comando `curl` de los bloques de código, con las líneas continuadas
// por "\" ya unidas.
function curlCommands(text) {
  const commands = [];
  for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)) {
    const joined = block[1].replace(/\\\n/g, ' ');
    for (const line of joined.split('\n')) {
      if (line.trim().startsWith('#')) continue;
      if (/(^|[\s;|&(])curl\s/.test(line)) commands.push(line);
    }
  }
  return commands;
}

const DATA_ARG = /(?:^|\s)(?:-d|--data(?:-raw|-binary|-urlencode)?)\s+('[^']*'|"[^"]*"|\S+)/g;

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

  if (!text.includes('signup_url')) found.add('no-signup-url');
  if (!text.includes('npx contentleader login')) found.add('no-login-hint');
  if (!text.includes('CONTENTLEADER_API_KEY')) found.add('no-api-key-env');
  if (SKILLS[dirName]?.needsKey) {
    if (!text.includes('Authorization: Bearer')) found.add('no-bearer');
    if (!text.includes('no publica en redes')) found.add('no-publish-disclaimer');
  }

  // Todo lo que usa `npx` vive en un único bloque marcado: la variante de
  // ClawHub (solo HTTP) lo sustituye entero y no debe quedar ningún npx suelto.
  const starts = text.split(CLI_START).length - 1;
  const ends = text.split(CLI_END).length - 1;
  const blocks = text.match(/<!-- cli:start -->[\s\S]*?<!-- cli:end -->/g) ?? [];
  if (starts !== 1 || ends !== 1 || blocks.length !== 1) found.add('cli-block-count');
  const outside = blocks.reduce((t, b) => t.replace(b, ''), text);
  if (/\bnpx\b/.test(outside)) found.add('npx-outside-cli');

  if (text.replace(/\n+$/, '').split('\n').length > MAX_LINES) found.add('too-long');

  const order = [
    'frontmatter', 'name-mismatch', 'description-format', 'no-english-summary',
    'no-curl', 'curl-header', 'curl-host', 'curl-content-type',
    'no-signup-url', 'no-login-hint', 'no-api-key-env', 'no-bearer', 'no-publish-disclaimer',
    'cli-block-count', 'npx-outside-cli', 'too-long',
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
