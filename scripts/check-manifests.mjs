#!/usr/bin/env node
// Revisa los manifiestos del plugin, la config del MCP, el README y los
// ejemplos. Son lo que alguien instala o copia tal cual: un `source` mal
// puesto deja el plugin sin skills, una URL equivocada manda la conexión de la
// persona a otro lado y una cabecera de más le impide conectar su cuenta.
// Solo reporta códigos de problema.
import { access, readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MCP_URL = 'https://mcp.contentleader.ai/mcp';

// Lo mínimo para que alguien llegue a usar el repo por cualquiera de los tres
// caminos (el CLI, el plugin y el conector por su URL), sepa la licencia y
// cree su cuenta con la atribución correcta.
export const README_FRAGMENTS = [
  'npx contentleader login',
  '/plugin marketplace add contentleader/suena-a-robot',
  '/plugin install contentleader@contentleader',
  'mcp.json',
  'LICENSE',
  'ref=skill',
  MCP_URL,
];

const EXAMPLES = ['suena-a-robot.md', 'brand-kit.md', 'carrusel.md', 'conector.md'];

async function readJson(root, path) {
  try {
    return JSON.parse(await readFile(join(root, path), 'utf8'));
  } catch {
    return undefined;
  }
}

export async function checkManifests(root) {
  const problems = [];
  const plugin = await readJson(root, '.claude-plugin/plugin.json');
  const market = await readJson(root, '.claude-plugin/marketplace.json');
  const mcp = await readJson(root, 'mcp.json');
  const cliPkg = await readJson(root, 'cli/package.json');

  if (plugin?.name !== 'contentleader') problems.push('plugin-json');

  const entry = Array.isArray(market?.plugins)
    ? market.plugins.find((p) => p && p.name === 'contentleader' && p.source === './')
    : undefined;
  if (entry === undefined) problems.push('marketplace-source');
  // Es lo que muestra `/plugin marketplace` al agregarlo; sin ella
  // `claude plugin validate` avisa y el catálogo aparece sin explicación.
  const marketDescription = market?.metadata?.description;
  if (market !== undefined && (typeof marketDescription !== 'string' || marketDescription.trim() === '')) {
    problems.push('marketplace-description');
  }

  // Una sola versión para el CLI y el plugin: se publican juntos y quien
  // reporte un problema debe poder decir "la 0.1.0" sin ambigüedad.
  // Un manifiesto ilegible ya se reportó arriba; aquí solo se comparan los que se leyeron.
  const expected = cliPkg?.version;
  if ((plugin !== undefined && plugin.version !== expected) || (entry !== undefined && entry.version !== expected)) {
    problems.push('version-mismatch');
  }

  if (mcp?.mcpServers?.contentleader?.url !== MCP_URL) problems.push('mcp-url');
  // Sin cabeceras, ni vacías: el servidor solo invita a conectar la cuenta en
  // el navegador cuando la petición llega sin credencial. Una cabecera armada
  // con una variable sin definir llega vacía o con el texto literal, cuenta
  // como una key mala y la persona nunca ve la pantalla para conectar.
  if (mcp?.mcpServers?.contentleader !== undefined && 'headers' in mcp.mcpServers.contentleader) {
    problems.push('mcp-headers');
  }

  // El plugin registra el mismo servidor, con la misma regla: instalarlo y
  // aprobar en el navegador es todo lo que hace falta. Solo ese servidor.
  const servers = plugin?.mcpServers;
  const server = servers?.contentleader;
  const pluginMcpOk =
    servers !== null && typeof servers === 'object' && Object.keys(servers).length === 1 &&
    server?.type === 'http' && server.url === MCP_URL && !('headers' in server);
  if (plugin !== undefined && !pluginMcpOk) problems.push('plugin-mcp');

  // Un .mcp.json en la raíz no hace falta (el plugin trae el servidor en
  // plugin.json) y Claude Code lo leería como MCP del proyecto para cualquiera
  // que abra este repo.
  try {
    await access(join(root, '.mcp.json'));
    problems.push('root-mcp-json');
  } catch {
    /* no existe: bien */
  }

  let readme = '';
  try {
    readme = await readFile(join(root, 'README.md'), 'utf8');
  } catch {
    /* sin README: faltan todos los fragmentos */
  }
  for (const fragment of README_FRAGMENTS) {
    if (!readme.includes(fragment)) problems.push(`readme-missing:${fragment}`);
  }
  // Los topes cambian y el mensaje de error de la API ya dice el vigente; una
  // cifra en el README envejece sin que nadie lo note.
  if (/\d\s*\/\s*día/i.test(readme)) problems.push('readme-limits');

  for (const name of EXAMPLES) {
    try {
      await access(join(root, 'examples', name));
    } catch {
      problems.push('examples-missing');
      break;
    }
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
  const problems = await checkManifests(root);
  for (const p of problems) console.log(p);
  process.exit(problems.length ? 1 : 0);
}
