import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { access, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadCarousel, isCarouselView, type CarouselView } from './download.js';
import { CliError } from './errors.js';
import { carruselListo, JOB_ID, jobView, makePng, pngResponseFor, withImages } from './test-support.js';

const view = (extra: Record<string, unknown> = {}) => carruselListo(extra) as unknown as CarouselView;
const ok = () => Promise.reject(new Error('la API no se usa aquí'));
const exists = (p: string) => access(p).then(() => true, () => false);

async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'cl-download-'));
  return { root, dir: join(root, 'salida'), cleanup: () => rm(root, { recursive: true, force: true }) };
}

function dims(png: Buffer): [number, number] {
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

test('2 láminas y 2 plataformas: cuatro PNG con sus medidas y caption.txt', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    const res = await downloadCarousel(view(), sb.dir, { fetch });
    assert.deepEqual(res.files.sort(), [
      'caption.txt',
      'instagram/lamina-01.png',
      'instagram/lamina-02.png',
      'tiktok/lamina-01.png',
      'tiktok/lamina-02.png',
    ]);
    for (const n of ['01', '02']) {
      assert.deepEqual(dims(await readFile(join(sb.dir, 'tiktok', `lamina-${n}.png`))), [1080, 1920]);
      assert.deepEqual(dims(await readFile(join(sb.dir, 'instagram', `lamina-${n}.png`))), [1080, 1440]);
    }
    assert.equal(await readFile(join(sb.dir, 'caption.txt'), 'utf8'), 'Tres hábitos para llegar tranquilo al cierre.\n\n#a #b\n');
    assert.deepEqual(res.missing, []);
  } finally {
    await sb.cleanup();
  }
});

test('solo instagram en las láminas: no existe la carpeta tiktok', async () => {
  const sb = await sandbox();
  try {
    const laminas = [
      { n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'https://img-b.example.test/1-ig.png' } },
      { n: 2, rol: 'b', texto: 't', imagenes: { instagram: 'https://img-b.example.test/2-ig.png' } },
    ];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.deepEqual((await readdir(sb.dir)).sort(), ['caption.txt', 'instagram']);
  } finally {
    await sb.cleanup();
  }
});

test('las descargas no llevan cabeceras (ni Authorization), solo el plazo, y se piden de una en una', async () => {
  const sb = await sandbox();
  const timeouts: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return original(ms);
  });
  try {
    let inFlight = 0;
    let maxInFlight = 0;
    const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch, {
      image: async (url) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        return pngResponseFor(url);
      },
    });
    await downloadCarousel(view(), sb.dir, { fetch });
    assert.equal(imageCalls.length, 4);
    assert.equal(maxInFlight, 1);
    for (const c of imageCalls) {
      assert.deepEqual(Object.keys(c.init ?? {}), ['signal']);
      assert.equal((c.init as RequestInit).headers, undefined);
    }
    assert.deepEqual(timeouts, [60_000, 60_000, 60_000, 60_000]);
  } finally {
    spy.mock.restore();
    await sb.cleanup();
  }
});

test("una llave '../../etc' dentro de imagenes se ignora: nada se escribe fuera de la carpeta", async () => {
  const sb = await sandbox();
  try {
    const laminas = [
      {
        n: 1,
        rol: 'a',
        texto: 't',
        imagenes: { instagram: 'https://img-b.example.test/1-ig.png', '../../etc': 'https://img-b.example.test/x-ig.png', '../x': 'https://img-b.example.test/y-ig.png' },
      },
    ];
    const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch);
    const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.equal(imageCalls.length, 1);
    assert.deepEqual(res.files.sort(), ['caption.txt', 'instagram/lamina-01.png']);
    assert.deepEqual((await readdir(sb.root)).sort(), ['salida']);
  } finally {
    await sb.cleanup();
  }
});

test('el nombre nunca sale de la URL, aunque traiga ../ o un nombre de archivo', async () => {
  const sb = await sandbox();
  try {
    const laminas = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'https://img-b.example.test/../../evil.png?x=/etc/passwd' } }];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.deepEqual(res.files.sort(), ['caption.txt', 'instagram/lamina-01.png']);
  } finally {
    await sb.cleanup();
  }
});

