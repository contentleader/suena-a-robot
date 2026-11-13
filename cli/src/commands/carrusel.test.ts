import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import {
  carruselListo,
  fakeKey,
  JOB_ID,
  jobView,
  jsonResponse,
  memoryDeps,
  pngResponseFor,
  scriptedFetch,
  withImages,
  type ImageCall,
} from '../test-support.js';

type Reply = Response | (() => Response);

const exists = (p: string) => access(p).then(() => true, () => false);

async function setup(
  script: { post: Reply[]; get?: Reply[] },
  opts: { env?: Record<string, string>; image?: (url: string, n: number) => Response; isApi?: (url: string) => boolean; tty?: boolean } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'cl-carrusel-'));
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, CONTENTLEADER_API_KEY: fakeKey('FROMENV00001'), ...opts.env },
    homedir: () => root,
    stderrIsTTY: opts.tty === true,
  });
  const api = scriptedFetch(script);
  const routed = withImages(api.fetch, { image: opts.image, isApi: opts.isApi });
  m.deps.fetch = routed.fetch;
  return {
    ...m,
    root,
    out_dir: join(root, 'carrusel'),
    calls: api.calls,
    imageCalls: routed.imageCalls as ImageCall[],
    posts: () => api.calls.filter((c) => c.method === 'POST'),
    run: (...argv: string[]) => main(['carrusel', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

const created = () => jsonResponse(202, jobView('en_cola', {}, 'carrusel'));
const announce = (dir: string) =>
  `Trabajo ${JOB_ID} creado. Si esta espera se interrumpe, no pidas otro: npx contentleader trabajo ${JOB_ID} --descargar ${dir}\n`;

test('carrusel sin --tema o con valores vacíos: salida 2, sin petición', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run(), 2);
    assert.equal(await s.run('--tema', '  '), 2);
    assert.equal(await s.run('--tema', 'un tema', '--plataformas', ','), 2);
    assert.equal(await s.run('--tema', 'un tema', '--descargar', ''), 2);
    assert.equal(await s.run('--tema', 'un tema', '--descargar', '   '), 2);
    assert.equal(await s.run('--tema', 'un tema', '--brand', ''), 2);
    assert.equal(await s.run('--tema', 'un tema', 'sobra'), 2);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('carrusel sin --descargar: cuerpo { tema, esperar: 0 } sin plataformas; imprime el id; no sondea', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--tema', 'x y'), 0);
    assert.equal(s.calls.length, 1);
    assert.ok(s.calls[0].url.endsWith('/v1/carrusel'));
    assert.deepEqual(s.calls[0].body, { tema: 'x y', esperar: 0 });
    assert.ok(s.out().includes(`Trabajo creado: ${JOB_ID} (en_cola).`));
    assert.ok(s.out().includes(`npx contentleader trabajo ${JOB_ID}`));
    assert.equal(s.imageCalls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test('el cuerpo es estricto: solo tema, esperar, plataformas y brand_id; plataformas se normaliza', async () => {
  const s = await setup({ post: [created] });
  try {
    assert.equal(await s.run('--tema', 'x y', '--plataformas', ' TikTok, instagram ,', '--brand', 'b1'), 0);
    assert.deepEqual(s.calls[0].body, { tema: 'x y', esperar: 0, plataformas: ['tiktok', 'instagram'], brand_id: 'b1' });
    assert.deepEqual(Object.keys(s.calls[0].body as object).sort(), ['brand_id', 'esperar', 'plataformas', 'tema']);
  } finally {
    await s.cleanup();
  }
});

test('--descargar: el POST lleva esperar 0, una sola vez; espera, descarga y lista los archivos con su carpeta', async () => {
  const s = await setup({
    post: [() => jsonResponse(202, jobView('procesando', {}, 'carrusel'))],
    get: [() => jsonResponse(200, jobView('procesando', {}, 'carrusel')), () => jsonResponse(200, carruselListo())],
  });
  try {
    assert.equal(await s.run('--tema', 'x', '--plataformas', 'instagram', '--brand', 'b1', '--descargar', s.out_dir), 0);
    assert.deepEqual(s.calls[0].body, { tema: 'x', plataformas: ['instagram'], brand_id: 'b1', esperar: 0 });
    assert.equal(s.posts().length, 1);
    assert.equal(s.calls.filter((c) => c.method === 'GET').length, 2);
    assert.deepEqual((await readdir(s.out_dir)).sort(), ['caption.txt', 'instagram', 'tiktok']);
    assert.match(s.out(), /1\. gancho: /);
    assert.ok(s.out().includes(s.out_dir), 'la carpeta aparece en la salida');
    assert.match(s.out(), /instagram\/lamina-01\.png/);
    assert.match(s.out(), /caption\.txt/);
    assert.equal(s.err(), announce(s.out_dir), 'el id sale por stderr aun sin terminal');
  } finally {
    await s.cleanup();
  }
});

test('--descargar con la respuesta del POST ya lista: descarga sin sondear', async () => {
  const s = await setup({ post: [() => jsonResponse(200, carruselListo())] });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 0);
    assert.equal(s.calls.length, 1);
    assert.equal(s.imageCalls.length, 4);
  } finally {
    await s.cleanup();
  }
});

test('--descargar y trabajo fallido: salida 1 con el mensaje; nada descargado', async () => {
  const mensaje = 'El carrusel falló. No se descontó de tu cuota; intenta de nuevo.';
  const s = await setup({ post: [() => jsonResponse(200, jobView('fallido', { mensaje }, 'carrusel'))] });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(mensaje));
    assert.equal(s.imageCalls.length, 0);
    assert.equal(await exists(s.out_dir), false);
  } finally {
    await s.cleanup();
  }
});

test('--descargar --json: stdout es solo el JSON del trabajo; los archivos se anuncian por stderr', async () => {
  const final = carruselListo();
  const s = await setup({ post: [() => jsonResponse(200, final)] });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir, '--json'), 0);
    assert.deepEqual(JSON.parse(s.out()), final);
    assert.match(s.err(), /tiktok\/lamina-01\.png/);
    assert.ok(s.err().includes(s.out_dir));
  } finally {
    await s.cleanup();
  }
});

