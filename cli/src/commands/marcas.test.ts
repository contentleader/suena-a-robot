import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import { fakeKey, jsonResponse, memoryDeps } from '../test-support.js';

const A = { id: '3f2a9c1e-7b4d-4e0a-9f55-0a1b2c3d4e5f', nombre: 'Panadería La Espiga', trato: 'tú', por_defecto: true, creada: '2026-09-14T17:22:08.512344+00:00' };
const B = { id: 'c0d1e2f3-1111-4222-8333-444455556666', nombre: 'La Espiga Catering', trato: 'usted', por_defecto: false, creada: '2026-10-02T09:01:44.002001+00:00' };

type Call = { url: string; method: string; headers: Record<string, string> };

// El servidor real responde un objeto { marcas: [...] }, no un arreglo.
async function setup(opts: { reply?: () => Response; key?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-marcas-'));
  const key = fakeKey('FROMENV00001');
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, ...(opts.key === false ? {} : { CONTENTLEADER_API_KEY: key }) },
    homedir: () => root,
  });
  const calls: Call[] = [];
  m.deps.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method), headers: (init?.headers ?? {}) as Record<string, string> });
    return Promise.resolve(opts.reply ? opts.reply() : jsonResponse(200, { marcas: [A, B] }));
  }) as typeof fetch;
  return {
    ...m,
    key,
    calls,
    run: (...argv: string[]) => main(['marcas', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test('marcas con 2 marcas: GET /marcas con la key; una línea por marca y la primera dice por defecto', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].method, 'GET');
    assert.ok(s.calls[0].url.endsWith('/v1/marcas'));
    assert.equal(s.calls[0].headers.Authorization, `Bearer ${s.key}`);
    assert.equal(s.calls[0].headers['X-CL-Client'], 'cli');
    assert.equal(s.out(), `${A.id}  ${A.nombre}  (tú) · por defecto\n${B.id}  ${B.nombre}  (usted)\n`);
    assert.ok(!s.out().includes(s.key) && !s.err().includes(s.key));
  } finally {
    await s.cleanup();
  }
});

test('marcas con lista vacía: invita a crear una', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { marcas: [] }) });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.out(), 'Tu workspace todavía no tiene marcas. Crea una en https://contentleader.ai/brand.\n');
  } finally {
    await s.cleanup();
  }
});

test('una respuesta sin marcas o con algo que no es arreglo se trata como lista vacía, sin tronar', async () => {
  for (const body of [{}, { marcas: null }, { marcas: 'x' }, { marcas: { a: 1 } }]) {
    const s = await setup({ reply: () => jsonResponse(200, body) });
    try {
      assert.equal(await s.run(), 0, JSON.stringify(body));
      assert.match(s.out(), /todavía no tiene marcas/);
    } finally {
      await s.cleanup();
    }
  }
});

test('un arreglo directo (forma que el servidor no usa) tampoco truena', async () => {
  const s = await setup({ reply: () => jsonResponse(200, [A]) });
  try {
    assert.equal(await s.run(), 0);
    assert.match(s.out(), /todavía no tiene marcas/);
  } finally {
    await s.cleanup();
  }
});

test('marcas sin key: 401 con signup_url y la sugerencia de login, salida 1', async () => {
  const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=unauthorized';
  const s = await setup({
    key: false,
    reply: () => jsonResponse(401, { error: { code: 'unauthorized', message: 'Falta la API key. Conecta tu cuenta en Content Leader para obtener una.', signup_url: signup } }),
  });
  try {
    assert.equal(await s.run(), 1);
    assert.ok(!('Authorization' in s.calls[0].headers));
    assert.ok(s.err().includes('Falta la API key.'));
    assert.ok(s.err().includes(signup));
    assert.ok(s.err().includes('npx contentleader login'));
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('marcas --json: la respuesta tal cual llegó (el objeto), y stderr vacío', async () => {
  const body = { marcas: [A, B] };
  const s = await setup({ reply: () => jsonResponse(200, body) });
  try {
    assert.equal(await s.run('--json'), 0);
    assert.equal(s.out(), JSON.stringify(body, null, 2) + '\n');
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('marcas --json con una respuesta rara imprime lo que llegó', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { marcas: 'x' }) });
  try {
    assert.equal(await s.run('--json'), 0);
    assert.equal(s.out(), JSON.stringify({ marcas: 'x' }, null, 2) + '\n');
  } finally {
    await s.cleanup();
  }
});

test('marcas --json y 401: stderr es solo el JSON del error', async () => {
  const error = { code: 'unauthorized', message: 'Falta la API key.', signup_url: 'https://contentleader.ai/conectar?ref=cli' };
  const s = await setup({ key: false, reply: () => jsonResponse(401, { error }) });
  try {
    assert.equal(await s.run('--json'), 1);
    assert.deepEqual(JSON.parse(s.err()), { error });
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('un nombre con secuencias de escape no llega a la terminal', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { marcas: [{ ...A, nombre: 'Pan\u001b[2J\nx' }] }) });
  try {
    await s.run();
    assert.ok(!s.out().includes('\u001b'));
    assert.equal(s.out().split('\n').length, 2);
  } finally {
    await s.cleanup();
  }
});

test('marcas no acepta posicionales: error de uso', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('sobra'), 2);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('un elemento de marcas que no es objeto se ignora en vez de tronar', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { marcas: [null, 'x', 7, A] }) });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.out(), `${A.id}  ${A.nombre}  (tú) · por defecto\n`);
  } finally {
    await s.cleanup();
  }
});

test('los controles de dirección y de ancho cero no llegan a la terminal', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { marcas: [{ ...A, nombre: 'Pan\u202Eadaría\u200B\u2066x' }] }) });
  try {
    await s.run();
    assert.equal(s.out(), `${A.id}  Panadaríax  (tú) · por defecto\n`);
  } finally {
    await s.cleanup();
  }
});
