import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../main.js';
import { runLogin } from './login.js';
import { clearSecrets } from '../errors.js';
import { credentialsPath, readStoredKey, saveCredentials } from '../credentials.js';
import { fakeKey, jsonResponse, memoryDeps } from '../test-support.js';

// El registro de secretos es del proceso: se vacía entre pruebas.
afterEach(() => clearSecrets());

const DEVICE_CODE = 'k3Jx9sQ2mVb7LwT0aZpRfYcN1uHdE5oGiXtWqAeMrSg';
const USER_CODE = 'BCDF-4567';
const URL_OPEN = 'https://contentleader.ai/conectar?code=BCDF-4567&ref=cli';
const KEY = fakeKey('TESTKEY0001');
// El prefijo de muestra del servidor son 12 caracteres y son el inicio de la key.
const PREFIX = fakeKey('TEST');

const codeBody = (over: Record<string, unknown> = {}) => ({
  codigo_usuario: USER_CODE,
  codigo_dispositivo: DEVICE_CODE,
  url: URL_OPEN,
  intervalo: 5,
  expira_en: 600,
  ...over,
});
const pending = (intervalo = 5) => jsonResponse(200, { estado: 'pendiente', intervalo });
const approved = (over: Record<string, unknown> = {}) =>
  jsonResponse(200, {
    estado: 'aprobado',
    api_key: KEY,
    prefijo: PREFIX,
    workspace: { id: 'w-1', nombre: 'Mi marca' },
    ...over,
  });
const serverError = () =>
  jsonResponse(500, { error: { code: 'internal', message: 'No pudimos entregarte tu key en este intento.' } });
const gone = () =>
  jsonResponse(404, {
    error: { code: 'not_found', message: 'Este código ya no es válido: venció o se canceló. Corre `contentleader login` otra vez.' },
  });

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

// Doble de la API: valida lo mismo que el servidor real (Content-Type JSON y
// la forma exacta del código de dispositivo) para que un cliente torcido
// falle aquí y no en producción.
async function setup(opts: {
  code?: Response | (() => Response);
  tokens: Array<Response | (() => Response)>;
  env?: Record<string, string>;
}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-login-'));
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, ...opts.env },
    homedir: () => root,
    hostname: () => 'mi-laptop',
  });
  const calls: Call[] = [];
  const queue = [...opts.tokens];
  m.deps.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method: String(init?.method), headers, body });
    if (headers['Content-Type'] !== 'application/json') {
      return Promise.resolve(jsonResponse(400, { error: { code: 'invalid_input', message: 'Falta Content-Type.' } }));
    }
    if (String(url).endsWith('/conectar/codigo')) {
      const c = opts.code ?? jsonResponse(200, codeBody());
      return Promise.resolve(typeof c === 'function' ? c() : c);
    }
    if (String(url).endsWith('/conectar/token')) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(String(body?.codigo_dispositivo))) {
        return Promise.resolve(jsonResponse(400, { error: { code: 'invalid_input', message: 'Manda "codigo_dispositivo".' } }));
      }
      const next = queue.shift();
      if (!next) throw new Error('el doble se quedó sin respuestas de token');
      return Promise.resolve(typeof next === 'function' ? next() : next);
    }
    return Promise.resolve(jsonResponse(404, { error: { code: 'not_found', message: 'No existe.' } }));
  }) as typeof fetch;
  const sleeps: number[] = [];
  const baseSleep = m.deps.sleep;
  m.deps.sleep = (ms) => {
    sleeps.push(ms);
    return baseSleep(ms);
  };
  const tokenCalls = () => calls.filter((c) => c.url.endsWith('/conectar/token'));
  return { ...m, root, calls, sleeps, tokenCalls, run: () => main(['login'], m.deps, { login: runLogin }), cleanup: () => rm(root, { recursive: true, force: true }) };
}