test('si la espera se agota, el mensaje trae el id y cómo bajarlo después; el POST no se repite', async () => {
  const s = await setup({
    post: [() => jsonResponse(202, jobView('en_cola', {}, 'carrusel'))],
    get: [() => jsonResponse(200, jobView('procesando', {}, 'carrusel'))],
  });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(JOB_ID));
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID} --descargar ${s.out_dir}`), s.err());
    assert.equal(s.posts().length, 1);
  } finally {
    await s.cleanup();
  }
});

test('si una descarga falla, el mensaje dice que no gastó otra generación y cómo bajarlo; conserva lo ya bajado', async () => {
  const s = await setup(
    { post: [() => jsonResponse(200, carruselListo())] },
    { image: (url, n) => (n === 2 ? new Response('no', { status: 403 }) : pngResponseFor(url)) },
  );
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes('tiktok/lamina-02.png'));
    assert.ok(s.err().includes('no gastaste otra generación'));
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID} --descargar ${s.out_dir}`));
    assert.equal(await exists(join(s.out_dir, 'tiktok', 'lamina-01.png')), true);
    assert.equal(s.out(), '');
  } finally {
    await s.cleanup();
  }
});

test('las descargas no llevan la key ni cabeceras, y la API sí', async () => {
  const s = await setup({ post: [() => jsonResponse(200, carruselListo())] });
  try {
    await s.run('--tema', 'x', '--descargar', s.out_dir);
    assert.equal(s.calls[0].headers.Authorization, `Bearer ${fakeKey('FROMENV00001')}`);
    assert.equal(s.imageCalls.length, 4);
    for (const c of s.imageCalls) assert.equal((c.init as RequestInit).headers, undefined);
    assert.ok(!s.out().includes(fakeKey('FROMENV00001')));
  } finally {
    await s.cleanup();
  }
});

