#!/usr/bin/env node
// Chequeo de higiene del repo público: falla si se cuela algo interno o con
// forma de secreto. Solo reporta ruta, línea y nombre de la regla, nunca el
// texto encontrado, para no copiar un secreto a los registros de CI.
import { readdir, readFile } from 'node:fs/promises';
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
  ['real-looking-key', /cl_live_[A-Za-z0-9]{12,}/],
  ['google-key', /AIza[0-9A-Za-z_-]{35}/],
  ['anthropic-key', /sk-ant-/],
  ['github-token', /gh[pos]_[A-Za-z0-9]{20,}/],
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

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

export async function scanRepo(root) {
  const findings = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const file of walk(root)) {
    const rel = relative(root, file).split(sep).join('/');
    if (SKIP_FILES.has(rel) || SKIP_EXT.some((e) => rel.toLowerCase().endsWith(e))) continue;
    let text;
    try {
      // Un binario sin extensión conocida no decodifica como UTF-8: se salta.
      text = decoder.decode(await readFile(file));
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    findings.push(...checkText(rel, text));
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const findings = await scanRepo(root);
  for (const f of findings) console.log(`${f.path}:${f.line} ${f.rule}`);
  process.exit(findings.length ? 1 : 0);
}
