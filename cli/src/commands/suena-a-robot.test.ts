import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import { CliError } from '../errors.js';
import { fakeKey, jsonResponse, memoryDeps } from '../test-support.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };

const TIC = {
  id: 'apertura_generica',
  label: 'Apertura de manual',
  excerpt: 'En el mundo actual',
  span: { start: 0, end: 18 },
  explicacion: 'Abrir con una generalidad suena a plantilla.',
};
const TIC2 = {
  id: 'cierre_generico',
  label: 'Cierre de manual',
  excerpt: 'en conclusión',
  span: { start: 40, end: 53 },
  explicacion: 'Cerrar resumiendo suena a redacción escolar.',
};
const CTA = 'Haz que suene a tu marca: https://contentleader.ai/conectar?ref=cli&utm_source=cli&utm_medium=agent';
const response = (over: Record<string, unknown> = {}) => ({
  suena_a_robot: true,
  tics: [TIC, TIC2],
  reescrito: null,
  aviso: null,
  detector: 'contentleader voice-check v9',
  cta: CTA,
  ...over,
});

// HOME y XDG_CONFIG_HOME temporales: ninguna prueba toca la key real de quien
// la corre.
async function setup(opts: { reply?: () => Response; env?: Record<string, string>; stdin?: string | (() => Promise<string>); tty?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-suena-'));
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, ...opts.env },
    homedir: () => root,
    stdinIsTTY: opts.tty ?? false,
  });
  const calls: Call[] = [];
  const timeouts: number[] = [];
  let stdinReads = 0;
  m.deps.readStdin = () => {
    stdinReads += 1;
    return typeof opts.stdin === 'function' ? opts.stdin() : Promise.resolve(opts.stdin ?? '');
  };
  m.deps.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: String(init?.method),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    return Promise.resolve(opts.reply ? opts.reply() : jsonResponse(200, response()));
  }) as typeof fetch;
  return {
    ...m,
    calls,
    timeouts,
    stdinReads: () => stdinReads,
    run: (...argv: string[]) => main(['suena-a-robot', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test('un posicional: POST /suena-a-robot con { text, reescribir: false }, sin canal y con X-CL-Client', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('En el mundo actual'), 0);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].method, 'POST');
    assert.ok(s.calls[0].url.endsWith('/v1/suena-a-robot'));
    assert.deepEqual(s.calls[0].body, { text: 'En el mundo actual', reescribir: false });
    assert.ok(!('canal' in s.calls[0].body));
    assert.equal(s.calls[0].headers['X-CL-Client'], 'cli');
    assert.equal(s.calls[0].headers['Content-Type'], 'application/json');
  } finally {
    await s.cleanup();
  }
});

test('varios posicionales sin comillas se unen con un espacio', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('En', 'el', 'mundo'), 0);
    assert.equal(s.calls[0].body.text, 'En el mundo');
  } finally {
    await s.cleanup();
  }
});

test('--canal tal cual se escribió y --reescribir', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('hola', '--canal', 'LinkedIn', '--reescribir'), 0);
    assert.deepEqual(s.calls[0].body, { text: 'hola', canal: 'LinkedIn', reescribir: true });
  } finally {
    await s.cleanup();
  }
});

test('sin posicional y stdin sin terminal: lee stdin y quita el salto de línea final', async () => {
  const s = await setup({ stdin: 'hola\n' });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.stdinReads(), 1);
    assert.equal(s.calls[0].body.text, 'hola');
  } finally {
    await s.cleanup();
  }
});

test('stdin con varias líneas conserva las de en medio', async () => {
  const s = await setup({ stdin: 'uno\r\ndos\r\n' });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.calls[0].body.text, 'uno\r\ndos');
  } finally {
    await s.cleanup();
  }
});

test('sin posicional y con terminal: error de uso con ejemplo de pipe, sin petición ni lectura', async () => {
  const s = await setup({ tty: true, stdin: 'no se debe leer' });
  try {
    assert.equal(await s.run(), 2);
    assert.match(s.err(), /echo "[^"]+" \| npx contentleader suena-a-robot/);
    assert.equal(s.calls.length, 0);
    assert.equal(s.stdinReads(), 0);
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('con posicional NUNCA se lee stdin (un arnés de agente no lo cierra): cero lecturas', async () => {
  const s = await setup({ stdin: () => new Promise<string>(() => {}) }); // se colgaría
  try {
    assert.equal(await s.run('texto directo'), 0);
    assert.equal(s.stdinReads(), 0);
    assert.equal(s.calls[0].body.text, 'texto directo');
  } finally {
    await s.cleanup();
  }
});

test('"-" como único posicional lee stdin', async () => {
  const s = await setup({ stdin: 'desde la tubería\n' });
  try {
    assert.equal(await s.run('-'), 0);
    assert.equal(s.stdinReads(), 1);
    assert.equal(s.calls[0].body.text, 'desde la tubería');
  } finally {
    await s.cleanup();
  }
});

test('"-" junto a otro posicional es texto, no stdin', async () => {
  const s = await setup({ stdin: 'no' });
  try {
    assert.equal(await s.run('a', '-', 'b'), 0);
    assert.equal(s.stdinReads(), 0);
    assert.equal(s.calls[0].body.text, 'a - b');
  } finally {
    await s.cleanup();
  }
});

test('después de -- un texto que empieza con guion se manda tal cual', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('--', '-no es bandera'), 0);
    assert.equal(s.calls[0].body.text, '-no es bandera');
    assert.equal(s.stdinReads(), 0);
  } finally {
    await s.cleanup();
  }
});

