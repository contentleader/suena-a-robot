import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import { fakeKey, generarListo, JOB_ID, jobView, jsonResponse, memoryDeps, scriptedFetch } from '../test-support.js';

type Reply = Response | (() => Response);

async function setup(script: { post: Reply[]; get?: Reply[] }, opts: { tty?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-generar-'));
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, CONTENTLEADER_API_KEY: fakeKey('FROMENV00001') },
    homedir: () => root,
    stderrIsTTY: opts.tty === true,
  });
  const api = scriptedFetch(script);
  m.deps.fetch = api.fetch;
  return {
    ...m,
    calls: api.calls,
    posts: () => api.calls.filter((c) => c.method === 'POST'),
    run: (...argv: string[]) => main(['generar', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

const created = () => jsonResponse(202, jobView('en_cola'));

test('generar sin --tema, sin --canales o con canales vacíos: salida 2 y ninguna petición', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--canales', 'instagram'), 2);
    assert.equal(await s.run('--tema', 'algo largo'), 2);
    assert.equal(await s.run('--tema', 'algo largo', '--canales', ','), 2);
    assert.equal(await s.run('--tema', 'algo largo', '--canales', ' , '), 2);
    assert.equal(await s.run('--tema', '   ', '--canales', 'x'), 2);
    assert.equal(await s.run('--tema', 'algo largo', '--canales', 'x', 'sobra'), 2);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('generar sin --esperar: cuerpo exacto, esperar 0, imprime id y cómo consultarlo; no sondea', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--tema', 'x y', '--canales', 'instagram,linkedin'), 0);
    assert.equal(s.calls.length, 1);
    assert.ok(s.calls[0].url.endsWith('/v1/generar'));
    assert.deepEqual(s.calls[0].body, { tema: 'x y', canales: ['instagram', 'linkedin'], esperar: 0 });
    assert.ok(s.out().includes(`Trabajo creado: ${JOB_ID} (en_cola).`));
    assert.ok(s.out().includes(`Consúltalo con: npx contentleader trabajo ${JOB_ID}`));
  } finally {
    await s.cleanup();
  }
});

test('--canales se recorta, pasa a minúsculas y descarta vacíos; los repetidos los valida el servidor', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', ' Instagram, LINKEDIN ,,instagram'), 0);
    assert.deepEqual(s.calls[0].body, { tema: 'tema', canales: ['instagram', 'linkedin', 'instagram'], esperar: 0 });
  } finally {
    await s.cleanup();
  }
});

test('generar --brand b1 --esperar: brand_id y esperar 60 con plazo de 90 s; nunca manda objetivo', async () => {
  const timeouts: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return original(ms);
  });
  const s = await setup({ post: [() => jsonResponse(200, generarListo())] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--brand', 'b1', '--esperar'), 0);
    assert.deepEqual(s.calls[0].body, { tema: 'tema', canales: ['x'], brand_id: 'b1', esperar: 60 });
    assert.deepEqual(timeouts, [90_000]);
  } finally {
    spy.mock.restore();
    await s.cleanup();
  }
});

test('--esperar con 202 procesando y luego listo: muestra las piezas; sin TTY no hay progreso en stderr', async () => {
  const s = await setup({
    post: [() => jsonResponse(202, jobView('procesando'))],
    get: [() => jsonResponse(200, jobView('procesando')), () => jsonResponse(200, generarListo())],
  });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar'), 0);
    assert.equal(s.posts().length, 1, 'el POST no se repite: cada uno gasta una generación');
    assert.equal(s.calls.filter((c) => c.method === 'GET').length, 2);
    assert.ok(s.calls[1].url.endsWith(`/v1/trabajos/${JOB_ID}`));
    assert.match(s.out(), /── linkedin ──/);
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('con TTY el progreso es una línea por sondeo en stderr', async () => {
  const s = await setup(
    {
      post: [() => jsonResponse(202, jobView('en_cola'))],
      get: [() => jsonResponse(200, jobView('procesando')), () => jsonResponse(200, generarListo())],
    },
    { tty: true },
  );
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar'), 0);
    assert.equal(s.err(), '… procesando\n… listo\n');
  } finally {
    await s.cleanup();
  }
});

test('--esperar con la respuesta ya final: la muestra sin sondear', async () => {
  const s = await setup({ post: [() => jsonResponse(200, generarListo())] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar'), 0);
    assert.equal(s.calls.length, 1);
    assert.match(s.out(), /── linkedin ──/);
  } finally {
    await s.cleanup();
  }
});

test('--esperar --json: stdout es solo el JSON del trabajo final', async () => {
  const final = generarListo();
  const s = await setup({
    post: [() => jsonResponse(202, jobView('procesando'))],
    get: [() => jsonResponse(200, final)],
  });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar', '--json'), 0);
    assert.deepEqual(JSON.parse(s.out()), final);
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('sin --esperar y con --json: stdout es el JSON del trabajo creado', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--json'), 0);
    assert.deepEqual(JSON.parse(s.out()), jobView('en_cola'));
  } finally {
    await s.cleanup();
  }
});

test('--esperar y trabajo fallido: salida 1 con el mensaje', async () => {
  const mensaje = 'La generación falló. No se descontó de tu cuota; intenta de nuevo.';
  const s = await setup({ post: [() => jsonResponse(200, jobView('fallido', { mensaje }))] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--esperar'), 1);
    assert.ok((s.out() + s.err()).includes(mensaje));
  } finally {
    await s.cleanup();
  }
});

test('--esperar y la espera se agota: el error trae el id y cómo seguir, sin repetir el POST', async () => {
  const s = await setup({
    post: [() => jsonResponse(202, jobView('en_cola'))],
    get: [() => jsonResponse(200, jobView('procesando'))],
  });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--esperar'), 1);
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID}`));
    assert.equal(s.posts().length, 1);
  } finally {
    await s.cleanup();
  }
});

test('402 quota_exceeded: el mensaje y el signup_url salen por stderr, salida 1, y no se reintenta', async () => {
  const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=quota_exceeded';
  const s = await setup({
    post: [
      () =>
        jsonResponse(402, {
          error: { code: 'quota_exceeded', message: 'Ya usaste las generaciones de tu plan en este periodo.', signup_url: signup },
        }),
    ],
  });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x'), 1);
    assert.ok(s.err().includes('Ya usaste las generaciones de tu plan'));
    assert.ok(s.err().includes(signup));
    assert.equal(s.posts().length, 1);
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('una respuesta del POST que no es un trabajo: error legible, sin sondear', async () => {
  const s = await setup({ post: [() => jsonResponse(202, { hola: 1 })] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--esperar'), 1);
    assert.match(s.err(), /no pudimos leer/);
    assert.equal(s.calls.length, 1);
  } finally {
    await s.cleanup();
  }
});

test('el id y el estado del trabajo creado se sanean al imprimirse', async () => {
  const s = await setup({ post: [() => jsonResponse(202, jobView('en_cola', { trabajo_id: 'abc\u001b[2J‮' }))] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x'), 0);
    assert.ok(!/[\u001b‮]/.test(s.out()));
  } finally {
    await s.cleanup();
  }
});