const noLeaks = (s: { out: () => string; err: () => string }) => {
  const all = s.out() + s.err();
  // El prefijo corto ("cl_live_TEST…") sí se muestra a propósito; lo que no
  // puede salir es la key ni nada con forma de key completa.
  assert.ok(!all.includes(KEY), 'la key salió por pantalla');
  assert.ok(!all.includes('TESTKEY0001'), 'el cuerpo de la key salió por pantalla');
  assert.ok(!/cl_live_[A-Za-z0-9_-]{8,}/.test(all), 'algo con forma de key salió por pantalla');
  assert.ok(!all.includes(DEVICE_CODE), 'el código de dispositivo salió por pantalla');
};

test('código, dos pendientes y aprobado: guarda la key, imprime url y código, sondea cada 5 s', async () => {
  const s = await setup({ tokens: [pending(), pending(), approved()] });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(await readStoredKey(s.deps), KEY);
    assert.deepEqual(s.sleeps, [5000, 5000, 5000]);
    assert.ok(s.out().includes(URL_OPEN));
    assert.ok(s.out().includes(`Código: ${USER_CODE} (debe coincidir con el que ves en la página)`));
    assert.ok(s.out().includes('Esperando tu confirmación…'));
    assert.ok(s.out().includes(`Listo. Conectado a Mi marca. La key (${PREFIX}…) quedó guardada en ${credentialsPath(s.deps)}.`));
    assert.equal(s.tokenCalls().length, 3);
    assert.equal(s.err(), '');
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('ninguna petición lleva Authorization, aunque CONTENTLEADER_API_KEY esté definida', async () => {
  const s = await setup({ tokens: [pending(), approved()], env: { CONTENTLEADER_API_KEY: fakeKey('FROMENV00001') } });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.calls.length, 3);
    for (const c of s.calls) {
      assert.ok(!('Authorization' in c.headers), c.url);
      assert.equal(c.headers['X-CL-Client'], 'cli');
    }
    // Y la que se guardó es la nueva, no la de la variable.
    assert.equal(await readStoredKey({ ...s.deps, env: { XDG_CONFIG_HOME: s.root } }), KEY);
  } finally {
    await s.cleanup();
  }
});

test('el primer cuerpo lleva el equipo y el sondeo solo el código de dispositivo', async () => {
  const s = await setup({ tokens: [approved()] });
  try {
    await s.run();
    assert.equal(s.calls[0].method, 'POST');
    assert.deepEqual(s.calls[0].body, { equipo: 'mi-laptop' });
    assert.deepEqual(s.tokenCalls()[0].body, { codigo_dispositivo: DEVICE_CODE });
  } finally {
    await s.cleanup();
  }
});

test('hostname vacío: el cuerpo es {}', async () => {
  const s = await setup({ tokens: [approved()] });
  try {
    s.deps.hostname = () => '  ';
    await s.run();
    assert.deepEqual(s.calls[0].body, {});
  } finally {
    await s.cleanup();
  }
});

test('pendiente con intervalo 10: el siguiente sleep es de 10 s', async () => {
  const s = await setup({ tokens: [pending(10), approved()] });
  try {
    assert.equal(await s.run(), 0);
    assert.deepEqual(s.sleeps, [5000, 10000]);
  } finally {
    await s.cleanup();
  }
});

test('un intervalo fuera de rango se acota a 1 o 30 s, y uno que no es número cae a 5', async () => {
  const s = await setup({
    tokens: [pending(0), pending(9999), jsonResponse(200, { estado: 'pendiente', intervalo: 'rápido' }), approved()],
  });
  try {
    assert.equal(await s.run(), 0);
    assert.deepEqual(s.sleeps, [5000, 1000, 30000, 5000]);
  } finally {
    await s.cleanup();
  }
});