test('láminas sin imagen: se baja lo que hay y el aviso va a stdout, o a stderr con --json', async () => {
  const laminas = [
    { n: 1, rol: 'a', texto: 't', imagenes: { tiktok: 'https://img-a.example.test/1-tiktok.png', instagram: 'https://img-b.example.test/1-ig.png' } },
    { n: 2, rol: 'b', texto: 't', imagenes: { tiktok: 'https://img-a.example.test/2-tiktok.png' } },
  ];
  const final = carruselListo({ laminas });
  const plain = await setup({ post: [() => jsonResponse(200, final)] });
  const asJson = await setup({ post: [() => jsonResponse(200, final)] });
  try {
    assert.equal(await plain.run('--tema', 'x', '--descargar', plain.out_dir), 0);
    assert.ok(plain.out().includes('Lámina 2: sin imagen para instagram.'));
    assert.equal(await asJson.run('--tema', 'x', '--descargar', asJson.out_dir, '--json'), 0);
    assert.ok(asJson.err().includes('Lámina 2: sin imagen para instagram.'));
    assert.ok(!asJson.out().includes('Lámina 2'));
    assert.doesNotThrow(() => JSON.parse(asJson.out()));
  } finally {
    await plain.cleanup();
    await asJson.cleanup();
  }
});

test('un carrusel listo sin una sola imagen: error con el id y sin carpetas', async () => {
  const final = carruselListo({ laminas: [{ n: 1, rol: 'a', texto: 't', imagenes: {} }] });
  const s = await setup({ post: [() => jsonResponse(200, final)] });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(JOB_ID));
    assert.equal(await exists(s.out_dir), false);
  } finally {
    await s.cleanup();
  }
});

test('un listo que no es carrusel con láminas: error con el id, sin escribir', async () => {
  const s = await setup({ post: [() => jsonResponse(200, jobView('listo', {}, 'carrusel'))] });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(JOB_ID));
    assert.equal(await exists(s.out_dir), false);
  } finally {
    await s.cleanup();
  }
});

test('con la API real, una URL http://127.0.0.1 se rechaza; con CONTENTLEADER_API_URL de loopback se acepta', async () => {
  const local = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'http://127.0.0.1:9/img/1-ig.png' } }];
  const final = carruselListo({ laminas: local });

  const real = await setup({ post: [() => jsonResponse(200, final)] });
  const dev = await setup(
    { post: [() => jsonResponse(200, final)] },
    { env: { CONTENTLEADER_API_URL: 'http://127.0.0.1:8787' }, isApi: (u) => u.startsWith('http://127.0.0.1:8787/') },
  );
  try {
    assert.equal(await real.run('--tema', 'x', '--descargar', real.out_dir), 1);
    assert.equal(real.imageCalls.length, 0);
    assert.equal(await dev.run('--tema', 'x', '--descargar', dev.out_dir), 0);
    assert.equal(dev.imageCalls.length, 1);
    assert.equal(await exists(join(dev.out_dir, 'instagram', 'lamina-01.png')), true);
  } finally {
    await real.cleanup();
    await dev.cleanup();
  }
});

test('402 quota_exceeded: mensaje y signup_url, salida 1, sin reintento', async () => {
  const signup = 'https://contentleader.ai/conectar?ref=cli&utm_content=quota_exceeded';
  const s = await setup({
    post: [() => jsonResponse(402, { error: { code: 'quota_exceeded', message: 'Ya usaste las generaciones de tu plan en este periodo.', signup_url: signup } })],
  });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(signup));
    assert.equal(s.posts().length, 1);
  } finally {
    await s.cleanup();
  }
});

test('con TTY y --descargar, el progreso de la espera va a stderr', async () => {
  const s = await setup(
    {
      post: [() => jsonResponse(202, jobView('en_cola', {}, 'carrusel'))],
      get: [() => jsonResponse(200, jobView('procesando', {}, 'carrusel')), () => jsonResponse(200, carruselListo())],
    },
    { tty: true },
  );
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 0);
    assert.equal(s.err(), announce(s.out_dir) + '… procesando\n… listo\n');
    assert.ok((await readFile(join(s.out_dir, 'caption.txt'), 'utf8')).includes('#a #b'));
  } finally {
    await s.cleanup();
  }
});

test('el id sale en stderr antes del primer sondeo, y con --json stdout sigue siendo solo JSON', async () => {
  let errAtFirstGet: string | null = null;
  let ref: { err: () => string } | undefined;
  const final = carruselListo();
  const s = await setup({
    post: [created],
    get: [
      () => {
        errAtFirstGet ??= ref!.err();
        return jsonResponse(200, final);
      },
    ],
  });
  ref = s;
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir, '--json'), 0);
    assert.equal(errAtFirstGet, announce(s.out_dir));
    assert.deepEqual(JSON.parse(s.out()), final);
  } finally {
    await s.cleanup();
  }
});

