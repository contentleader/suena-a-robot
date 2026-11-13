#!/usr/bin/env node
// Chequeo de higiene del repo público: falla si se cuela algo interno o con
// forma de secreto. Solo reporta ruta, línea y nombre de la regla, nunca el
// texto encontrado, para no copiar un secreto a los registros de CI.
//
// Las reglas de aquí son solo las de forma: llaves y secretos genéricos. La
// lista de palabras que el dueño considera internas (proveedores, hosts,
// dominios, rutas) no vive en el repo: un repo público que enumera lo que su
// dueño quiere esconder ya lo publicó. Se lee de .check-public.local, un
// archivo sin versionar que mantiene el dueño, y de CHECK_PUBLIC_EXTRA.
import { readdir, readFile, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Este archivo también pasa por el chequeo, sin excepciones: los patrones
// que casarían con su propio texto llevan una clase de caracteres en medio, y
// los nombres de regla que son la palabra misma se arman por partes.
const ROLE_WORD = 'service' + '_role';
const SECRET_WORD = 'sb' + '_secret_';

// Palabras: no distinguen mayúsculas. Llaves: sí, porque su forma es exacta.
const RULES = [
  [ROLE_WORD, /service[_]role/i],
  [SECRET_WORD, /sb[_]secret_/i],
  ['real-looking-key', /cl_live_[A-Za-z0-9_-]{12,}/],
  ['google-key', /AIza[0-9A-Za-z_-]{35}/],
  ['anthropic-key', /sk-[a]nt-/],
  ['github-token', /(?:gh[pos]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['npm-token', /npm_[A-Za-z0-9]{30,}/],
  ['private-key', /-{5}BEGIN/],
];

export const LOCAL_FILE = '.check-public.local';
// Un término muy corto casaría con medio repo; se ignora en vez de fallar.
const MIN_TERM_LENGTH = 4;

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);
const SKIP_EXT = ['.png', '.jpg', '.zip', '.tgz'];

function cleanTerms(raw) {
  return raw
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= MIN_TERM_LENGTH && !t.startsWith('#'));
}

// Un término por línea; las vacías y las que empiezan con # no cuentan.
export function parseTerms(text) {
  return cleanTerms(text.split('\n'));
}

// Sin archivo local el chequeo sigue (en CI no existe), pero quien lo corre
// debe saber que solo se revisó la forma de los secretos.
export async function loadPrivateTerms(root, env = process.env) {
  let fileTerms = [];
  let hasLocalFile = true;
  try {
    fileTerms = parseTerms(await readFile(join(root, LOCAL_FILE), 'utf8'));
  } catch {
    hasLocalFile = false;
  }
  const extra = cleanTerms((env.CHECK_PUBLIC_EXTRA ?? '').split(','));
  return { terms: [...new Set([...fileTerms, ...extra])], hasLocalFile };
}

// Un solo hallazgo por línea para todos los términos privados: ni el nombre de
// la regla ni la cuenta deben dejar adivinar cuál término fue.
export function checkText(path, text, terms = []) {
  const findings = [];
  text.split('\n').forEach((line, i) => {
    for (const [rule, re] of RULES) {
      if (re.test(line)) findings.push({ path, line: i + 1, rule });
    }
    const lower = line.toLowerCase();
    if (terms.some((t) => lower.includes(t))) findings.push({ path, line: i + 1, rule: 'private-term' });
  });
  return findings;
}

// Produce { file } por cada archivo a revisar y { unreadable } por cada ruta
// (archivo o directorio) que no se pudo recorrer: se reporta, no se salta.
async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    yield { unreadable: dir };
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(full);
    } else if (entry.isFile()) {
      yield { file: full };
    } else if (entry.isSymbolicLink()) {
      // Se siguen los symlinks a archivos; a directorios no, para no salir
      // del repo ni entrar en ciclos. Uno roto se reporta como ilegible.
      try {
        if ((await stat(full)).isFile()) yield { file: full };
      } catch {
        yield { unreadable: full };
      }
    }
  }
}

// latin1 nunca truena y conserva los bytes ASCII, que es lo que casan los
// patrones; así un byte inválido o un \0 suelto no esconde un secreto. Un
// UTF-16 con BOM se decodifica de verdad. La tercera vista quita los NUL: el
// texto ASCII en UTF-16 o UTF-32 sin BOM vuelve a ser ASCII, y los números de
// línea siguen saliendo de \n.
function decodeAll(buf) {
  const views = [buf.toString('latin1')];
  const even = (b) => b.subarray(0, b.length - (b.length % 2));
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    views.push(even(buf.subarray(2)).toString('utf16le'));
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    // swap16 truena con longitud impar, de ahí el recorte.
    views.push(Buffer.from(even(buf.subarray(2))).swap16().toString('utf16le'));
  }
  views.push(Buffer.from(buf.filter((byte) => byte !== 0)).toString('latin1'));
  return views;
}

export async function scanRepo(root, { terms = [] } = {}) {
  const findings = [];
  for await (const item of walk(root)) {
    if (item.unreadable !== undefined) {
      const rel = relative(root, item.unreadable).split(sep).join('/');
      findings.push({ path: rel, line: 0, rule: 'unreadable' });
      continue;
    }
    const file = item.file;
    const rel = relative(root, file).split(sep).join('/');
    // El archivo local contiene justo los términos: revisarlo sería un
    // hallazgo por línea sin nada que corregir.
    if (rel === LOCAL_FILE || SKIP_EXT.some((e) => rel.toLowerCase().endsWith(e))) continue;
    let buf;
    try {
      buf = await readFile(file);
    } catch {
      findings.push({ path: rel, line: 0, rule: 'unreadable' });
      continue;
    }
    const seen = new Set();
    for (const text of decodeAll(buf)) {
      for (const f of checkText(rel, text, terms)) {
        const key = `${f.line}:${f.rule}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push(f);
        }
      }
    }
  }
  // npm empaqueta cli/LICENSE y no sube a buscar la de la raíz; si las dos se
  // separan, el paquete publicado llevaría una licencia distinta a la del repo.
  // Si cli/LICENSE no existe no se reporta aquí: eso lo atrapa check-pack.
  let copy = null;
  try {
    copy = await readFile(join(root, 'cli', 'LICENSE'));
  } catch {
    /* sin copia */
  }
  if (copy !== null) {
    let original = null;
    try {
      original = await readFile(join(root, 'LICENSE'));
    } catch {
      /* sin original: la copia no coincide con nada */
    }
    if (original === null || !copy.equals(original)) {
      findings.push({ path: 'cli/LICENSE', line: 0, rule: 'cli-license-copy' });
    }
  }
  return findings;
}

// realpath en ambos lados: invocado por un symlink, argv[1] no coincide con la
// URL del módulo y el chequeo saldría 0 sin revisar nada.
function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
  const { terms, hasLocalFile } = await loadPrivateTerms(root);
  // El aviso solo es cierto si de verdad no hubo términos privados: con la
  // variable de entorno sí se revisan, aunque falte el archivo local.
  if (!hasLocalFile && terms.length === 0) {
    process.stderr.write(`Aviso: no hay ${LOCAL_FILE}; solo se revisaron las reglas públicas.\n`);
  }
  const findings = await scanRepo(root, { terms });
  for (const f of findings) console.log(`${f.path}:${f.line} ${f.rule}`);
  process.exit(findings.length ? 1 : 0);
}
