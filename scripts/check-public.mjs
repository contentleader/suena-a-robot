#!/usr/bin/env node
// Chequeo de higiene del repo público: falla si se cuela algo interno o con
// forma de secreto. Solo reporta ruta, línea y nombre de la regla, nunca el
// texto encontrado, para no copiar un secreto a los registros de CI.
import { readdir, readFile, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Palabras: no distinguen mayúsculas. Llaves: sí, porque su forma es exacta.
const WORD_RULES = [
  ['zztercero', /zztercero/i],
  ['service_role', /service_role/i],
  ['sb_secret_', /sb_secret_/i],
  ['abcdefghijklmnopqrst', /abcdefghijklmnopqrst/i],
  ['zzhost.example', /zzhost\.example/i],
  ['zzproveedor', /zzproveedor/i],
  ['zzempresa', /zzempresa/i],
  ['/home/zzusuario', /\/home\/zzusuario/i],
];
const KEY_RULES = [
  ['real-looking-key', /cl_live_[A-Za-z0-9_-]{12,}/],
  ['google-key', /AIza[0-9A-Za-z_-]{35}/],
  ['anthropic-key', /sk-ant-/],
  ['github-token', /(?:gh[pos]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['npm-token', /npm_[A-Za-z0-9]{30,}/],
  ['private-key', /-----BEGIN/],
];
const RULES = [...WORD_RULES, ...KEY_RULES];

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);
const SKIP_EXT = ['.png', '.jpg', '.zip', '.tgz'];
// Contienen los patrones a propósito; revisarlos sería un falso positivo eterno.
const SKIP_FILES = new Set(['scripts/check-public.mjs', 'scripts/check-public.test.mjs']);

export function checkText(path, text) {
  const findings = [];
  text.split('\n').forEach((line, i) => {
    for (const [rule, re] of RULES) {
      if (re.test(line)) findings.push({ path, line: i + 1, rule });
    }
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

export async function scanRepo(root) {
  const findings = [];
  for await (const item of walk(root)) {
    if (item.unreadable !== undefined) {
      const rel = relative(root, item.unreadable).split(sep).join('/');
      findings.push({ path: rel, line: 0, rule: 'unreadable' });
      continue;
    }
    const file = item.file;
    const rel = relative(root, file).split(sep).join('/');
    if (SKIP_FILES.has(rel) || SKIP_EXT.some((e) => rel.toLowerCase().endsWith(e))) continue;
    let buf;
    try {
      buf = await readFile(file);
    } catch {
      findings.push({ path: rel, line: 0, rule: 'unreadable' });
      continue;
    }
    const seen = new Set();
    for (const text of decodeAll(buf)) {
      for (const f of checkText(rel, text)) {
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
  const findings = await scanRepo(root);
  for (const f of findings) console.log(`${f.path}:${f.line} ${f.rule}`);
  process.exit(findings.length ? 1 : 0);
}
