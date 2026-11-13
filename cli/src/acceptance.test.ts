// Aceptación de punta a punta: el binario COMPILADO (`dist/bin.js`) corre como
// proceso hijo contra un servidor local que imita a la API real.
//
// Lo que vale aquí es la fidelidad del servidor de mentira. Si fuera más
// permisivo que el real, estas pruebas pasarían y producción fallaría. Por eso
// hace cumplir lo mismo que el real: Content-Type JSON en todo POST (antes de
// mirar la key), una key presente pero mala es 401 también donde la key es
// opcional, el esquema de `carrusel` rechaza llaves de más, el token de
// dispositivo se entrega UNA vez, `GET /trabajos` contesta siempre 200 y
// `GET /marcas` envuelve la lista en `{ marcas }`.
//
// Diferencias deliberadas con el real (para que la prueba no tarde minutos):
// el sondeo de login usa `intervalo: 1` y no se simula el `slow_down` de 4.5 s.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeKey, makePng } from './test-support.js';

const BIN = fileURLToPath(new URL('./bin.js', import.meta.url));
const HAS_BIN = existsSync(BIN);

const JOB_ID = '5e4d3c2b-aaaa-4bbb-8ccc-ddddeeeeffff';
const USER_CODE = 'BCDF-4567';
// 43 caracteres base64url, como el real (32 bytes sin relleno).
const DEVICE_CODE = 'k3Jx9sQ2mVb7LwT0aZpRfYcN1uHdE5oGiXtWqAeMrSg';
const LOGIN_KEY = fakeKey('ACCEPTANCE01');
const OTHER_KEY = fakeKey('OTHER000001');
const SIGNUP = 'https://contentleader.ai/conectar?ref=cli&utm_content=rate_limited';

type Seen = { method: string; path: string; headers: Record<string, string | undefined>; body: unknown };

type FakeOptions = {
  validKeys?: string[];
  // Las rutas de imagen que el trabajo listo entrega. Por omisión, este mismo servidor.
  imageBase?: (self: string) => string;
  suenaRateLimited?: boolean;
};

type Fake = {
  url: string; // incluye /v1
  origin: string;
  seen: Seen[];
  images: { path: string; authorization: string | undefined }[];
  close(): Promise<void>;
};