test('404 en el sondeo: salida 1 con el mensaje de la API y sin credentials.json', async () => {
  const s = await setup({ tokens: [pending(), gone()] });
  try {
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /Este código ya no es válido: venció o se canceló/);
    await assert.rejects(readdir(join(s.root, 'contentleader')));
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('400 u otro 4xx en el sondeo termina de inmediato con el mensaje de la API', async () => {
  for (const status of [400, 403]) {
    const s = await setup({
      tokens: [jsonResponse(status, { error: { code: 'invalid_input', message: 'Algo no cuadra.' } }), approved()],
    });
    try {
      assert.equal(await s.run(), 1, String(status));
      assert.match(s.err(), /Algo no cuadra\./);
      assert.equal(s.tokenCalls().length, 1);
      assert.equal(await readStoredKey(s.deps), null);
      noLeaks(s);
    } finally {
      await s.cleanup();
    }
  }
});

test('un 500 y luego aprobado: salida 0 con una sola key guardada', async () => {
  const s = await setup({ tokens: [serverError(), approved()] });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(await readStoredKey(s.deps), KEY);
    assert.deepEqual(await readdir(join(s.root, 'contentleader')), ['credentials.json']);
  } finally {
    await s.cleanup();
  }
});

test('tres fallos transitorios seguidos se toleran; un sondeo bueno reinicia la cuenta', async () => {
  const net = () => {
    throw new TypeError('fetch failed');
  };
  const s = await setup({
    tokens: [serverError(), net, serverError(), pending(), serverError(), serverError(), serverError(), approved()],
  });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.tokenCalls().length, 8);
  } finally {
    await s.cleanup();
  }
});

