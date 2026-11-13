import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, createApiClient, resolveBaseUrl } from './api-client.js';
import { ApiError, NetworkError, UsageError } from './errors.js';
import { fakeKey, jsonResponse } from './test-support.js';

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };

function setup(respond: () => Response | Promise<Response>, key: string | null = null, extra: { timeoutMs?: number } = {}) {
  const calls: Call[] = [];
  const fetchFake = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init as Call['init'] });
    return Promise.resolve().then(respond);
  }) as typeof fetch;
  const client = createApiClient({
    baseUrl: API_BASE,
    fetch: fetchFake,
    getKey: () => Promise.resolve(key),
    version: '9.9.9',
    ...extra,
  });
  return { client, calls };
}

const unauthorized = {
  error: {
    code: 'unauthorized',
    message: 'Necesitas una API key.',
    signup_url: 'https://contentleader.ai/conectar?ref=cli&utm_content=unauthorized',
  },
};

test('GET con key: URL, X-CL-Client, Authorization y User-Agent con la versión', async () => {
  const key = fakeKey('TESTKEY');
  const { client, calls } = setup(() => jsonResponse(200, { marcas: [] }), key);
  assert.deepEqual(await client.request('GET', '/marcas'), { marcas: [] });
  assert.equal(calls[0].url, 'https://api.contentleader.ai/v1/marcas');
  const h = calls[0].init.headers;
  assert.equal(h['X-CL-Client'], 'cli');
  assert.equal(h.Authorization, `Bearer ${key}`);
  assert.equal(h.Accept, 'application/json');
  assert.equal(h['User-Agent'], `contentleader-cli/9.9.9 node/${process.versions.node}`);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(h['Content-Type'], undefined, 'un GET no lleva Content-Type');
  assert.equal(calls[0].init.body, undefined);
});

test('POST con cuerpo: Content-Type JSON y cuerpo serializado', async () => {
  const { client, calls } = setup(() => jsonResponse(200, {}));
  await client.request('POST', '/generar', { body: { tema: 'hola' } });
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, '{"tema":"hola"}');
});

test('POST sin cuerpo también lleva Content-Type y manda {}', async () => {
  const { client, calls } = setup(() => jsonResponse(200, {}));
  await client.request('POST', '/conectar/codigo');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, '{}');
});

test('sendKey: false no manda Authorization aunque haya key', async () => {
  const { client, calls } = setup(() => jsonResponse(200, {}), fakeKey('TESTKEY'));
  await client.request('POST', '/conectar/codigo', { sendKey: false });
  assert.equal(calls[0].init.headers.Authorization, undefined);
});

test('sin key la petición sale igual y sin Authorization', async () => {
  const { client, calls } = setup(() => jsonResponse(200, {}), null);
  await client.request('POST', '/suena-a-robot', { body: { texto: 'x' } });
  assert.equal(calls.length, 1);
  assert.equal('Authorization' in calls[0].init.headers, false);
});

test('una key vacía o de solo espacios nunca produce un Authorization vacío', async () => {
  for (const key of ['', '   ', '\n']) {
    const { client, calls } = setup(() => jsonResponse(200, {}), key);
    await client.request('GET', '/marcas');
    assert.equal('Authorization' in calls[0].init.headers, false, JSON.stringify(key));
    assert.equal(await client.hasKey(), false);
  }
});

test('hasKey refleja si hay una key', async () => {
  assert.equal(await setup(() => jsonResponse(200, {}), fakeKey('TESTKEY')).client.hasKey(), true);
  assert.equal(await setup(() => jsonResponse(200, {}), null).client.hasKey(), false);
});

test('la key se recorta antes de enviarse', async () => {
  const key = fakeKey('TESTKEY');
  const { client, calls } = setup(() => jsonResponse(200, {}), `  ${key}\n`);
  await client.request('GET', '/marcas');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${key}`);
});

test('no sigue redirecciones: la key nunca viajaría a otro host', async () => {
  const { client, calls } = setup(() => jsonResponse(200, {}), fakeKey('TESTKEY'));
  await client.request('GET', '/marcas');
  assert.equal(calls[0].init.redirect, 'error');
});

test('401 con envoltura: ApiError con code, status y signupUrl', async () => {
  const { client } = setup(() => jsonResponse(401, unauthorized));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.code, 'unauthorized');
    assert.equal(e.status, 401);
    assert.equal(e.message, 'Necesitas una API key.');
    assert.equal(e.signupUrl, unauthorized.error.signup_url);
    assert.equal(e.keySent, false);
    return true;
  });
});

test('ApiError recuerda si la petición llevaba key', async () => {
  const { client } = setup(() => jsonResponse(401, unauthorized), fakeKey('TESTKEY'));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => e instanceof ApiError && e.keySent === true);
  const sin = setup(() => jsonResponse(401, unauthorized), fakeKey('TESTKEY')).client;
  await assert.rejects(sin.request('GET', '/x', { sendKey: false }), (e: unknown) => e instanceof ApiError && e.keySent === false);
});

test('429 con Retry-After entero', async () => {
  const body = { error: { code: 'rate_limited', message: 'Llegaste al límite.', signup_url: 'https://contentleader.ai/conectar?ref=cli' } };
  const { client } = setup(() => jsonResponse(429, body, { 'Retry-After': '3600' }));
  await assert.rejects(client.request('POST', '/generar'), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.retryAfterSeconds, 3600);
    assert.equal(e.status, 429);
    return true;
  });
});

test('Retry-After que no es entero positivo se ignora', async () => {
  for (const v of ['0', '-5', 'abc', '1.5', 'Wed, 21 Oct 2026 07:28:00 GMT', '']) {
    const body = { error: { code: 'rate_limited', message: 'm' } };
    const { client } = setup(() => jsonResponse(429, body, { 'Retry-After': v }));
    await assert.rejects(client.request('POST', '/generar'), (e: unknown) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.retryAfterSeconds, undefined, v);
      return true;
    });
  }
});

test('502 con HTML: ApiError internal con mensaje fijo, sin el cuerpo', async () => {
  const { client } = setup(() => new Response('<html>Bad gateway secreto</html>', { status: 502 }));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.code, 'internal');
    assert.equal(e.status, 502);
    assert.equal(e.message, 'La API respondió HTTP 502.');
    return true;
  });
});

test('JSON con error mal formado cuenta como respuesta sin envoltura', async () => {
  const { client } = setup(() => jsonResponse(500, { error: 'texto suelto' }));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.message, 'La API respondió HTTP 500.');
    return true;
  });
});

test('respuesta OK que no es JSON: error interno fijo, sin imprimir el cuerpo', async () => {
  const { client } = setup(() => new Response('<html>portal cautivo</html>', { status: 200 }));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.code, 'internal');
    assert.equal(e.message, 'La API respondió algo que no pudimos leer.');
    assert.ok(!e.message.includes('portal'));
    return true;
  });
});

test('fetch que lanza: NetworkError sin la URL, la key ni el cause', async () => {
  const key = fakeKey('SECRETSECRET1');
  const boom = new Error(`connect ECONNREFUSED https://x?key=${key}`);
  const { client } = setup(() => Promise.reject(boom), key);
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof NetworkError);
    assert.ok(!e.message.includes('cl_live_'));
    assert.ok(!e.message.includes('ECONNREFUSED'));
    assert.ok(!e.message.includes('api.contentleader.ai'));
    assert.equal(e.cause, undefined);
    assert.equal(e.message, 'No pudimos conectar con la API de contentleader. Revisa tu conexión e intenta de nuevo.');
    return true;
  });
});