test('numeración: n válidos se respetan (aunque vengan en otro orden)', async () => {
  const sb = await sandbox();
  try {
    const img = (n: number) => ({ instagram: `https://img-b.example.test/${n}-ig.png` });
    const laminas = [
      { n: 3, rol: 'a', texto: 't', imagenes: img(3) },
      { n: 1, rol: 'b', texto: 't', imagenes: img(1) },
      { n: 10, rol: 'c', texto: 't', imagenes: img(10) },
    ];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.deepEqual(res.files.filter((f) => f !== 'caption.txt').sort(), ['instagram/lamina-01.png', 'instagram/lamina-03.png', 'instagram/lamina-10.png']);
  } finally {
    await sb.cleanup();
  }
});

test('numeración: si algún n falta, es inválido o se repite, todas se numeran por posición', async () => {
  for (const ns of [[1, 1, 3], [1, 2, undefined], [1, 2, 0], [1, 2, 100], [1, 2, 1.5], [1, 2, '3'], [1, 2, -1]] as unknown[][]) {
    const sb = await sandbox();
    try {
      const laminas = ns.map((n, i) => ({ n, rol: 'r', texto: 't', imagenes: { instagram: `https://img-b.example.test/${i}-ig.png` } }));
      const { fetch } = withImages(ok as typeof globalThis.fetch);
      const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
      assert.deepEqual(
        res.files.filter((f) => f !== 'caption.txt').sort(),
        ['instagram/lamina-01.png', 'instagram/lamina-02.png', 'instagram/lamina-03.png'],
        JSON.stringify(ns),
      );
    } finally {
      await sb.cleanup();
    }
  }
});

test('http:// y file:/// se rechazan antes de descargar nada, y no se crea la carpeta', async () => {
  for (const url of ['http://img-b.example.test/1-ig.png', 'file:///etc/passwd', 'ftp://x.test/a.png', 'javascript:alert(1)', 'no es una url', 'https://user:pw@img-b.example.test/a.png']) {
    const sb = await sandbox();
    try {
      const laminas = [
        { n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'https://img-b.example.test/1-ig.png' } },
        { n: 2, rol: 'b', texto: 't', imagenes: { instagram: url } },
      ];
      const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch);
      await assert.rejects(downloadCarousel(view({ laminas }), sb.dir, { fetch }), (e: unknown) => {
        assert.ok(e instanceof CliError);
        assert.ok(e.message.includes('instagram/lamina-02.png'), e.message);
        assert.ok(e.message.includes(`npx contentleader trabajo ${JOB_ID} --descargar`));
        assert.ok(!e.message.includes('pw@'));
        return true;
      }, url);
      assert.equal(imageCalls.length, 0, 'no se descargó nada');
      assert.equal(await exists(sb.dir), false);
    } finally {
      await sb.cleanup();
    }
  }
});

test('http en loopback solo con allowLoopbackHttp, y solo para localhost, 127.0.0.1 y [::1]', async () => {
  const hosts = ['http://127.0.0.1:8787/1-ig.png', 'http://localhost/1-ig.png', 'http://[::1]:3000/1-ig.png'];
  for (const url of hosts) {
    const laminas = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: url } }];
    const sb = await sandbox();
    try {
      const { fetch } = withImages(ok as typeof globalThis.fetch);
      await assert.rejects(downloadCarousel(view({ laminas }), sb.dir, { fetch }), CliError, `${url} con la API real`);
      const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch }, { allowLoopbackHttp: true });
      assert.ok(res.files.includes('instagram/lamina-01.png'), url);
    } finally {
      await sb.cleanup();
    }
  }
  const sb = await sandbox();
  try {
    const laminas = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'http://evil.test/1-ig.png' } }];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await assert.rejects(downloadCarousel(view({ laminas }), sb.dir, { fetch }, { allowLoopbackHttp: true }), CliError);
    // Un host que solo empieza como loopback tampoco pasa.
    const sneaky = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'http://127.0.0.1.evil.test/1-ig.png' } }];
    await assert.rejects(downloadCarousel(view({ laminas: sneaky }), sb.dir, { fetch }, { allowLoopbackHttp: true }), CliError);
  } finally {
    await sb.cleanup();
  }
});

test('una redirección a http (o a file) se rechaza igual: se revisa response.url', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch, {
      image: (url) => {
        const res = pngResponseFor(url);
        Object.defineProperty(res, 'url', { value: 'http://otro.example.test/x.png' });
        return res;
      },
    });
    await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes('lamina-01.png'));
  } finally {
    await sb.cleanup();
  }
});

