import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveCredentials } from './credentials.js';
import { defaultHandlers, main, type Ctx } from './main.js';
import { runLogin } from './commands/login.js';
import { runBrandKit } from './commands/brand-kit.js';
import { runMarcas as runMarcasCommand } from './commands/marcas.js';
import { runSuenaARobot } from './commands/suena-a-robot.js';
import { CliError, UsageError } from './errors.js';
import { API_BASE } from './api-client.js';
import { COMMANDS, renderCommandHelp, renderRootHelp, commandSpec } from './help.js';
import { fakeKey, jsonResponse, memoryDeps } from './test-support.js';
import { runCarrusel } from './commands/carrusel.js';
import { runGenerar } from './commands/generar.js';
import { runTrabajo } from './commands/trabajo.js';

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

test('comando desconocido: lo escrito pasa por redact', async () => {
  const { deps, err } = memoryDeps();
  const typed = fakeKey('ABCDEFGHIJKL0123');
  assert.equal(await main([typed], deps), 2);
  assert.ok(!err().includes(typed));
  assert.match(err(), /Comando desconocido: \[redacted\]/);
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

// --- Cliente HTTP y errores de la API ---

const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=unauthorized';
const unauthorizedBody = { error: { code: 'unauthorized', message: 'Necesitas una API key.', signup_url: signup } };

async function runMarcas(response: () => Response, env: Record<string, string> = {}) {
  const t = memoryDeps({ env, fetch: (() => Promise.resolve(response())) as typeof fetch });
  const code = await main(['marcas'], t.deps, {
    marcas: async (ctx) => {
      await ctx.client.request('GET', '/marcas');
      return 0;
    },
  });
  return { code, err: t.err(), out: t.out() };
}

test('401 sin key: mensaje, signup_url y cómo conectar la cuenta, salida 1', async () => {
  const { code, err } = await runMarcas(() => jsonResponse(401, unauthorizedBody));
  assert.equal(code, 1);
  assert.ok(err.startsWith('Error: Necesitas una API key.\n'));
  assert.ok(err.includes(`Crea tu cuenta o conecta tu key: ${signup}`));
  assert.match(err, /Conecta tu cuenta con: npx contentleader login/);
});

test('401 con key: no afirma que sea inválida y no la imprime', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const { code, err } = await runMarcas(() => jsonResponse(401, unauthorizedBody), { CONTENTLEADER_API_KEY: key });
  assert.equal(code, 1);
  assert.match(err, /Si tu key fue revocada o ya no sirve, crea otra con: npx contentleader login/);
  assert.ok(!err.includes('Conecta tu cuenta con:'));
  assert.ok(!err.includes(key));
});

test('429: imprime el message y la signup_url', async () => {
  const body = { error: { code: 'rate_limited', message: 'Llegaste al límite de hoy.', signup_url: 'https://contentleader.ai/conectar?ref=cli&utm_content=rate_limited' } };
  const { code, err } = await runMarcas(() => jsonResponse(429, body, { 'Retry-After': '60' }));
  assert.equal(code, 1);
  assert.match(err, /^Error: Llegaste al límite de hoy\.\n/);
  assert.match(err, /Crea tu cuenta o conecta tu key: https:\/\/contentleader\.ai\/conectar\?ref=cli&utm_content=rate_limited/);
  assert.ok(!err.includes('npx contentleader login'));
});

test('402 con key: manda a revisar el plan, no a crear cuenta ni a conectar la key', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const url = 'https://contentleader.ai/conectar?ref=cli&utm_content=quota_exceeded';
  const body = { error: { code: 'quota_exceeded', message: 'Ya usaste las generaciones de tu plan en este periodo.', signup_url: url } };
  const { code, err } = await runMarcas(() => jsonResponse(402, body), { CONTENTLEADER_API_KEY: key });
  assert.equal(code, 1);
  assert.ok(err.startsWith('Error: Ya usaste las generaciones de tu plan en este periodo.\n'));
  assert.ok(err.includes(`Revisa tu plan: ${url}`));
  assert.ok(!err.includes('Crea tu cuenta'));
  assert.ok(!err.includes('npx contentleader login'));
});

test('402 sin key: sigue ofreciendo crear la cuenta', async () => {
  const url = 'https://contentleader.ai/conectar?ref=cli&utm_content=quota_exceeded';
  const body = { error: { code: 'quota_exceeded', message: 'Llegaste al tope.', signup_url: url } };
  const { err } = await runMarcas(() => jsonResponse(402, body));
  assert.ok(err.includes(`Crea tu cuenta o conecta tu key: ${url}`));
  assert.ok(!err.includes('Revisa tu plan'));
});