test('el texto se manda completo, sin recortar los espacios de los extremos', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('  con espacios  '), 0);
    assert.equal(s.calls[0].body.text, '  con espacios  ');
  } finally {
    await s.cleanup();
  }
});

test('texto de solo espacios: salida 2 y sin petición', async () => {
  for (const argv of [['   '], ['']]) {
    const s = await setup();
    try {
      assert.equal(await s.run(...argv), 2);
      assert.equal(s.calls.length, 0);
    } finally {
      await s.cleanup();
    }
  }
  const s = await setup({ stdin: '  \n' });
  try {
    assert.equal(await s.run('-'), 2);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('readStdin que lanza por tamaño: salida 1 con ese mensaje y sin petición', async () => {
  const msg = 'El texto es demasiado largo para leerlo de la entrada estándar.';
  const s = await setup({ stdin: () => Promise.reject(new CliError(msg)) });
  try {
    assert.equal(await s.run(), 1);
    assert.ok(s.err().includes(msg));
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('veredicto verdadero con 2 tics: línea de resumen, cada tic con su explicación y el cta al final', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('texto'), 0);
    const out = s.out();
    assert.ok(out.startsWith('Suena a robot: sí (2 tics).\n'));
    for (const t of [TIC, TIC2]) {
      assert.ok(out.includes(`  - ${t.label}: «${t.excerpt}»`));
      assert.ok(out.includes(t.explicacion));
    }
    assert.ok(out.trimEnd().endsWith(CTA));
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('un solo tic se dice en singular', async () => {
  const s = await setup({ reply: () => jsonResponse(200, response({ suena_a_robot: true, tics: [TIC] })) });
  try {
    await s.run('texto');
    assert.ok(s.out().includes('Suena a robot: sí (1 tic).'));
  } finally {
    await s.cleanup();
  }
});

test('sin tics y veredicto falso: "No suena a robot." y nada de detalles', async () => {
  const s = await setup({ reply: () => jsonResponse(200, response({ suena_a_robot: false, tics: [], cta: null })) });
  try {
    assert.equal(await s.run('texto'), 0);
    assert.ok(s.out().startsWith('No suena a robot.\n'));
    assert.ok(!s.out().includes('Detalles'));
  } finally {
    await s.cleanup();
  }
});

test('veredicto falso con tics: no se recalcula, se muestran como detalles para pulir', async () => {
  const s = await setup({ reply: () => jsonResponse(200, response({ suena_a_robot: false, tics: [TIC] })) });
  try {
    assert.equal(await s.run('texto'), 0);
    const out = s.out();
    assert.ok(out.startsWith('No suena a robot.\n'));
    assert.ok(!out.includes('Suena a robot: sí'));
    assert.ok(out.includes('Detalles que podrías pulir:'));
    assert.ok(out.includes(`  - ${TIC.label}: «${TIC.excerpt}»`));
    assert.ok(out.includes(TIC.explicacion));
  } finally {
    await s.cleanup();
  }
});

test('reescrito y aviso se imprimen con su rótulo', async () => {
  const s = await setup({
    reply: () => jsonResponse(200, response({ reescrito: 'Versión nueva.\nEn dos líneas.', aviso: 'Algo que saber.' })),
  });
  try {
    await s.run('texto', '--reescribir');
    assert.ok(s.out().includes('\nReescrito:\nVersión nueva.\nEn dos líneas.'));
    assert.ok(s.out().includes('\nAviso: Algo que saber.'));
  } finally {
    await s.cleanup();
  }
});

test('el texto del servidor no puede pintar secuencias de escape en la terminal', async () => {
  const s = await setup({
    reply: () =>
      jsonResponse(200, response({ tics: [{ ...TIC, excerpt: 'a\u001b[2Jb\nc' }], reescrito: 'x\u001b[31my', aviso: 'p\u0007q', cta: null })),
  });
  try {
    await s.run('texto');
    assert.ok(!s.out().includes('\u001b'));
    assert.ok(!s.out().includes('\u0007'));
    assert.ok(s.out().includes('«a[2Jb c»'));
  } finally {
    await s.cleanup();
  }
});

test('--json: stdout es exactamente la respuesta formateada y stderr queda vacío', async () => {
  const body = response({ reescrito: 'x' });
  const s = await setup({ reply: () => jsonResponse(200, body) });
  try {
    assert.equal(await s.run('texto', '--json'), 0);
    assert.equal(s.out(), JSON.stringify(body, null, 2) + '\n');
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('429 anónimo: salida 1, stderr con mensaje y signup_url, stdout vacío', async () => {
  const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=rate_limited';
  const s = await setup({
    reply: () =>
      jsonResponse(429, { error: { code: 'rate_limited', message: 'Ya usaste las 20 revisiones gratis de hoy.', signup_url: signup } }, { 'Retry-After': '3600' }),
  });
  try {
    assert.equal(await s.run('texto'), 1);
    assert.ok(s.err().includes('Ya usaste las 20 revisiones gratis de hoy.'));
    assert.ok(s.err().includes(signup));
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('--json y error de la API: stderr trae solo el JSON { error } y stdout queda vacío', async () => {
  const error = { code: 'rate_limited', message: 'Ya usaste las 20 revisiones gratis de hoy.', signup_url: 'https://contentleader.ai/conectar?ref=cli' };
  const s = await setup({ reply: () => jsonResponse(429, { error }, { 'Retry-After': '60' }) });
  try {
    assert.equal(await s.run('texto', '--json'), 1);
    assert.deepEqual(JSON.parse(s.err()), { error });
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('--json: un error sin signup_url no inventa la llave, y uno de uso sale como texto', async () => {
  const s = await setup({ reply: () => jsonResponse(400, { error: { code: 'invalid_input', message: 'Texto muy largo.' } }) });
  try {
    assert.equal(await s.run('texto', '--json'), 1);
    assert.deepEqual(JSON.parse(s.err()), { error: { code: 'invalid_input', message: 'Texto muy largo.' } });
  } finally {
    await s.cleanup();
  }
  const u = await setup({ tty: true });
  try {
    assert.equal(await u.run('--json'), 2);
    assert.match(u.err(), /^Error: /);
    assert.equal(u.out(), '');
  } finally {
    await u.cleanup();
  }
});

test('--json y 401: sigue siendo solo el JSON, sin el consejo de login', async () => {
  const s = await setup({
    reply: () => jsonResponse(401, { error: { code: 'unauthorized', message: 'Key inválida.', signup_url: 'https://contentleader.ai/conectar' } }),
  });
  try {
    assert.equal(await s.run('texto', '--json'), 1);
    assert.equal(JSON.parse(s.err()).error.code, 'unauthorized');
    assert.ok(!s.err().includes('npx contentleader login'));
  } finally {
    await s.cleanup();
  }
});

test('CONTENTLEADER_API_KEY: la petición lleva Authorization Bearer; sin ella, no', async () => {
  const key = fakeKey('FROMENV00001');
  const withKey = await setup({ env: { CONTENTLEADER_API_KEY: key } });
  try {
    await withKey.run('texto');
    assert.equal(withKey.calls[0].headers.Authorization, `Bearer ${key}`);
    assert.ok(!withKey.out().includes(key) && !withKey.err().includes(key));
  } finally {
    await withKey.cleanup();
  }
  const anon = await setup();
  try {
    await anon.run('texto');
    assert.ok(!('Authorization' in anon.calls[0].headers));
  } finally {
    await anon.cleanup();
  }
});

test('--reescribir espera hasta 90 s; sin ella, los 30 s de siempre', async () => {
  const seen: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const { mock } = await import('node:test');
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    seen.push(ms);
    return original(ms);
  });
  const s = await setup();
  try {
    await s.run('texto', '--reescribir');
    await s.run('texto');
    assert.deepEqual(seen, [90_000, 30_000]);
  } finally {
    spy.mock.restore();
    await s.cleanup();
  }
});

test('--help del comando no lee stdin ni llama a la API', async () => {
  const s = await setup();
  try {
    assert.equal(await s.run('--help'), 0);
    assert.equal(s.stdinReads(), 0);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('--json como valor de --canal no activa el modo JSON', async () => {
  const s = await setup({ reply: () => jsonResponse(400, { error: { code: 'invalid_input', message: 'Canal no válido.' } }) });
  try {
    assert.equal(await s.run('texto', '--canal', '--json'), 1);
    assert.match(s.err(), /^Error: Canal no válido\./);
  } finally {
    await s.cleanup();
  }
});