test('una redirección a otro https sí se acepta', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch, {
      image: (url) => {
        const res = pngResponseFor(url);
        Object.defineProperty(res, 'url', { value: 'https://cdn.example.test/x.png' });
        return res;
      },
    });
    const res = await downloadCarousel(view(), sb.dir, { fetch });
    assert.equal(res.files.length, 5);
  } finally {
    await sb.cleanup();
  }
});

test('un cuerpo que no es PNG o un estado 403: CliError con el archivo, el id y cómo bajarlo de nuevo', async () => {
  const cases: Array<(url: string) => Response> = [
    () => new Response('<html>no soy un png</html>', { status: 200 }),
    () => new Response(new Uint8Array(makePng(1, 1)), { status: 403 }),
    () => new Response(new Uint8Array(0), { status: 200 }),
    () => new Response(new Uint8Array([0x89, 0x50, 0x4e]), { status: 200 }),
  ];
  for (const bodyFor of cases) {
    const sb = await sandbox();
    try {
      // La primera descarga sale bien y la segunda falla: lo ya bajado se conserva.
      const { fetch } = withImages(ok as typeof globalThis.fetch, { image: (url, n) => (n === 1 ? pngResponseFor(url) : bodyFor(url)) });
      await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => {
        assert.ok(e instanceof CliError);
        assert.ok(e.message.includes('tiktok/lamina-02.png'), e.message);
        assert.ok(e.message.includes(JOB_ID));
        assert.ok(e.message.includes('no gastaste otra generación'));
        assert.ok(e.message.includes(`npx contentleader trabajo ${JOB_ID} --descargar ${sb.dir}`), e.message);
        assert.ok(!e.message.includes('token='), 'la URL firmada no sale en el error');
        return true;
      });
      assert.equal(await exists(join(sb.dir, 'tiktok', 'lamina-01.png')), true, 'lo ya bajado se conserva');
      assert.equal(await exists(join(sb.dir, 'tiktok', 'lamina-02.png')), false, 'un archivo a medias no queda');
    } finally {
      await sb.cleanup();
    }
  }
});

test('el mensaje cita la carpeta si lleva espacios, y usa su texto de uso aunque sea relativa', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch, { image: () => new Response('x', { status: 500 }) });
    await assert.rejects(downloadCarousel(view(), join(sb.root, 'mi carpeta'), { fetch }), (e: unknown) => {
      assert.ok(e instanceof CliError);
      assert.ok(e.message.includes(`--descargar "${join(sb.root, 'mi carpeta')}"`), e.message);
      return true;
    });
  } finally {
    await sb.cleanup();
  }
});

test('una falla de red a media descarga: CliError sin el texto del error original', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch, {
      image: () => Promise.reject(new Error('ECONNRESET https://img.example.test/a.png?token=SECRETO')),
    });
    await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => {
      assert.ok(e instanceof CliError);
      assert.ok(!e.message.includes('SECRETO'));
      assert.ok(e.message.includes('no gastaste otra generación'));
      return true;
    });
  } finally {
    await sb.cleanup();
  }
});

test('una segunda corrida sobre la misma carpeta sobrescribe sin error', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view(), sb.dir, { fetch });
    await writeFile(join(sb.dir, 'tiktok', 'lamina-01.png'), 'basura');
    const again = await downloadCarousel(view(), sb.dir, { fetch });
    assert.equal(again.files.length, 5);
    assert.deepEqual(dims(await readFile(join(sb.dir, 'tiktok', 'lamina-01.png'))), [1080, 1920]);
  } finally {
    await sb.cleanup();
  }
});

test('tope de 25 MB por archivo: por Content-Length o por el cuerpo leído', async () => {
  const limit = 25 * 1024 * 1024;
  const big = (declare: boolean) => {
    const body = Buffer.alloc(limit + 1);
    makePng(1, 1).copy(body);
    return new Response(new Uint8Array(body), { status: 200, headers: declare ? { 'Content-Length': String(limit + 1) } : {} });
  };
  for (const declare of [true, false]) {
    const sb = await sandbox();
    try {
      const { fetch } = withImages(ok as typeof globalThis.fetch, { image: () => big(declare) });
      await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes('tiktok/lamina-01.png'));
      assert.equal(await exists(join(sb.dir, 'tiktok', 'lamina-01.png')), false);
    } finally {
      await sb.cleanup();
    }
  }
});