test('un error sin signup_url no imprime la línea de la cuenta', async () => {
  const body = { error: { code: 'invalid_input', message: 'Falta el tema.' } };
  const { code, err } = await runMarcas(() => jsonResponse(400, body));
  assert.equal(code, 1);
  assert.equal(err, 'Error: Falta el tema.\n');
});

test('si la API devuelve la key en su mensaje, no se imprime', async () => {
  const key = fakeKey('ABCDEFGHIJKL1234');
  const body = { error: { code: 'invalid_input', message: `rara ${key}` } };
  const { err } = await runMarcas(() => jsonResponse(400, body));
  assert.ok(!err.includes(key));
});

test('NetworkError: salida 1 con su mensaje', async () => {
  const t = memoryDeps({ fetch: (() => Promise.reject(new Error('ECONNREFUSED'))) as typeof fetch });
  const code = await main(['marcas'], t.deps, {
    marcas: async (ctx) => {
      await ctx.client.request('GET', '/marcas');
      return 0;
    },
  });
  assert.equal(code, 1);
  assert.equal(t.err(), 'Error: No pudimos conectar con la API de contentleader. Revisa tu conexión e intenta de nuevo.\n');
});

test('Ctx trae baseUrl: la API real por omisión y localhost si se pide', async () => {
  const seen: string[] = [];
  const handler = async (ctx: Ctx) => {
    seen.push(ctx.baseUrl);
    return 0;
  };
  await main(['marcas'], memoryDeps().deps, { marcas: handler });
  await main(['marcas'], memoryDeps({ env: { CONTENTLEADER_API_URL: 'http://localhost:8787/v1/' } }).deps, { marcas: handler });
  assert.deepEqual(seen, [API_BASE, 'http://localhost:8787/v1']);
});

test('CONTENTLEADER_API_URL ajena: error de uso (salida 2) y el handler no corre', async () => {
  const t = memoryDeps({ env: { CONTENTLEADER_API_URL: 'https://evil.example/v1' } });
  let called = false;
  const code = await main(['marcas'], t.deps, {
    marcas: async () => {
      called = true;
      return 0;
    },
  });
  assert.equal(code, 2);
  assert.equal(called, false);
  assert.match(t.err(), /CONTENTLEADER_API_URL solo acepta localhost/);
});

test('la ayuda funciona aunque CONTENTLEADER_API_URL sea inválida', async () => {
  const t = memoryDeps({ env: { CONTENTLEADER_API_URL: 'https://evil.example/v1' } });
  assert.equal(await main(['marcas', '--help'], t.deps), 0);
});

test('el cliente de Ctx usa la key guardada, y la variable de entorno gana', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cl-main-'));
  try {
    const { deps } = memoryDeps({ env: { XDG_CONFIG_HOME: root }, homedir: () => root });
    const seen: boolean[] = [];
    const handler = async (ctx: Ctx) => {
      seen.push(await ctx.client.hasKey());
      return 0;
    };
    await main(['marcas'], deps, { marcas: handler });
    await saveCredentials(deps, {
      api_key: fakeKey('STORED000001'),
      prefijo: null,
      workspace: null,
      guardada: '2026-11-13T00:00:00.000Z',
    });
    await main(['marcas'], deps, { marcas: handler });
    assert.deepEqual(seen, [false, true]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('defaultHandlers registra login con el flujo real', () => {
  assert.equal(defaultHandlers.login, runLogin);
});

test('defaultHandlers registra suena-a-robot', () => {
  assert.equal(defaultHandlers['suena-a-robot'], runSuenaARobot);
});

test('Ctx.json refleja --json solo como bandera real', async () => {
  const seen: boolean[] = [];
  const handler = async (ctx: Ctx) => {
    seen.push(ctx.json);
    return 0;
  };
  const { deps } = memoryDeps();
  await main(['marcas', '--json'], deps, { marcas: handler });
  await main(['marcas'], deps, { marcas: handler });
  await main(['suena-a-robot', '--', '--json'], deps, { 'suena-a-robot': handler });
  assert.deepEqual(seen, [true, false, false]);
});

test('defaultHandlers registra brand-kit y marcas', () => {
  assert.equal(defaultHandlers['brand-kit'], runBrandKit);
  assert.equal(defaultHandlers.marcas, runMarcasCommand);
});

test('defaultHandlers registra generar y trabajo', () => {
  assert.equal(defaultHandlers.generar, runGenerar);
  assert.equal(defaultHandlers.trabajo, runTrabajo);
});

test('defaultHandlers registra carrusel', () => {
  assert.equal(defaultHandlers.carrusel, runCarrusel);
});
