import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import { jsonResponse, memoryDeps } from '../test-support.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };

const KIT = {
  marca: 'Panadería La Espiga',
  propuesta: 'Pan de masa madre horneado cada mañana en la colonia Roma.',
  audiencias: ['Vecinos de la Roma y Condesa', 'Restaurantes que compran al mayoreo'],
  voz: { tono: ['cálido', 'directo'], trato: 'usted' },
  palabras_si: ['masa madre', 'horneado hoy'],
  palabras_no: ['premium', 'experiencia gastronómica'],
  colores: ['#C8833A', '#2B1D14'],
  brand_kit_id: null as string | null,
};

async function setup(opts: { reply?: () => Response; stderrIsTTY?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-bk-'));
  const m = memoryDeps({ env: { XDG_CONFIG_HOME: root }, homedir: () => root, stderrIsTTY: opts.stderrIsTTY ?? false });
  const calls: Call[] = [];
  m.deps.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: String(init?.method),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    // `reply` puede lanzar: así se simula un corte de red o un plazo vencido.
    return Promise.resolve().then(() => (opts.reply ? opts.reply() : jsonResponse(200, KIT)));
  }) as typeof fetch;
  return {
    ...m,
    calls,
    run: (...argv: string[]) => main(['brand-kit', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test('brand-kit <url>: POST /brand-kit-desde-url con { url, guardar: false } y X-CL-Client', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('https://pan.mx'), 0);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].method, 'POST');
    assert.ok(s.calls[0].url.endsWith('/v1/brand-kit-desde-url'));
    assert.deepEqual(s.calls[0].body, { url: 'https://pan.mx', guardar: false });
    assert.equal(s.calls[0].headers['X-CL-Client'], 'cli');
  } finally {
    await s.cleanup();
  }
});

test('--guardar: la URL viaja sin tocar (el servidor la normaliza y la protege)', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('pan.mx', '--guardar'), 0);
    assert.deepEqual(s.calls[0].body, { url: 'pan.mx', guardar: true });
  } finally {
    await s.cleanup();
  }
});

test('una URL con espacios, mayúsculas o esquema raro se manda tal cual', async () => {
  const s = await setup();
  try {
    await s.run('  HTTP://Pan.MX/a b  ');
    assert.equal(s.calls[0].body.url, '  HTTP://Pan.MX/a b  ');
  } finally {
    await s.cleanup();
  }
});

test('sin URL o con dos: salida 2, con ejemplo y sin petición', async () => {
  for (const argv of [[], ['https://a.mx', 'https://b.mx']]) {
    const s = await setup();
    try {
      assert.equal(await s.run(...argv), 2);
      assert.match(s.err(), /npx contentleader brand-kit https:\/\/tusitio\.mx/);
      assert.equal(s.calls.length, 0);
      assert.equal(s.out(), '');
    } finally {
      await s.cleanup();
    }
  }
});

test('respuesta completa: marca, propuesta, audiencias, voz, palabras y colores', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('https://pan.mx'), 0);
    const out = s.out();
    assert.ok(out.includes('Marca: Panadería La Espiga'));
    assert.ok(out.includes('Propuesta: Pan de masa madre horneado cada mañana en la colonia Roma.'));
    assert.ok(out.includes('Audiencias:\n  - Vecinos de la Roma y Condesa\n  - Restaurantes que compran al mayoreo'));
    assert.ok(out.includes('Voz: cálido, directo · trato usted'));
    assert.ok(out.includes('Palabras que sí: masa madre, horneado hoy'));
    assert.ok(out.includes('Palabras que no: premium, experiencia gastronómica'));
    assert.ok(out.includes('Colores: #C8833A, #2B1D14'));
    assert.ok(!out.includes('Guardada como marca'));
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('"Guardada como marca <id>." solo cuando hay brand_kit_id', async () => {
  const id = '3f2a9c1e-7b4d-4e0a-9f55-0a1b2c3d4e5f';
  const s = await setup({ reply: () => jsonResponse(200, { ...KIT, brand_kit_id: id }) });
  try {
    await s.run('pan.mx', '--guardar');
    assert.ok(s.out().includes(`Guardada como marca ${id}.`));
  } finally {
    await s.cleanup();
  }
});