test('la carpeta con espacios va entre comillas en el id y en el mensaje de espera agotada, con punto final correcto', async () => {
  const s = await setup({ post: [created], get: [() => jsonResponse(200, jobView('procesando', {}, 'carrusel'))] });
  const dir = join(s.root, 'mi carpeta');
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', dir), 1);
    const cmd = `npx contentleader trabajo ${JOB_ID} --descargar "${dir}"`;
    assert.ok(s.err().startsWith(announce(`"${dir}"`)));
    assert.ok(s.err().includes(`dejamos de esperar; sigue su curso en el servidor. Retómalo con: ${cmd}`), s.err());
  } finally {
    await s.cleanup();
  }
});

test('un 404 o una respuesta ilegible durante la espera conservan el id y el comando con --descargar', async () => {
  for (const reply of [
    () => jsonResponse(404, { error: { code: 'not_found', message: 'No encontramos ese trabajo.' } }),
    () => jsonResponse(200, { hola: 1 }),
  ]) {
    const s = await setup({ post: [created], get: [reply] });
    try {
      assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
      assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID} --descargar ${s.out_dir}`));
      assert.equal(s.posts().length, 1);
    } finally {
      await s.cleanup();
    }
  }
});

const AMBIGUOUS = 'No sabemos si tu carrusel se alcanzó a crear. Antes de repetir el comando, revisa en https://contentleader.ai si ya aparece: repetirlo puede gastar otra generación.';

test('un POST que termina en timeout, error de red o 502 sin sobre: mensaje ambiguo, un solo POST, nada descargado', async () => {
  const failures: Array<() => Response> = [
    () => {
      throw new DOMException('timeout', 'TimeoutError');
    },
    () => {
      throw new TypeError('fetch failed');
    },
    () => new Response('<html>bad gateway</html>', { status: 502 }),
  ];
  for (const f of failures) {
    for (const withDownload of [false, true]) {
      const s = await setup({ post: [f] });
      try {
        assert.equal(await s.run('--tema', 'x', ...(withDownload ? ['--descargar', s.out_dir] : [])), 1);
        assert.ok(s.err().includes(AMBIGUOUS), s.err());
        assert.equal(s.posts().length, 1);
        assert.equal(await exists(s.out_dir), false);
      } finally {
        await s.cleanup();
      }
    }
  }
});

test('un POST con 200 y cuerpo que no es JSON también avisa que pudo crearse, con un solo POST y nada descargado', async () => {
  for (const withDownload of [false, true]) {
    const s = await setup({ post: [() => new Response('<html>portal cautivo</html>', { status: 200 })] });
    try {
      assert.equal(await s.run('--tema', 'x', ...(withDownload ? ['--descargar', s.out_dir] : [])), 1);
      assert.ok(s.err().includes(AMBIGUOUS), s.err());
      assert.equal(s.posts().length, 1);
      assert.equal(await exists(s.out_dir), false);
    } finally {
      await s.cleanup();
    }
  }
});

test('un 404 durante la espera da el mensaje de la API con el id y el comando, sin afirmar que sigue en curso', async () => {
  const s = await setup({
    post: [created],
    get: [() => jsonResponse(404, { error: { code: 'not_found', message: 'No encontramos ese trabajo.' } })],
  });
  try {
    assert.equal(await s.run('--tema', 'x', '--descargar', s.out_dir), 1);
    assert.ok(s.err().includes(`No encontramos ese trabajo. Trabajo ${JOB_ID}`), s.err());
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID} --descargar ${s.out_dir}`));
    assert.ok(!s.err().includes('sigue su curso'), s.err());
  } finally {
    await s.cleanup();
  }
});

test('un 500 con sobre se muestra como siempre', async () => {
  const s = await setup({
    post: [() => jsonResponse(500, { error: { code: 'internal', message: 'No pudimos poner tu carrusel en la cola. No se descontó de tu cuota; intenta de nuevo en un momento.' } })],
  });
  try {
    assert.equal(await s.run('--tema', 'x'), 1);
    assert.ok(s.err().includes('No se descontó de tu cuota'));
    assert.ok(!s.err().includes('No sabemos'));
  } finally {
    await s.cleanup();
  }
});
