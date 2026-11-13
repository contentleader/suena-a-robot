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

const announce = (cmd = `npx contentleader trabajo ${JOB_ID}`) =>
  `Trabajo ${JOB_ID} creado. Si esta espera se interrumpe, no pidas otro: ${cmd}\n`;

test('generar --brand b1 --esperar: brand_id y esperar 0 con el plazo normal; nunca manda objetivo', async () => {
  const timeouts: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return original(ms);
  });
  const s = await setup({ post: [() => jsonResponse(200, generarListo())] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--brand', 'b1', '--esperar'), 0);
    assert.deepEqual(s.calls[0].body, { tema: 'tema', canales: ['x'], brand_id: 'b1', esperar: 0 });
    assert.deepEqual(timeouts, [30_000]);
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
    assert.equal(s.err(), announce(), 'sin terminal solo sale el id, nada de progreso');
    assert.deepEqual(s.calls[0].body, { tema: 'tema', canales: ['linkedin'], esperar: 0 });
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
    assert.equal(s.err(), announce() + '… procesando\n… listo\n');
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
    assert.equal(s.err(), announce(), 'con --json el id también sale, por stderr');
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
    assert.ok(s.err().includes('No sabemos si tu generación'));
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

test('el id sale en stderr antes del primer sondeo', async () => {
  let errAtFirstGet: string | null = null;
  let ref: { err: () => string } | undefined;
  const s = await setup({
    post: [() => jsonResponse(202, jobView('en_cola'))],
    get: [
      () => {
        errAtFirstGet ??= ref!.err();
        return jsonResponse(200, generarListo());
      },
    ],
  });
  ref = s;
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar'), 0);
    assert.equal(errAtFirstGet, announce());
  } finally {
    await s.cleanup();
  }
});

test('un 404 o una respuesta ilegible durante la espera conservan el id y cómo retomarlo', async () => {
  for (const reply of [
    () => jsonResponse(404, { error: { code: 'not_found', message: 'No encontramos ese trabajo.' } }),
    () => jsonResponse(200, { hola: 1 }),
  ]) {
    const s = await setup({ post: [() => jsonResponse(202, jobView('en_cola'))], get: [reply] });
    try {
      assert.equal(await s.run('--tema', 'tema', '--canales', 'linkedin', '--esperar'), 1);
      assert.ok(s.err().includes(`Trabajo ${JOB_ID} creado`));
      assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID}`));
      assert.equal(s.posts().length, 1);
    } finally {
      await s.cleanup();
    }
  }
});

const AMBIGUOUS = 'No sabemos si tu generación se alcanzó a crear. Antes de repetir el comando, revisa en https://contentleader.ai si ya aparece: repetirlo puede gastar otra generación.';

test('un POST que termina en timeout, error de red o 502 sin sobre: mensaje de fallo ambiguo y un solo POST', async () => {
  const failures: Array<() => Response> = [
    () => {
      throw new DOMException('timeout', 'TimeoutError');
    },
    () => {
      throw new TypeError('fetch failed');
    },
    () => new Response('<html>bad gateway</html>', { status: 502 }),
    () => new Response('<html>caído</html>', { status: 503 }),
  ];
  for (const f of failures) {
    for (const extra of [[], ['--esperar']]) {
      const s = await setup({ post: [f] });
      try {
        assert.equal(await s.run('--tema', 'tema', '--canales', 'x', ...extra), 1);
        assert.ok(s.err().includes(AMBIGUOUS), s.err());
        assert.ok(!s.err().includes('intenta de nuevo'));
        assert.equal(s.posts().length, 1);
      } finally {
        await s.cleanup();
      }
    }
  }
});

test('un POST con 200 y cuerpo que no es JSON (página de un proxy) también avisa que pudo crearse, con un solo POST', async () => {
  for (const extra of [[], ['--esperar']]) {
    const s = await setup({ post: [() => new Response('<html>portal cautivo</html>', { status: 200 })] });
    try {
      assert.equal(await s.run('--tema', 'tema', '--canales', 'x', ...extra), 1);
      assert.ok(s.err().includes(AMBIGUOUS), s.err());
      assert.ok(!s.err().includes('no pudimos leer'), s.err());
      assert.equal(s.posts().length, 1);
    } finally {
      await s.cleanup();
    }
  }
});

test('un 404 durante la espera da el mensaje de la API con el id y el comando, sin afirmar que sigue en curso', async () => {
  const s = await setup({
    post: [() => jsonResponse(202, jobView('en_cola'))],
    get: [() => jsonResponse(404, { error: { code: 'not_found', message: 'No encontramos ese trabajo.' } })],
  });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--esperar'), 1);
    assert.ok(s.err().includes(`No encontramos ese trabajo. Trabajo ${JOB_ID}`), s.err());
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID}`));
    assert.ok(!s.err().includes('sigue su curso'), s.err());
  } finally {
    await s.cleanup();
  }
});

test('un 500 con sobre de la API ("no se descontó") y un 400 se muestran como siempre', async () => {
  const s = await setup({
    post: [() => jsonResponse(500, { error: { code: 'internal', message: 'No pudimos poner tu generación en la cola. No se descontó de tu cuota; intenta de nuevo en un momento.' } })],
  });
  const t = await setup({ post: [() => jsonResponse(400, { error: { code: 'invalid_input', message: 'Manda "tema".' } })] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x'), 1);
    assert.ok(s.err().includes('No se descontó de tu cuota'));
    assert.ok(!s.err().includes('No sabemos'));
    assert.equal(await t.run('--tema', 'tema', '--canales', 'x'), 1);
    assert.ok(t.err().includes('Manda "tema".'));
  } finally {
    await s.cleanup();
    await t.cleanup();
  }
});

test('un POST con 200 que no es un trabajo también cuenta como ambiguo', async () => {
  const s = await setup({ post: [() => jsonResponse(200, { hola: 1 })] });
  try {
    assert.equal(await s.run('--tema', 'tema', '--canales', 'x', '--esperar'), 1);
    assert.ok(s.err().includes(AMBIGUOUS));
  } finally {
    await s.cleanup();
  }
});