test('listas vacías (colores, audiencias) no dejan rótulos huérfanos', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { ...KIT, colores: [], audiencias: [], palabras_no: [] }) });
  try {
    assert.equal(await s.run('pan.mx'), 0);
    assert.ok(!s.out().includes('Colores:'));
    assert.ok(!s.out().includes('Audiencias:'));
    assert.ok(!s.out().includes('Palabras que no:'));
  } finally {
    await s.cleanup();
  }
});

test('el texto del sitio no puede pintar secuencias de escape en la terminal', async () => {
  const s = await setup({ reply: () => jsonResponse(200, { ...KIT, marca: 'Pan\u001b[2J', propuesta: 'a\nb\u0007' }) });
  try {
    await s.run('pan.mx');
    assert.ok(!s.out().includes('\u001b') && !s.out().includes('\u0007'));
  } finally {
    await s.cleanup();
  }
});

test('--json: stdout idéntico a la respuesta formateada y stderr vacío', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('https://pan.mx', '--json'), 0);
    assert.equal(s.out(), JSON.stringify(KIT, null, 2) + '\n');
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('400 al abrir el sitio: salida 1 con el mensaje de la API y stdout vacío', async () => {
  const message = 'No pudimos abrir ese sitio. Revisa que la dirección esté bien escrita y que abra en un navegador.';
  const s = await setup({ reply: () => jsonResponse(400, { error: { code: 'invalid_input', message } }) });
  try {
    assert.equal(await s.run('pan.mx'), 1);
    assert.ok(s.err().includes(message));
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('429 anónimo: stderr con message y signup_url', async () => {
  const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=rate_limited';
  const s = await setup({
    reply: () =>
      jsonResponse(429, { error: { code: 'rate_limited', message: 'Ya usaste los 3 Brand Kits gratis de hoy.', signup_url: signup } }, { 'Retry-After': '100' }),
  });
  try {
    assert.equal(await s.run('pan.mx'), 1);
    assert.ok(s.err().includes('Ya usaste los 3 Brand Kits gratis de hoy.'));
    assert.ok(s.err().includes(signup));
  } finally {
    await s.cleanup();
  }
});

test('errores de --guardar (401 sin key, 401 sin permiso, 402): salen por el camino normal, sin texto propio', async () => {
  const cases: Array<[number, string, string]> = [
    [401, 'unauthorized', 'Para guardar el Brand Kit como marca necesitas una API key de contentleader.'],
    [401, 'unauthorized', 'Solo el dueño o un admin del workspace puede guardar marcas.'],
    [402, 'quota_exceeded', 'Tu plan Starter permite 1 marca y ya está ocupada. Sube de plan para guardar otra.'],
  ];
  for (const [status, code, message] of cases) {
    const s = await setup({
      reply: () => jsonResponse(status, { error: { code, message, signup_url: 'https://contentleader.ai/conectar?ref=cli' } }),
    });
    try {
      assert.equal(await s.run('pan.mx', '--guardar'), 1, message);
      assert.ok(s.err().startsWith(`Error: ${message}\n`));
      assert.ok(s.err().includes('https://contentleader.ai/conectar?ref=cli'));
      assert.equal(s.out(), '');
    } finally {
      await s.cleanup();
    }
  }
});

test('--json y error: stderr trae solo el JSON { error }', async () => {
  const error = { code: 'invalid_input', message: 'No pudimos abrir ese sitio.' };
  const s = await setup({ reply: () => jsonResponse(400, { error }) });
  try {
    assert.equal(await s.run('pan.mx', '--json'), 1);
    assert.deepEqual(JSON.parse(s.err()), { error });
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('con terminal en stderr y sin --json avisa que puede tardar; sin terminal o con --json no escribe nada', async () => {
  const aviso = 'Leyendo el sitio… puede tardar hasta un minuto.\n';
  const tty = await setup({ stderrIsTTY: true });
  try {
    await tty.run('pan.mx');
    assert.equal(tty.err(), aviso);
    assert.ok(!tty.out().includes('Leyendo el sitio'));
  } finally {
    await tty.cleanup();
  }
  const ttyJson = await setup({ stderrIsTTY: true });
  try {
    await ttyJson.run('pan.mx', '--json');
    assert.equal(ttyJson.err(), '');
  } finally {
    await ttyJson.cleanup();
  }
  const plain = await setup({ stderrIsTTY: false });
  try {
    await plain.run('pan.mx');
    assert.equal(plain.err(), '');
  } finally {
    await plain.cleanup();
  }
});

test('el aviso de espera sale antes de la petición; un uso incorrecto no lo imprime', async () => {
  const s = await setup({ stderrIsTTY: true });
  try {
    let errAtFetch = '';
    const realFetch = s.deps.fetch;
    s.deps.fetch = ((...a: Parameters<typeof fetch>) => {
      errAtFetch = s.err();
      return realFetch(...a);
    }) as typeof fetch;
    await s.run('pan.mx');
    assert.equal(errAtFetch, 'Leyendo el sitio… puede tardar hasta un minuto.\n');
  } finally {
    await s.cleanup();
  }
  const bad = await setup({ stderrIsTTY: true });
  try {
    await bad.run();
    assert.ok(!bad.err().includes('Leyendo el sitio'));
  } finally {
    await bad.cleanup();
  }
});

test('la lectura del sitio espera hasta 90 s', async () => {
  const { mock } = await import('node:test');
  const seen: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    seen.push(ms);
    return original(ms);
  });
  const s = await setup();
  try {
    await s.run('pan.mx');
    assert.deepEqual(seen, [90_000]);
  } finally {
    spy.mock.restore();
    await s.cleanup();
  }
});

const NOT_SURE = 'No sabemos si tu marca se alcanzó a guardar. Antes de repetir, revisa con: npx contentleader marcas';

// Fallos en los que el servidor pudo haber guardado la marca sin que llegara la respuesta.
const ambiguousReplies: Array<[string, () => Response]> = [
  ['corte de red', () => { throw new TypeError('fetch failed'); }],
  ['plazo vencido', () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); }],
  ['502 del proxy en HTML', () => new Response('<html>Bad gateway</html>', { status: 502 })],
  ['200 ilegible', () => new Response('<html>hola</html>', { status: 200 })],
  ['4xx sin sobre', () => new Response('nada', { status: 404 })],
];

test('--guardar con una falla sin respuesta de la API: no invita a repetir, manda a revisar las marcas', async () => {
  for (const [name, reply] of ambiguousReplies) {
    for (const extra of [[], ['--json']]) {
      const s = await setup({ reply });
      try {
        assert.equal(await s.run('pan.mx', '--guardar', ...extra), 1, name);
        assert.equal(s.err(), `Error: ${NOT_SURE}\n`, name);
        assert.equal(s.out(), '', name);
      } finally {
        await s.cleanup();
      }
    }
  }
});

test('--guardar con un error de la API con su sobre: el mensaje de la API, sin la duda', async () => {
  const s = await setup({ reply: () => jsonResponse(500, { error: { code: 'internal', message: 'Algo falló de nuestro lado.' } }) });
  try {
    assert.equal(await s.run('pan.mx', '--guardar'), 1);
    assert.ok(s.err().startsWith('Error: Algo falló de nuestro lado.\n'));
    assert.ok(!s.err().includes('No sabemos'));
  } finally {
    await s.cleanup();
  }
});

test('sin --guardar, la misma falla de red dice lo de siempre', async () => {
  const s = await setup({ reply: () => { throw new TypeError('fetch failed'); } });
  try {
    assert.equal(await s.run('pan.mx'), 1);
    assert.equal(s.err(), 'Error: No pudimos conectar con la API de contentleader. Revisa tu conexión e intenta de nuevo.\n');
  } finally {
    await s.cleanup();
  }
});