test('TimeoutError: NetworkError con los segundos del plazo', async () => {
  const { client } = setup(() => Promise.reject(new DOMException('timed out', 'TimeoutError')));
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof NetworkError);
    assert.equal(e.message, 'La API tardó más de 30 s en responder.');
    return true;
  });
});

test('TimeoutError al leer el cuerpo: también dice que la API tardó', async () => {
  const { client } = setup(() => {
    const res = jsonResponse(200, {});
    Object.defineProperty(res, 'text', { value: () => Promise.reject(new DOMException('timed out', 'TimeoutError')) });
    return res;
  });
  await assert.rejects(client.request('GET', '/marcas'), (e: unknown) => {
    assert.ok(e instanceof NetworkError);
    assert.equal(e.message, 'La API tardó más de 30 s en responder.');
    return true;
  });
});

test('timeoutMs por petición manda sobre el predeterminado y se pasa como señal', async () => {
  const { client, calls } = setup(() => Promise.reject(new DOMException('timed out', 'TimeoutError')));
  await assert.rejects(client.request('POST', '/generar', { timeoutMs: 90_000 }), (e: unknown) => {
    assert.ok(e instanceof NetworkError);
    assert.match(e.message, /más de 90 s/);
    return true;
  });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('no reintenta: un fallo es una sola llamada', async () => {
  const { client, calls } = setup(() => jsonResponse(500, { error: { code: 'internal', message: 'm' } }));
  await assert.rejects(client.request('POST', '/generar'));
  assert.equal(calls.length, 1);
});

test('resolveBaseUrl: sin variable, vacía o en blanco usa la API real', () => {
  assert.equal(resolveBaseUrl({}), API_BASE);
  assert.equal(resolveBaseUrl({ CONTENTLEADER_API_URL: '' }), API_BASE);
  assert.equal(resolveBaseUrl({ CONTENTLEADER_API_URL: '  ' }), API_BASE);
});

test('resolveBaseUrl: acepta solo localhost, 127.0.0.1 y [::1], sin diagonal final', () => {
  const r = (u: string) => resolveBaseUrl({ CONTENTLEADER_API_URL: u });
  assert.equal(r('http://localhost:8787/v1/'), 'http://localhost:8787/v1');
  assert.equal(r('http://127.0.0.1:8787/v1'), 'http://127.0.0.1:8787/v1');
  assert.equal(r('http://[::1]:8787/v1'), 'http://[::1]:8787/v1');
  assert.equal(r('https://localhost/v1'), 'https://localhost/v1');
  // El esquema y el host no distinguen mayúsculas.
  assert.equal(r('HTTP://LOCALHOST:1/v1'), 'http://localhost:1/v1');
});

test('resolveBaseUrl: rechaza hosts ajenos, parecidos y credenciales en la URL', () => {
  const bad = [
    'https://evil.example/v1',
    'http://api.contentleader.ai.evil.com',
    'https://api.contentleader.ai/v1',
    'http://localhost@evil.example/v1',
    'http://localhost.evil.example/v1',
    'http://127.0.0.1.evil.example/v1',
    'http://localhost./v1',
    'http://user:pass@localhost:8787/v1',
    'http://user@localhost:8787/v1',
    'ftp://localhost/v1',
    'no es una url',
  ];
  for (const u of bad) {
    assert.throws(() => resolveBaseUrl({ CONTENTLEADER_API_URL: u }), (e: unknown) => {
      assert.ok(e instanceof UsageError, u);
      assert.equal(e.message, 'CONTENTLEADER_API_URL solo acepta localhost (es para desarrollo).');
      return true;
    }, u);
  }
});