// Topes de cuerpo del servidor real, en bytes.
const BODY_CAPS: Record<string, number> = {
  '/v1/suena-a-robot': 128 * 1024,
  '/v1/carrusel': 16 * 1024,
  '/v1/conectar/codigo': 4 * 1024,
  '/v1/conectar/token': 4 * 1024,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function apiError(res: ServerResponse, status: number, code: string, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): void {
  send(res, status, { error: { code, message, ...extra } }, headers);
}

async function readBody(req: IncomingMessage, cap: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > cap) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function startFake(opts: FakeOptions = {}): Promise<Fake> {
  const validKeys = new Set(opts.validKeys ?? []);
  const seen: Seen[] = [];
  const images: Fake['images'] = [];
  // Estado del dispositivo: el código emitido y cuántos sondeos van.
  let issued = false;
  let polls = 0;
  let delivered = false;
  let jobGets = 0;
  let origin = '';

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const headers = {
      authorization: req.headers.authorization,
      'content-type': req.headers['content-type'],
      'x-cl-client': req.headers['x-cl-client'] as string | undefined,
    };

    if (path.startsWith('/img/')) {
      // Las imágenes salen de otro host en producción y se piden sin key.
      images.push({ path, authorization: req.headers.authorization });
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(path.includes('/tiktok/') ? makePng(1080, 1920) : makePng(1080, 1440));
      return;
    }

    let body: unknown;
    if (method === 'POST') {
      // El tipo de medio se compara sin parámetros ni mayúsculas, y ANTES de
      // la key y del cuerpo, igual que el servidor real.
      const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (mediaType !== 'application/json') {
        seen.push({ method, path, headers, body: undefined });
        apiError(res, 400, 'invalid_input', 'Manda el cuerpo como JSON con el header Content-Type: application/json.');
        return;
      }
      const raw = await readBody(req, BODY_CAPS[path] ?? 16 * 1024);
      if (raw === null) {
        seen.push({ method, path, headers, body: undefined });
        apiError(res, 400, 'invalid_input', 'La solicitud es demasiado grande.');
        return;
      }
      try {
        body = raw === '' ? undefined : JSON.parse(raw);
      } catch {
        body = Symbol.for('ilegible');
      }
    }
    seen.push({ method, path, headers, body: typeof body === 'symbol' ? '<ilegible>' : body });

    // Key: ausente = anónimo; presente pero mala = 401 siempre (incluso en
    // las rutas donde es opcional). Devuelve false si ya contestó.
    const auth = (required: boolean): boolean => {
      const header = req.headers.authorization;
      if (header === undefined) {
        if (!required) return true;
        apiError(res, 401, 'unauthorized', 'Falta la API key. Conecta tu cuenta en Content Leader para obtener una.', { signup_url: 'https://contentleader.ai/conectar?ref=cli&utm_content=unauthorized' });
        return false;
      }
      const m = /^Bearer (\S+)$/.exec(header);
      if (!m || !validKeys.has(m[1])) {
        apiError(res, 401, 'unauthorized', 'La API key no es válida o fue revocada.', { signup_url: 'https://contentleader.ai/conectar?ref=cli&utm_content=unauthorized' });
        return false;
      }
      return true;
    };

    if (method === 'POST' && path === '/v1/conectar/codigo') {
      const b = body as { equipo?: unknown } | undefined;
      if (typeof body === 'symbol' || (b !== undefined && (typeof b !== 'object' || b === null || (b.equipo !== undefined && b.equipo !== null && typeof b.equipo !== 'string')))) {
        apiError(res, 400, 'invalid_input', 'El cuerpo es opcional, pero si lo mandas debe ser JSON con "equipo" como texto.', {}, { 'Cache-Control': 'no-store' });
        return;
      }
      issued = true;
      polls = 0;
      delivered = false;
      send(
        res,
        200,
        {
          codigo_usuario: USER_CODE,
          codigo_dispositivo: DEVICE_CODE,
          url: `https://contentleader.ai/conectar?code=${USER_CODE}&ref=cli`,
          intervalo: 1,
          expira_en: 600,
        },
        { 'Cache-Control': 'no-store' },
      );
      return;
    }

    if (method === 'POST' && path === '/v1/conectar/token') {
      const noStore = { 'Cache-Control': 'no-store' };
      const device = (body as { codigo_dispositivo?: unknown } | undefined)?.codigo_dispositivo;
      if (typeof device !== 'string' || !BASE64URL_43.test(device)) {
        apiError(res, 400, 'invalid_input', 'Manda "codigo_dispositivo" tal cual te lo dio /v1/conectar/codigo.', {}, noStore);
        return;
      }
      // Inexistente, vencido o ya entregado: el mismo 404 (token de un solo uso).
      if (!issued || device !== DEVICE_CODE || delivered) {
        apiError(res, 404, 'not_found', 'Este código ya no es válido: venció o se canceló. Corre `contentleader login` otra vez.', {}, noStore);
        return;
      }
      polls += 1;
      if (polls < 2) {
        send(res, 200, { estado: 'pendiente', intervalo: 1 }, noStore);
        return;
      }
      delivered = true;
      issued = false;
      send(res, 200, { estado: 'aprobado', api_key: LOGIN_KEY, prefijo: LOGIN_KEY.slice(0, 12), workspace: { id: 'c0d1e2f3-1111-4222-8333-444455556666', nombre: 'Panadería La Espiga' } }, noStore);
      return;
    }

    if (method === 'POST' && path === '/v1/suena-a-robot') {
      if (!auth(false)) return;
      if (opts.suenaRateLimited) {
        apiError(res, 429, 'rate_limited', 'Ya usaste las 20 revisiones gratis de hoy. Crea tu cuenta gratis para seguir revisando.', { signup_url: SIGNUP }, { 'Retry-After': '3600' });
        return;
      }
      const text = (body as { text?: unknown } | undefined)?.text;
      if (typeof text !== 'string' || text.trim() === '') {
        apiError(res, 400, 'invalid_input', 'Manda el texto a revisar en el campo "text".');
        return;
      }
      // Un tic y veredicto false: el cliente debe mostrar los tics igual.
      send(res, 200, {
        suena_a_robot: false,
        tics: [{ id: 'apertura_generica', label: 'Apertura de manual', excerpt: text.slice(0, 5), span: { start: 0, end: Math.min(5, text.length) }, explicacion: 'Empieza por lo que pasó.' }],
        reescrito: null,
        aviso: null,
        detector: 'contentleader voice-check v9',
        cta: 'Haz que suene a tu marca: https://contentleader.ai/conectar?ref=cli&utm_source=cli&utm_medium=agent',
      });
      return;
    }

    if (method === 'GET' && path === '/v1/marcas') {
      if (!auth(true)) return;
      send(res, 200, {
        marcas: [{ id: 'c0d1e2f3-1111-4222-8333-444455556666', nombre: 'Panadería La Espiga', trato: 'tú', por_defecto: true, creada: '2026-09-14T17:22:08.512344+00:00' }],
      });
      return;
    }

    if (method === 'POST' && path === '/v1/carrusel') {
      if (!auth(true)) return;
      const b = body as Record<string, unknown> | undefined;
      if (typeof body === 'symbol' || b === undefined || b === null || typeof b !== 'object' || Array.isArray(b)) {
        apiError(res, 400, 'invalid_input', 'Manda un objeto JSON con "tema".');
        return;
      }
      // El esquema real es estricto: una llave desconocida es 400 y no se cobra.
      const unknown = Object.keys(b).filter((k) => !['tema', 'plataformas', 'brand_id', 'esperar'].includes(k));
      if (unknown.length > 0) {
        apiError(res, 400, 'invalid_input', 'Manda un objeto JSON con "tema".');
        return;
      }
      const tema = typeof b.tema === 'string' ? b.tema.trim() : '';
      if (tema.length < 5 || tema.length > 500) {
        apiError(res, 400, 'invalid_input', 'El tema necesita al menos 5 caracteres.');
        return;
      }
      if (b.plataformas !== undefined && b.plataformas !== null) {
        const p = b.plataformas;
        const ok = Array.isArray(p) && p.length >= 1 && p.length <= 2 && new Set(p).size === p.length && p.every((x) => x === 'tiktok' || x === 'instagram');
        if (!ok) {
          apiError(res, 400, 'invalid_input', 'Plataformas válidas: tiktok, instagram.');
          return;
        }
      }
      if (b.brand_id !== undefined && b.brand_id !== null && (typeof b.brand_id !== 'string' || (b.brand_id.trim() !== '' && !UUID.test(b.brand_id.trim())))) {
        apiError(res, 400, 'invalid_input', 'El campo "brand_id" debe ser el id de una de tus marcas.');
        return;
      }
      if (b.esperar !== undefined && b.esperar !== null && (typeof b.esperar !== 'number' || !Number.isInteger(b.esperar) || b.esperar < 0 || b.esperar > 60)) {
        apiError(res, 400, 'invalid_input', 'El campo "esperar" debe ser un número entero de segundos, de 0 a 60.');
        return;
      }
      // Con esperar 0 el servidor real siempre contesta 202.
      send(res, 202, { trabajo_id: JOB_ID, tipo: 'carrusel', estado: 'en_cola', consulta: `/v1/trabajos/${JOB_ID}`, creado: new Date().toISOString() });
      return;
    }

    const jobMatch = /^\/v1\/trabajos\/([^/]+)$/.exec(path);
    if (method === 'GET' && jobMatch) {
      if (!auth(true)) return;
      if (!UUID.test(jobMatch[1]) || jobMatch[1] !== JOB_ID) {
        apiError(res, 404, 'not_found', 'No encontramos ese trabajo.');
        return;
      }
      jobGets += 1;
      const base = { trabajo_id: JOB_ID, tipo: 'carrusel', consulta: `/v1/trabajos/${JOB_ID}`, creado: '2026-11-13T18:10:02.100000+00:00' };
      // Siempre 200, en cualquier estado: el 202 es solo del POST.
      if (jobGets < 2) {
        send(res, 200, { ...base, estado: 'procesando' });
        return;
      }
      const imageBase = (opts.imageBase ?? ((self) => self))(origin);
      const lamina = (n: number) => ({
        n,
        rol: n === 1 ? 'gancho' : 'dato',
        texto: `Lámina ${n}`,
        imagenes: { tiktok: `${imageBase}/img/tiktok/${n}.png?token=t${n}`, instagram: `${imageBase}/img/instagram/${n}.png?token=i${n}` },
      });
      send(res, 200, {
        ...base,
        estado: 'listo',
        laminas: [lamina(1), lamina(2), lamina(3)],
        caption: 'Tres hábitos para llegar tranquilo al cierre.',
        hashtags: ['#cierrefiscal', '#contabilidad'],
        zip: { tiktok: `${imageBase}/z/carrusel-tiktok.zip?token=z1`, instagram: `${imageBase}/z/carrusel-instagram.zip?token=z2` },
        avisos: [],
        fuentes: [],
      });
      return;
    }

    apiError(res, 404, 'not_found', 'Ese recurso no existe.');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  return {
    url: `${origin}/v1`,
    origin,
    seen,
    images,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

type Run = { code: number | null; stdout: string; stderr: string };

// Proceso hijo asíncrono (nunca spawnSync: el servidor de mentira vive en este
// mismo proceso y un hijo síncrono bloquearía su ciclo de eventos). El entorno
// se arma desde cero para que una CONTENTLEADER_API_KEY o un CI del equipo que
// corre la prueba no se cuelen.
function run(args: string[], home: string, env: Record<string, string>): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      env: {
        PATH: process.env.PATH ?? '',
        HOME: home,
        XDG_CONFIG_HOME: home,
        CONTENTLEADER_NO_BROWSER: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function pngSize(buf: Buffer): [number, number] {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

const opts = { skip: HAS_BIN ? false : 'falta dist/bin.js (npm test lo construye)' };

describe('aceptación con el binario compilado', opts, () => {
  const COMMAND_NAMES = ['login', 'suena-a-robot', 'brand-kit', 'generar', 'carrusel', 'marcas', 'trabajo'];
  let home: string;
  let fake: Fake | undefined;
  const envFor = (f: Fake, extra: Record<string, string> = {}) => ({ CONTENTLEADER_API_URL: f.url, ...extra });

  before(async () => {
    home = await mkdtemp(join(tmpdir(), 'cl-accept-'));
  });
  after(async () => {
    await rm(home, { recursive: true, force: true });
  });
  const stop = async () => {
    await fake?.close();
    fake = undefined;
  };

  test('--help (criterio 3): salida 0, los siete comandos con su ejemplo y stderr vacío', async () => {
    const r = await run(['--help'], home, {});
    assert.equal(r.code, 0);
    assert.equal(r.stderr, '');
    for (const name of COMMAND_NAMES) {
      assert.ok(r.stdout.includes(`npx contentleader ${name}`), `falta el ejemplo de ${name}`);
      assert.ok(new RegExp(`^  ${name}\\s`, 'm').test(r.stdout), `falta ${name} en la lista`);
    }
  });

  test('login (criterio 5): guarda la key con 0600, sin que salga en pantalla, y marcas la usa; la variable gana', async () => {
    fake = await startFake({ validKeys: [LOGIN_KEY, OTHER_KEY] });
    try {
      const login = await run(['login'], home, envFor(fake));
      assert.equal(login.code, 0, login.stderr);
      const credPath = join(home, 'contentleader', 'credentials.json');
      const saved = JSON.parse(await readFile(credPath, 'utf8')) as { api_key: string };
      assert.equal(saved.api_key, LOGIN_KEY);
      if (process.platform !== 'win32') {
        assert.equal((await stat(credPath)).mode & 0o777, 0o600);
        assert.equal((await stat(join(home, 'contentleader'))).mode & 0o777, 0o700);
      }
      for (const text of [login.stdout, login.stderr]) {
        assert.ok(!text.includes(LOGIN_KEY), 'la key salió en pantalla');
        assert.ok(!text.includes(DEVICE_CODE), 'el código de dispositivo salió en pantalla');
      }
      assert.ok(login.stdout.includes(USER_CODE));
      // Solo el archivo de credenciales: ningún temporal ni copia suelta.
      assert.deepEqual(await readdir(join(home, 'contentleader')), ['credentials.json']);
      assert.deepEqual(await readdir(home), ['contentleader']);

      // login es anónimo y se identifica como CLI; el sondeo manda el código de 43 caracteres.
      const posts = fake.seen.filter((s) => s.method === 'POST');
      assert.deepEqual(posts.map((p) => p.path), ['/v1/conectar/codigo', '/v1/conectar/token', '/v1/conectar/token']);
      for (const p of posts) {
        assert.equal(p.headers.authorization, undefined);
        assert.equal(p.headers['x-cl-client'], 'cli');
        assert.equal(p.headers['content-type'], 'application/json');
      }

      // Justo después, sin variable de entorno: usa la guardada.
      fake.seen.length = 0;
      const marcas = await run(['marcas'], home, envFor(fake));
      assert.equal(marcas.code, 0, marcas.stderr);
      assert.ok(marcas.stdout.includes('Panadería La Espiga'));
      assert.equal(fake.seen.at(-1)?.headers.authorization, `Bearer ${LOGIN_KEY}`);

      // La variable de entorno tiene prioridad sobre la guardada.
      fake.seen.length = 0;
      const other = await run(['marcas'], home, envFor(fake, { CONTENTLEADER_API_KEY: OTHER_KEY }));
      assert.equal(other.code, 0, other.stderr);
      assert.equal(fake.seen.at(-1)?.headers.authorization, `Bearer ${OTHER_KEY}`);
    } finally {
      await stop();
    }
  });

  test('una key guardada que el servidor rechaza: salida 1, con el mensaje y el consejo de una key enviada', async () => {
    // Su propio home con una credentials.json escrita aquí: no depende de que
    // el escenario de login haya corrido antes ni de lo que haya dejado.
    const own = await mkdtemp(join(tmpdir(), 'cl-accept-revoked-'));
    await mkdir(join(own, 'contentleader'), { mode: 0o700 });
    await writeFile(
      join(own, 'contentleader', 'credentials.json'),
      JSON.stringify({ api_key: LOGIN_KEY, prefijo: null, workspace: null, guardada: '2026-11-13T18:00:00.000Z' }),
      { mode: 0o600 },
    );
    fake = await startFake({ validKeys: [] });
    try {
      const r = await run(['marcas'], own, envFor(fake));
      assert.equal(r.code, 1);
      assert.equal(r.stdout, '');
      assert.ok(r.stderr.includes('La API key no es válida o fue revocada.'), r.stderr);
      assert.ok(r.stderr.includes('Si tu key fue revocada o ya no sirve, crea otra con: npx contentleader login'), r.stderr);
      assert.ok(!r.stderr.includes('Conecta tu cuenta con:'), r.stderr);
      assert.ok(!r.stderr.includes(LOGIN_KEY));
      // Además manda la key guardada, que es justo la que se rechaza.
      assert.equal(fake.seen.at(-1)?.headers.authorization, `Bearer ${LOGIN_KEY}`);
    } finally {
      await stop();
      await rm(own, { recursive: true, force: true });
    }
  });

  test('carrusel --descargar (criterio 6): PNG del tamaño de cada plataforma, caption y el id en stderr', async () => {
    fake = await startFake({ validKeys: [OTHER_KEY] });
    const out = join(await mkdtemp(join(tmpdir(), 'cl-accept-out-')), 'c');
    const empty = await mkdtemp(join(tmpdir(), 'cl-accept-home-'));
    try {
      const r = await run(['carrusel', '--tema', 'cierre fiscal sin miedo', '--descargar', out], empty, envFor(fake, { CONTENTLEADER_API_KEY: OTHER_KEY }));
      assert.equal(r.code, 0, r.stderr);
      assert.ok(r.stderr.startsWith(`Trabajo ${JOB_ID} creado.`), r.stderr);
      assert.ok(r.stderr.includes(`npx contentleader trabajo ${JOB_ID} --descargar`), r.stderr);

      for (const n of ['01', '02', '03']) {
        assert.deepEqual(pngSize(await readFile(join(out, 'tiktok', `lamina-${n}.png`))), [1080, 1920]);
        assert.deepEqual(pngSize(await readFile(join(out, 'instagram', `lamina-${n}.png`))), [1080, 1440]);
      }
      assert.ok((await readFile(join(out, 'caption.txt'), 'utf8')).includes('Tres hábitos'));

      // Un solo POST, con las llaves permitidas y esperar 0; el sondeo fue por GET.
      const posts = fake.seen.filter((s) => s.method === 'POST');
      assert.equal(posts.length, 1);
      assert.deepEqual(posts[0].body, { tema: 'cierre fiscal sin miedo', esperar: 0 });
      assert.ok(fake.seen.filter((s) => s.method === 'GET').length >= 2);
      for (const s of fake.seen.filter((x) => x.path.startsWith('/v1/'))) assert.equal(s.headers.authorization, `Bearer ${OTHER_KEY}`);

      // Las imágenes se pidieron (6 y sin credenciales: son de otro host en producción).
      assert.equal(fake.images.length, 6);
      for (const img of fake.images) assert.equal(img.authorization, undefined, `Authorization en ${img.path}`);
    } finally {
      await stop();
      await rm(join(out, '..'), { recursive: true, force: true });
      await rm(empty, { recursive: true, force: true });
    }
  });

  test('una URL de imagen http de un host que no es loopback se rechaza sin pedirla', async (t) => {
    // 127.0.0.2 también es el equipo, pero el CLI solo admite http con los
    // nombres localhost/127.0.0.1/[::1]. Si el sistema no lo enruta, no hay prueba.
    const bait: Seen[] = [];
    const baitServer = createServer((req, res) => {
      bait.push({ method: req.method ?? '', path: req.url ?? '', headers: {}, body: undefined });
      res.writeHead(200);
      res.end();
    });
    const bound = await new Promise<boolean>((resolve) => {
      baitServer.once('error', () => resolve(false));
      baitServer.listen(0, '127.0.0.2', () => resolve(true));
    });
    if (!bound) {
      t.skip('este sistema no enruta 127.0.0.2');
      return;
    }
    const baitPort = (baitServer.address() as AddressInfo).port;
    fake = await startFake({ validKeys: [OTHER_KEY], imageBase: () => `http://127.0.0.2:${baitPort}` });
    const root = await mkdtemp(join(tmpdir(), 'cl-accept-bait-'));
    const out = join(root, 'c');
    try {
      const r = await run(['carrusel', '--tema', 'cierre fiscal sin miedo', '--descargar', out], root, envFor(fake, { CONTENTLEADER_API_KEY: OTHER_KEY }));
      assert.equal(r.code, 1);
      assert.equal(r.stdout, '');
      assert.ok(r.stderr.includes('No pudimos bajar'), r.stderr);
      assert.ok(r.stderr.includes('no gastaste otra generación'), r.stderr);
      assert.equal(bait.length, 0, 'el CLI pidió una imagen de un host que no es loopback');
      assert.equal(fake.images.length, 0);
      assert.equal(existsSync(out), false);
      assert.equal(fake.seen.filter((s) => s.method === 'POST').length, 1);
    } finally {
      await new Promise<void>((resolve) => baitServer.close(() => resolve()));
      await stop();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('suena-a-robot --json: stdout es solo la respuesta del servidor y stderr queda vacío', async () => {
    fake = await startFake();
    const empty = await mkdtemp(join(tmpdir(), 'cl-accept-home-'));
    try {
      const r = await run(['suena-a-robot', '--json', 'En el mundo actual todo cambia'], empty, envFor(fake));
      assert.equal(r.code, 0, r.stderr);
      assert.equal(r.stderr, '');
      const parsed = JSON.parse(r.stdout) as { suena_a_robot: boolean; tics: unknown[]; detector: string };
      assert.equal(parsed.suena_a_robot, false);
      assert.equal(parsed.tics.length, 1);
      assert.equal(parsed.detector, 'contentleader voice-check v9');
      // Anónimo: sin key no hay cabecera Authorization.
      assert.equal(fake.seen.at(-1)?.headers.authorization, undefined);
    } finally {
      await stop();
      await rm(empty, { recursive: true, force: true });
    }
  });

  test('un 429: salida 1, el mensaje y el enlace en stderr y stdout vacío', async () => {
    fake = await startFake({ suenaRateLimited: true });
    const empty = await mkdtemp(join(tmpdir(), 'cl-accept-home-'));
    try {
      const r = await run(['suena-a-robot', 'texto de prueba'], empty, envFor(fake));
      assert.equal(r.code, 1);
      assert.equal(r.stdout, '');
      assert.ok(r.stderr.includes('Ya usaste las 20 revisiones gratis de hoy.'), r.stderr);
      assert.ok(r.stderr.includes(SIGNUP), r.stderr);
    } finally {
      await stop();
      await rm(empty, { recursive: true, force: true });
    }
  });

  test('CONTENTLEADER_API_URL con un host ajeno: salida 2 y el servidor de prueba no recibe nada', async () => {
    fake = await startFake({ validKeys: [OTHER_KEY] });
    try {
      const r = await run(['marcas'], home, { CONTENTLEADER_API_URL: 'https://evil.example/v1', CONTENTLEADER_API_KEY: OTHER_KEY });
      assert.equal(r.code, 2);
      assert.equal(r.stdout, '');
      assert.ok(r.stderr.includes('CONTENTLEADER_API_URL solo acepta localhost'), r.stderr);
      assert.ok(!r.stderr.includes(OTHER_KEY));
      assert.equal(fake.seen.length, 0);
    } finally {
      await stop();
    }
  });
});