test('un archivo justo en el tope sí se baja', async () => {
  const limit = 25 * 1024 * 1024;
  const sb = await sandbox();
  try {
    const laminas = [{ n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'https://img-b.example.test/1-ig.png' } }];
    const body = Buffer.alloc(limit);
    makePng(1080, 1440).copy(body);
    const { fetch } = withImages(ok as typeof globalThis.fetch, { image: () => new Response(new Uint8Array(body), { status: 200 }) });
    const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.ok(res.files.includes('instagram/lamina-01.png'));
  } finally {
    await sb.cleanup();
  }
});

test('láminas sin imagen para una plataforma: se baja lo que hay y se avisa por cada hueco', async () => {
  const sb = await sandbox();
  try {
    const laminas = [
      { n: 1, rol: 'a', texto: 't', imagenes: { tiktok: 'https://img-a.example.test/1-tiktok.png', instagram: 'https://img-b.example.test/1-ig.png' } },
      { n: 2, rol: 'b', texto: 't', imagenes: { tiktok: 'https://img-a.example.test/2-tiktok.png' } },
      { n: 3, rol: 'c', texto: 't', imagenes: {} },
    ];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    const res = await downloadCarousel(view({ laminas }), sb.dir, { fetch });
    assert.deepEqual(res.files.filter((f) => f !== 'caption.txt').sort(), ['instagram/lamina-01.png', 'tiktok/lamina-01.png', 'tiktok/lamina-02.png']);
    assert.deepEqual(res.missing, [
      'Lámina 2: sin imagen para instagram.',
      'Lámina 3: sin imagen para tiktok.',
      'Lámina 3: sin imagen para instagram.',
    ]);
  } finally {
    await sb.cleanup();
  }
});

test('ni una imagen que bajar: CliError con el id y sin escribir carpetas', async () => {
  for (const imagenes of [{}, undefined, null, 'x']) {
    const sb = await sandbox();
    try {
      const laminas = [{ n: 1, rol: 'a', texto: 't', imagenes }, { n: 2, rol: 'b', texto: 't', imagenes }];
      const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch);
      await assert.rejects(downloadCarousel(view({ laminas }), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes(JOB_ID));
      assert.equal(imageCalls.length, 0);
      assert.equal(await exists(sb.dir), false);
    } finally {
      await sb.cleanup();
    }
  }
});

test('una lámina que no es objeto se ignora; caption y hashtags faltantes no truenan', async () => {
  const sb = await sandbox();
  try {
    const laminas = [null, 'x', { n: 1, rol: 'a', texto: 't', imagenes: { instagram: 'https://img-b.example.test/1-ig.png' } }];
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view({ laminas, caption: undefined, hashtags: undefined }), sb.dir, { fetch });
    assert.equal(await readFile(join(sb.dir, 'caption.txt'), 'utf8'), '\n');
  } finally {
    await sb.cleanup();
  }
});

test('un caption sin hashtags no deja una línea en blanco de más', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view({ hashtags: [] }), sb.dir, { fetch });
    assert.equal(await readFile(join(sb.dir, 'caption.txt'), 'utf8'), 'Tres hábitos para llegar tranquilo al cierre.\n');
  } finally {
    await sb.cleanup();
  }
});

test('isCarouselView: solo un carrusel listo con láminas', () => {
  assert.equal(isCarouselView(carruselListo() as never), true);
  assert.equal(isCarouselView(jobView('procesando', {}, 'carrusel') as never), false);
  assert.equal(isCarouselView(jobView('listo', { piezas: [] }, 'generar') as never), false);
  assert.equal(isCarouselView(jobView('listo', { laminas: 'x' }, 'carrusel') as never), false);
  assert.equal(isCarouselView(jobView('fallido', { laminas: [] }, 'carrusel') as never), false);
});

const posixOnly = { skip: process.platform === 'win32' };

