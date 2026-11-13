// Revisa qué llevaría el paquete de npm, sin publicar nada. Falla si entra algo
// que no debe (pruebas, ayudantes de prueba, fuentes, mapas) o si falta lo
// indispensable: lo que se publica es inmutable y no se puede retirar.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Exacto, con \n: un \r al final hace que Linux busque el intérprete "node\r"
// y `npx contentleader` falle con "no such file or directory".
const SHEBANG = '#!/usr/bin/env node\n';

function binTargets(pkg) {
  const bin = pkg.bin;
  if (typeof bin === 'string') return [bin];
  if (bin && typeof bin === 'object') return Object.values(bin).filter((v) => typeof v === 'string');
  return [];
}

// npm acepta "./dist/bin.js" y "dist/bin.js" en `bin`; la lista de `npm pack`
// siempre viene sin "./".
const normalize = (path) => path.replaceAll('\\', '/').replace(/^\.\//, '');

/**
 * Función pura para poder probarla sin correr `npm pack`: recibe la lista de
 * archivos del paquete, el package.json ya leído y una forma de leer un
 * archivo del paquete por su ruta relativa.
 */
export function packProblems(paths, pkg, readPackageFile) {
  const problems = [];
  const allowedExact = new Set(['package.json', 'README.md', 'LICENSE']);
  for (const path of paths) {
    if (allowedExact.has(path)) continue;
    // dist/**/*.js y nada más: sin .d.ts, .js.map ni fuentes .ts.
    const isDistJs = /^dist\/.+\.js$/.test(path);
    const isTestFile = /(^|\/)[^/]*\.test\.js$/.test(path) || path.endsWith('/test-support.js');
    if (!isDistJs || isTestFile) problems.push(`no debería estar en el paquete: ${path}`);
  }
  for (const required of ['package.json', 'README.md', 'LICENSE']) {
    if (!paths.includes(required)) problems.push(`falta en el paquete: ${required}`);
  }

  // Cero dependencias de runtime: es una promesa del producto y de quien lo audite.
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
    if (pkg[field] !== undefined) problems.push(`package.json declara ${field}: el cliente no debe tener dependencias`);
  }

  // Se revisa el binario que npm va a enlazar, no un nombre fijo: si `bin`
  // apunta a un archivo que no viaja en el paquete, `npx contentleader` no
  // encuentra nada que correr aunque dist/bin.js exista.
  const targets = binTargets(pkg).map(normalize);
  if (targets.length === 0) problems.push('package.json no declara bin: npx no tendría qué correr');
  for (const target of targets) {
    if (!paths.includes(target)) {
      problems.push(`bin apunta a ${target}, que no está en el paquete`);
      continue;
    }
    if (!readPackageFile(target).startsWith(SHEBANG)) {
      problems.push(`${target} debe empezar con #!/usr/bin/env node y un salto de línea \\n (sin \\r)`);
    }
  }
  return problems;
}

// realpath en ambos lados, igual que check-public: invocado por un symlink,
// argv[1] no coincide con la URL del módulo.
function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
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
    paths = JSON.parse(pack.stdout)[0].files.map((f) => normalize(f.path));
  } catch {
    console.error('No pude leer la salida de npm pack --json.');
    process.exit(1);
  }

  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const problems = packProblems(paths, pkg, (path) => readFileSync(join(root, path), 'utf8'));
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
  console.log(`Paquete correcto: ${paths.length} archivos.`);
}
