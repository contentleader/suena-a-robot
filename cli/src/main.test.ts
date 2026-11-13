import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { main, type Ctx } from './main.js';
import { CliError, UsageError } from './errors.js';
import { COMMANDS, renderCommandHelp, renderRootHelp, commandSpec } from './help.js';
import { fakeKey, memoryDeps } from './test-support.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

test('sin argumentos y con --help imprime la ayuda raíz, salida 0', async () => {
  for (const argv of [[], ['--help'], ['-h']]) {
    const { deps, out, err } = memoryDeps();
    assert.equal(await main(argv, deps), 0);
    assert.equal(out(), renderRootHelp(deps.version));
    assert.equal(err(), '');
  }
});

test('--version imprime la versión de package.json', async () => {
  const { deps, out } = memoryDeps({ version: pkg.version });
  assert.equal(await main(['--version'], deps), 0);
  assert.equal(out(), `contentleader ${pkg.version}\n`);
  assert.equal(pkg.version, '0.1.0');
});

test('<comando> --help imprime su ayuda sin llamar al handler', async () => {
  const { deps, out } = memoryDeps();
  let called = false;
  const code = await main(['generar', '--help'], deps, {
    generar: async () => {
      called = true;
      return 0;
    },
  });
  assert.equal(code, 0);
  assert.equal(called, false);
  assert.equal(out(), renderCommandHelp(commandSpec('generar')));
});

test('-h también es ayuda del comando', async () => {
  const { deps, out } = memoryDeps();
  assert.equal(await main(['marcas', '-h'], deps), 0);
  assert.equal(out(), renderCommandHelp(commandSpec('marcas')));
});

test('--help después de -- es texto, no ayuda', async () => {
  const { deps, out } = memoryDeps();
  let seen: string[] = [];
  const code = await main(['suena-a-robot', '--', '--help'], deps, {
    'suena-a-robot': async (ctx: Ctx) => {
      seen = ctx.argv;
      return 0;
    },
  });
  assert.equal(code, 0);
  assert.deepEqual(seen, ['--', '--help']);
  assert.equal(out(), '');
});

test('el handler recibe los argumentos sin el nombre del comando', async () => {
  const { deps } = memoryDeps();
  let seen: string[] = [];
  await main(['marcas', '--json'], deps, {
    marcas: async (ctx) => {
      seen = ctx.argv;
      return 0;
    },
  });
  assert.deepEqual(seen, ['--json']);
});

test('comando desconocido: salida 2 con pista', async () => {
  const { deps, err, out } = memoryDeps();
  assert.equal(await main(['nada'], deps), 2);
  assert.match(err(), /Comando desconocido: nada/);
  assert.match(err(), /Prueba: npx contentleader --help/);
  assert.equal(out(), '');
});

test('UsageError del handler: salida 2 y sugiere la ayuda del comando', async () => {
  const { deps, err } = memoryDeps();
  const code = await main(['generar'], deps, {
    generar: async () => {
      throw new UsageError('x');
    },
  });
  assert.equal(code, 2);
  assert.ok(err().startsWith('Error: x'));
  assert.match(err(), /npx contentleader generar --help/);
});

test('una bandera desconocida es error de uso aunque no haya handler', async () => {
  const { deps, err } = memoryDeps();
  assert.equal(await main(['marcas', '--nada'], deps), 2);
  assert.match(err(), /Opción desconocida --nada/);
});

test('CliError del handler: salida 1', async () => {
  const { deps, err } = memoryDeps();
  const code = await main(['marcas'], deps, {
    marcas: async () => {
      throw new CliError('y');
    },
  });
  assert.equal(code, 1);
  assert.equal(err(), 'Error: y\n');
});

test('error inesperado: sin la key y sin stack', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const { deps, err } = memoryDeps();
  const code = await main(['marcas'], deps, {
    marcas: async () => {
      throw new Error(`boom ${key}`);
    },
  });
  assert.equal(code, 1);
  assert.match(err(), /^Error inesperado: boom \[redacted\]\n$/);
  assert.ok(!err().includes(key));
  assert.ok(!/\bat .*\(/.test(err()));
});

test('CONTENTLEADER_DEBUG=1 agrega el stack, también redactado', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const { deps, err } = memoryDeps({ env: { CONTENTLEADER_DEBUG: '1' } });
  const code = await main(['marcas'], deps, {
    marcas: async () => {
      throw new Error(`boom ${key}`);
    },
  });
  assert.equal(code, 1);
  assert.match(err(), /\n\s+at /);
  assert.ok(!err().includes(key));
  assert.match(err(), /\[redacted\]/);
});

test('un error que no es Error (un string lanzado) tampoco filtra la key', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const { deps, err } = memoryDeps();
  const code = await main(['marcas'], deps, {
    marcas: () => Promise.reject(key),
  });
  assert.equal(code, 1);
  assert.ok(!err().includes(key));
});

test('un comando sin handler responde que no está disponible, salida 1', async () => {
  for (const c of COMMANDS) {
    const { deps, err } = memoryDeps();
    assert.equal(await main([c.name], deps), 1);
    assert.equal(err(), `Error: el comando ${c.name} todavía no está disponible.\n`);
  }
});