test('una carpeta de plataforma que es un enlace simbólico: error y no se escribe nada', posixOnly, async () => {
  const sb = await sandbox();
  try {
    const elsewhere = join(sb.root, 'otra');
    await mkdir(elsewhere);
    await mkdir(sb.dir);
    await symlink(elsewhere, join(sb.dir, 'tiktok'));
    const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch);
    await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes('no gastaste otra generación'));
    assert.deepEqual(await readdir(elsewhere), []);
    assert.equal(imageCalls.length, 0);
    assert.equal(await exists(join(sb.dir, 'caption.txt')), false);
  } finally {
    await sb.cleanup();
  }
});

test('una "carpeta" de plataforma que es un archivo también se rechaza', async () => {
  const sb = await sandbox();
  try {
    await mkdir(sb.dir);
    await writeFile(join(sb.dir, 'instagram'), 'archivo');
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), CliError);
  } finally {
    await sb.cleanup();
  }
});

test('caption.txt y un PNG que son enlaces simbólicos se reemplazan, no se siguen', posixOnly, async () => {
  const sb = await sandbox();
  try {
    const victim = join(sb.root, 'victima.txt');
    const victimPng = join(sb.root, 'victima.png');
    await writeFile(victim, 'intacto');
    await writeFile(victimPng, 'intacto');
    await mkdir(join(sb.dir, 'tiktok'), { recursive: true });
    await symlink(victim, join(sb.dir, 'caption.txt'));
    await symlink(victimPng, join(sb.dir, 'tiktok', 'lamina-01.png'));
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view(), sb.dir, { fetch });
    assert.equal(await readFile(victim, 'utf8'), 'intacto');
    assert.equal(await readFile(victimPng, 'utf8'), 'intacto');
    assert.equal((await lstat(join(sb.dir, 'caption.txt'))).isSymbolicLink(), false);
    assert.equal((await lstat(join(sb.dir, 'tiktok', 'lamina-01.png'))).isSymbolicLink(), false);
    assert.deepEqual(dims(await readFile(join(sb.dir, 'tiktok', 'lamina-01.png'))), [1080, 1920]);
    assert.ok((await readdir(sb.dir)).every((f) => !f.endsWith('.tmp')), 'no quedan temporales');
    assert.ok((await readdir(join(sb.dir, 'tiktok'))).every((f) => !f.endsWith('.tmp')));
  } finally {
    await sb.cleanup();
  }
});

test('más de 30 láminas: error con el id y nada se baja', async () => {
  const sb = await sandbox();
  try {
    const laminas = Array.from({ length: 31 }, (_, i) => ({ n: i + 1, rol: 'r', texto: 't', imagenes: { instagram: `https://img-b.example.test/${i}-ig.png` } }));
    const { fetch, imageCalls } = withImages(ok as typeof globalThis.fetch);
    await assert.rejects(downloadCarousel(view({ laminas }), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes(JOB_ID));
    assert.equal(imageCalls.length, 0);
    assert.equal(await exists(sb.dir), false);
  } finally {
    await sb.cleanup();
  }
});

test('treinta láminas sí se aceptan', async () => {
  const sb = await sandbox();
  try {
    const laminas = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, rol: 'r', texto: 't', imagenes: { instagram: `https://img-b.example.test/${i}-ig.png` } }));
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    assert.equal((await downloadCarousel(view({ laminas }), sb.dir, { fetch })).files.length, 31);
  } finally {
    await sb.cleanup();
  }
});

test('si falla la primera imagen, el mensaje dice dónde quedó el caption ya guardado', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch, { image: () => new Response('x', { status: 500 }) });
    await assert.rejects(downloadCarousel(view(), sb.dir, { fetch }), (e: unknown) => e instanceof CliError && e.message.includes(`quedó en ${sb.dir}`));
    assert.equal(await exists(join(sb.dir, 'caption.txt')), true);
  } finally {
    await sb.cleanup();
  }
});

test('caption.txt: sin controles, de dirección ni ancho cero; conserva los saltos de línea', async () => {
  const sb = await sandbox();
  try {
    const { fetch } = withImages(ok as typeof globalThis.fetch);
    await downloadCarousel(view({ caption: 'Hola\u001b[31m\u202E mundo\nsegunda\u200B línea', hashtags: ['#a\u202E', '#b\n#c'] }), sb.dir, { fetch });
    assert.equal(await readFile(join(sb.dir, 'caption.txt'), 'utf8'), 'Hola[31m mundo\nsegunda línea\n\n#a #b #c\n');
  } finally {
    await sb.cleanup();
  }
});