test('cuatro fallos seguidos (500 o red): salida 1 y sin credentials.json', async () => {
  const net = () => {
    throw new TypeError('fetch failed');
  };
  const s = await setup({ tokens: [serverError(), net, serverError(), serverError(), approved()] });
  try {
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /No pudimos confirmar la conexión\. Corre `npx contentleader login` otra vez\./);
    assert.equal(s.tokenCalls().length, 4);
    assert.equal(await readStoredKey(s.deps), null);
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('el reloj pasa expira_en + 5 s: salida 1 con "venció" y el último sleep se recorta', async () => {
  const s = await setup({
    code: jsonResponse(200, codeBody({ expira_en: 7 })),
    tokens: [pending(), pending(), pending()],
  });
  try {
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /El código venció antes de que lo confirmaras\. Corre `npx contentleader login` otra vez\./);
    // Tope de 12 s: 5 + 5 y lo que falta (2), nunca un tercer 5.
    assert.deepEqual(s.sleeps, [5000, 5000, 2000]);
    assert.equal(s.tokenCalls().length, 2);
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('openBrowser se llama una vez con la url; si rechaza o lanza, el login termina bien', async () => {
  for (const mode of ['rechaza', 'lanza']) {
    const s = await setup({ tokens: [pending(), approved()] });
    try {
      const urls: string[] = [];
      s.deps.openBrowser = (u) => {
        urls.push(u);
        if (mode === 'lanza') throw new Error('sin navegador');
        return Promise.reject(new Error('sin navegador'));
      };
      assert.equal(await s.run(), 0, mode);
      assert.deepEqual(urls, [URL_OPEN]);
      assert.ok(s.out().includes(URL_OPEN));
    } finally {
      await s.cleanup();
    }
  }
});

test('ya había credenciales: se sobrescriben con la nueva', async () => {
  const s = await setup({ tokens: [approved()] });
  try {
    await saveCredentials(s.deps, {
      api_key: fakeKey('OLDKEY000001'),
      prefijo: null,
      workspace: null,
      guardada: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(await s.run(), 0);
    assert.equal(await readStoredKey(s.deps), KEY);
  } finally {
    await s.cleanup();
  }
});

test('workspace null: el mensaje final no truena', async () => {
  const s = await setup({ tokens: [approved({ workspace: null })] });
  try {
    assert.equal(await s.run(), 0);
    assert.ok(s.out().includes(`Listo. La key (${PREFIX}…) quedó guardada en ${credentialsPath(s.deps)}.`));
  } finally {
    await s.cleanup();
  }
});

test('si guardar falla: salida 1, no se sondea más, y ni la key ni el código se imprimen', async () => {
  const s = await setup({ tokens: [approved(), approved()] });
  try {
    // Un directorio con el nombre del archivo hace fallar el guardado.
    await mkdir(credentialsPath(s.deps), { recursive: true });
    assert.equal(await s.run(), 1);
    assert.equal(s.tokenCalls().length, 1);
    assert.ok(
      s.err().includes(
        `No pudimos guardar tu key en ${credentialsPath(s.deps)}. Revisa los permisos de esa carpeta y corre npx contentleader login otra vez; la key que se creó puedes revocarla en https://contentleader.ai/agents.`,
      ),
    );
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('aprobado sin api_key válida: error sin guardar nada', async () => {
  for (const bad of ['', '   ', null, 5, undefined]) {
    const s = await setup({ tokens: [approved({ api_key: bad })] });
    try {
      assert.equal(await s.run(), 1, String(bad));
      assert.match(s.err(), /La API no devolvió una key\. Corre npx contentleader login otra vez\./);
      assert.equal(await readStoredKey(s.deps), null);
      noLeaks(s);
    } finally {
      await s.cleanup();
    }
  }
});

test('un prefijo que fuera la key completa no se imprime', async () => {
  const s = await setup({ tokens: [approved({ prefijo: KEY })] });
  try {
    assert.equal(await s.run(), 0);
    noLeaks(s);
    assert.ok(s.out().includes('La key quedó guardada en'));
  } finally {
    await s.cleanup();
  }
});

test('429 al pedir el código: sale por el camino de ApiError con su mensaje y signup_url', async () => {
  const s = await setup({
    code: jsonResponse(
      429,
      { error: { code: 'rate_limited', message: 'Pediste demasiados códigos hoy.', signup_url: 'https://contentleader.ai/conectar?ref=cli' } },
      { 'Retry-After': '3600' },
    ),
    tokens: [],
  });
  try {
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /Pediste demasiados códigos hoy\./);
    assert.match(s.err(), /https:\/\/contentleader\.ai\/conectar\?ref=cli/);
    assert.equal(s.tokenCalls().length, 0);
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('respuesta de código ilegible: error sin sondear', async () => {
  const s = await setup({ code: jsonResponse(200, { hola: 1 }), tokens: [] });
  try {
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /La API respondió algo que no pudimos leer\./);
    assert.equal(s.tokenCalls().length, 0);
  } finally {
    await s.cleanup();
  }
});

test('los textos del servidor se limpian de caracteres de control', async () => {
  const s = await setup({
    code: jsonResponse(200, codeBody({ url: 'https://contentleader.ai/conectar?code=BCDF-4567\u001b[2J' })),
    tokens: [approved({ workspace: { id: 'w', nombre: 'Marca\u001b[31m' } })],
  });
  try {
    assert.equal(await s.run(), 0);
    assert.ok(!s.out().includes('\u001b'));
  } finally {
    await s.cleanup();
  }
});

test('un error de red al pedir el código no filtra nada', async () => {
  const s = await setup({ tokens: [] });
  try {
    s.deps.fetch = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /No pudimos conectar con la API de contentleader/);
    noLeaks(s);
  } finally {
    await s.cleanup();
  }
});

test('un prefijo de más de 12 caracteres o que no es el inicio de la key no se imprime', async () => {
  for (const prefijo of [`${PREFIX}X`, fakeKey('ZZZZ')]) {
    const s = await setup({ tokens: [approved({ prefijo })] });
    try {
      assert.equal(await s.run(), 0, prefijo);
      assert.ok(s.out().includes('La key quedó guardada en'), prefijo);
      assert.ok(!s.out().includes(prefijo), prefijo);
    } finally {
      await s.cleanup();
    }
  }
});

test('un 200 sin estado válido cuenta como transitorio y el siguiente sondeo sigue', async () => {
  const s = await setup({ tokens: [jsonResponse(200, {}), approved()] });
  try {
    assert.equal(await s.run(), 0);
    assert.equal(s.tokenCalls().length, 2);
    assert.equal(await readStoredKey(s.deps), KEY);
  } finally {
    await s.cleanup();
  }
});

test('un 404 tras un tropiezo transitorio avisa que la key pudo haberse creado', async () => {
  const net = () => {
    throw new TypeError('fetch failed');
  };
  for (const stumble of [serverError, net]) {
    const s = await setup({ tokens: [stumble, gone()] });
    try {
      assert.equal(await s.run(), 1);
      assert.match(s.err(), /Este código ya no es válido/);
      assert.match(
        s.err(),
        /Si alcanzaste a confirmar en el navegador, es posible que tu key sí se haya creado: revísala o revócala en https:\/\/contentleader\.ai\/agents y corre npx contentleader login otra vez\./,
      );
      noLeaks(s);
    } finally {
      await s.cleanup();
    }
  }
});

test('un 404 sin tropiezos previos no lleva ese aviso, aunque un sondeo bueno haya precedido', async () => {
  const s = await setup({ tokens: [pending(), gone()] });
  try {
    assert.equal(await s.run(), 1);
    assert.ok(!s.err().includes('es posible que tu key sí se haya creado'));
  } finally {
    await s.cleanup();
  }
});

test('cada sondeo lleva un plazo igual a lo que falta, entre 1 y 30 s', async () => {
  const timeouts: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return original(ms);
  });
  const s = await setup({
    code: jsonResponse(200, codeBody({ expira_en: 7 })),
    tokens: [pending(), pending(), pending()],
  });
  try {
    await s.run();
    // Un vuelo del código (30 s por omisión) y dos sondeos: a los 5 s faltan 7
    // s; a los 10 s faltan 2 s.
    assert.deepEqual(timeouts, [30000, 7000, 2000]);
  } finally {
    spy.mock.restore();
    await s.cleanup();
  }
  const long = await setup({ tokens: [approved()] });
  const spy2 = mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return original(ms);
  });
  timeouts.length = 0;
  try {
    await long.run();
    assert.deepEqual(timeouts, [30000, 30000]);
  } finally {
    spy2.mock.restore();
    await long.cleanup();
  }
});

test('un error inesperado con CONTENTLEADER_DEBUG=1 no deja ver la key ni el código de dispositivo', async () => {
  const s = await setup({ tokens: [pending()], env: { CONTENTLEADER_DEBUG: '1' } });
  try {
    const realSleep = s.deps.sleep;
    let n = 0;
    s.deps.sleep = (ms) => {
      if (++n === 2) throw new Error(`falló con ${KEY} y ${DEVICE_CODE}`);
      return realSleep(ms);
    };
    assert.equal(await s.run(), 1);
    assert.match(s.err(), /Error inesperado/);
    assert.ok(s.err().includes('at '), 'con DEBUG se imprime el stack');
    assert.ok(!s.err().includes(KEY));
    assert.ok(!s.err().includes(DEVICE_CODE), 'el código de dispositivo salió en el error');
    assert.match(s.err(), /\[redacted\]/);
  } finally {
    await s.cleanup();
  }
});

test('login sanea con el mismo filtro que el resto: marcas de dirección fuera de la url, el código y el workspace', async () => {
  const s = await setup({
    code: jsonResponse(200, codeBody({ url: `${URL_OPEN}\u202E`, codigo_usuario: 'BC\u200BDF-4567' })),
    tokens: [approved({ workspace: { id: 'w-1', nombre: 'Mi\u202E marca' } })],
  });
  try {
    assert.equal(await s.run(), 0);
    assert.ok(!/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(s.out()));
    assert.ok(s.out().includes('BCDF-4567'));
  } finally {
    await s.cleanup();
  }
});
