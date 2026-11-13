// Revisa qué llevaría el paquete de npm, sin publicar nada. Falla si entra algo
// que no debe (pruebas, ayudantes de prueba, fuentes, mapas) o si falta lo
// indispensable: lo que se publica es inmutable y no se puede retirar.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// --ignore-scripts: `prepack` reconstruye dist/ y ensuciaría el JSON de salida;
// el chequeo debe mirar el dist/ que ya probó `npm test`, no uno recién hecho.
const pack = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd: root,
  encoding: 'utf8',
  // npm es un .cmd en Windows y no se puede lanzar sin shell.
  shell: process.platform === 'win32',
});
if (pack.status !== 0) {
  console.error(`npm pack falló (${pack.status}):\n${pack.stderr}`);
  process.exit(1);
}

let paths;
try {
  paths = JSON.parse(pack.stdout)[0].files.map((f) => f.path.replaceAll('\\', '/'));
} catch {
  console.error('No pude leer la salida de npm pack --json.');
  process.exit(1);
}

const problems = [];
const allowedExact = new Set(['package.json', 'README.md', 'LICENSE']);
for (const path of paths) {
  if (allowedExact.has(path)) continue;
  // dist/**/*.js y nada más: sin .d.ts, .js.map ni fuentes .ts.
  const isDistJs = /^dist\/.+\.js$/.test(path);
  const isTestFile = /(^|\/)[^/]*\.test\.js$/.test(path) || path.endsWith('/test-support.js');
  if (!isDistJs || isTestFile) problems.push(`no debería estar en el paquete: ${path}`);
}
for (const required of ['dist/bin.js', 'package.json', 'README.md', 'LICENSE']) {
  if (!paths.includes(required)) problems.push(`falta en el paquete: ${required}`);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// Cero dependencias de runtime: es una promesa del producto y de quien lo audite.
for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
  if (pkg[field] !== undefined) problems.push(`package.json declara ${field}: el cliente no debe tener dependencias`);
}

// Sin el shebang, `npx contentleader` falla en Linux y macOS aunque el archivo exista.
if (paths.includes('dist/bin.js') && !readFileSync(join(root, 'dist', 'bin.js'), 'utf8').startsWith('#!/usr/bin/env node')) {
  problems.push('dist/bin.js perdió la línea #!/usr/bin/env node');
}

if (problems.length > 0) {
  for (const p of problems) console.error(p);
  process.exit(1);
}
console.log(`Paquete correcto: ${paths.length} archivos.`);
