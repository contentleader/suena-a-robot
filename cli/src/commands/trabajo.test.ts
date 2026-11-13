import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHandlers, main } from '../main.js';
import { access, readdir } from 'node:fs/promises';
import { carruselListo, fakeKey, generarListo, JOB_ID, jobView, jsonResponse, memoryDeps, pngResponseFor, scriptedFetch, withImages } from '../test-support.js';

type Reply = Response | (() => Response);

async function setup(get: Reply[]) {
  const root = await mkdtemp(join(tmpdir(), 'cl-trabajo-'));
  const m = memoryDeps({
    env: { XDG_CONFIG_HOME: root, CONTENTLEADER_API_KEY: fakeKey('FROMENV00001') },
    homedir: () => root,
  });
  const api = scriptedFetch({ get });
  const routed = withImages(api.fetch);
  m.deps.fetch = routed.fetch;
  return {
    ...m,
    root,
    imageCalls: routed.imageCalls,
    calls: api.calls,
    run: (...argv: string[]) => main(['trabajo', ...argv], m.deps, defaultHandlers),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test('trabajo sin id o con dos: error de uso, sin petición', async () => {
  const s = await setup([() => jsonResponse(200, generarListo())]);
  try {
    assert.equal(await s.run(), 2);
    assert.equal(await s.run('a', 'b'), 2);
    assert.equal(s.calls.length, 0);
  } finally {
    await s.cleanup();
  }
});

test("trabajo 'a/../marcas' pide /trabajos/a%2F..%2Fmarcas", async () => {
  const s = await setup([() => jsonResponse(404, { error: { code: 'not_found', message: 'No encontramos ese trabajo.' } })]);
  try {
    assert.equal(await s.run('a/../marcas'), 1);
    assert.equal(s.calls.length, 1);
    assert.ok(s.calls[0].url.endsWith('/v1/trabajos/a%2F..%2Fmarcas'));
    assert.equal(s.calls[0].method, 'GET');
    assert.match(s.err(), /No encontramos ese trabajo/);
  } finally {
    await s.cleanup();
  }
});

test('trabajo con generar listo: canal, texto, tics, imagen y fuentes; salida 0', async () => {
  const s = await setup([() => jsonResponse(200, generarListo())]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.match(s.out(), /── linkedin ──/);
    assert.match(s.out(), /El cierre fiscal no tiene por qué ser una carrera contra el reloj\./);
    assert.match(s.out(), /Tics restantes: 0/);
    assert.match(s.out(), /Imágenes: https:\/\/img\.example\.test\/sign\/pieza\.png\?token=abc \(válida 1 hora\)/);
    assert.match(s.out(), /Fuentes:\n- El 31 de marzo vence la declaración anual\. \(https:\/\/www\.sat\.gob\.mx\/ejemplo\)/);
    assert.ok(s.out().endsWith(`Trabajo ${JOB_ID}\n`), 'cierra con el id: los enlaces duran 1 hora');
  } finally {
    await s.cleanup();
  }
});

test('generar listo con imágenes vacías: dice que todavía no hay y cómo volver a consultar', async () => {
  const body = generarListo();
  (body.piezas as Array<Record<string, unknown>>)[0].imagenes = [];
  (body.piezas as Array<Record<string, unknown>>)[0].fuentes = [];
  const s = await setup([() => jsonResponse(200, body)]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.ok(
      s.out().includes(`Imágenes: todavía no hay. Si tu plan las incluye, llegan después: vuelve a consultar con npx contentleader trabajo ${JOB_ID}`),
    );
    assert.ok(!s.out().includes('Fuentes:'), 'una sección vacía no se imprime');
  } finally {
    await s.cleanup();
  }
});

test('trabajo con carrusel listo: láminas, caption, hashtags, avisos, fuentes y un zip por plataforma', async () => {
  const s = await setup([() => jsonResponse(200, carruselListo())]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    const out = s.out();
    assert.match(out, /1\. gancho: Tu cierre fiscal no debería dar miedo/);
    assert.match(out, /2\. dato: El 31 de marzo vence la declaración anual/);
    assert.match(out, /Caption:\nTres hábitos para llegar tranquilo al cierre\./);
    assert.match(out, /Hashtags: #a #b\n/);
    assert.match(out, /Avisos:\nTu marca no tiene paleta de colores: usamos neutros\.\n/);
    assert.match(out, /Fuentes:\n- El 31 de marzo vence la declaración anual\. \(https:\/\/www\.sat\.gob\.mx\/ejemplo\)/);
    assert.match(out, /Zip tiktok: https:\/\/img-a\.example\.test\/z\/carrusel-tiktok\.zip\?token=z1\n/);
    assert.match(out, /Zip instagram: https:\/\/img-b\.example\.test\/z\/carrusel-instagram\.zip\?token=z2\n/);
    assert.match(out, /\(enlaces válidos 1 hora\)/);
  } finally {
    await s.cleanup();
  }
});

test('carrusel listo con secciones vacías: no imprime rótulos solos', async () => {
  const s = await setup([() => jsonResponse(200, carruselListo({ avisos: [], fuentes: [], zip: {}, hashtags: [] }))]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    for (const label of ['Avisos:', 'Fuentes:', 'Zip', 'Hashtags:', 'enlaces válidos']) {
      assert.ok(!s.out().includes(label), label);
    }
  } finally {
    await s.cleanup();
  }
});

test('trabajo fallido: el mensaje sale y la salida es 1', async () => {
  const mensaje = 'El carrusel falló. No se descontó de tu cuota; intenta de nuevo.';
  const s = await setup([() => jsonResponse(200, jobView('fallido', { mensaje }, 'carrusel'))]);
  try {
    assert.equal(await s.run(JOB_ID), 1);
    assert.ok((s.out() + s.err()).includes(mensaje));
  } finally {
    await s.cleanup();
  }
});

test('trabajo procesando: sugiere volver a consultar y sale 0, aunque el GET sea 200', async () => {
  const s = await setup([() => jsonResponse(200, jobView('procesando'))]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.ok(s.out().includes(`Trabajo ${JOB_ID}: procesando. Vuelve a consultar con: npx contentleader trabajo ${JOB_ID}`));
  } finally {
    await s.cleanup();
  }
});

test('trabajo --json: stdout es solo el JSON de la vista; un fallido también sale 1', async () => {
  const body = jobView('fallido', { mensaje: 'falló' });
  const s = await setup([() => jsonResponse(200, body)]);
  try {
    assert.equal(await s.run(JOB_ID, '--json'), 1);
    assert.deepEqual(JSON.parse(s.out()), body);
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('un tipo desconocido cae a JSON', async () => {
  const body = { ...jobView('listo'), tipo: 'video', algo: 1 };
  const s = await setup([() => jsonResponse(200, body)]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.deepEqual(JSON.parse(s.out()), body);
  } finally {
    await s.cleanup();
  }
});

test('el texto del servidor no pasa a la terminal con controles, ni las URLs', async () => {
  const body = generarListo();
  const pieza = (body.piezas as Array<Record<string, unknown>>)[0];
  pieza.canal = 'li\u001b[2Jnked‮in';
  pieza.texto = 'Hola\u001b[31m roja​⁦ fin';
  pieza.imagenes = ['https://img.example.test/a\u001b[2J.png'];
  pieza.fuentes = [{ hecho: 'dato‮', url: 'https://x.test/\u0007', fecha: null }];
  const s = await setup([() => jsonResponse(200, body)]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.ok(!/[\u001b\u0007​‮⁦]/.test(s.out()));
    assert.ok(!s.out().includes('img.example.test/a'), 'una URL con controles no se imprime cruda');
  } finally {
    await s.cleanup();
  }
});

test('el mensaje de un fallido y el estado de uno en curso también se sanean', async () => {
  const s = await setup([() => jsonResponse(200, jobView('fallido', { mensaje: 'mal\u001b[2J‮hecho' }))]);
  try {
    assert.equal(await s.run(JOB_ID), 1);
    assert.ok(!/[\u001b‮]/.test(s.out() + s.err()));
    assert.ok((s.out() + s.err()).includes('mal[2Jhecho'));
  } finally {
    await s.cleanup();
  }
});

test('trabajo con una vista que no es un trabajo: error legible', async () => {
  const s = await setup([() => jsonResponse(200, { hola: 1 })]);
  try {
    assert.equal(await s.run(JOB_ID), 1);
    assert.match(s.err(), /no pudimos leer/);
  } finally {
    await s.cleanup();
  }
});

test('un tipo desconocido escapa también las marcas de dirección en el JSON', async () => {
  const s = await setup([() => jsonResponse(200, { ...jobView('listo'), tipo: 'video', nota: 'a\u202Eb' })]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.ok(!s.out().includes('\u202e'));
    assert.equal(JSON.parse(s.out()).nota, 'a\u202Eb');
  } finally {
    await s.cleanup();
  }
});

const exists = (p: string) => access(p).then(() => true, () => false);

test('trabajo <id> --descargar con un carrusel listo: descarga con una sola petición GET y ninguna POST', async () => {
  const s = await setup([() => jsonResponse(200, carruselListo())]);
  const dir = join(s.root, 'salida');
  try {
    assert.equal(await s.run(JOB_ID, '--descargar', dir), 0);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].method, 'GET');
    assert.equal(s.calls.filter((c) => c.method === 'POST').length, 0);
    assert.deepEqual((await readdir(dir)).sort(), ['caption.txt', 'instagram', 'tiktok']);
    assert.match(s.out(), /1\. gancho: /);
    assert.ok(s.out().includes('tiktok/lamina-01.png'));
    for (const c of s.imageCalls) assert.equal((c.init as RequestInit).headers, undefined);
  } finally {
    await s.cleanup();
  }
});

test('trabajo --descargar con un trabajo de generar o en proceso: error y nada escrito', async () => {
  for (const body of [generarListo(), jobView('procesando', {}, 'carrusel'), jobView('en_cola', {}, 'carrusel')]) {
    const s = await setup([() => jsonResponse(200, body)]);
    const dir = join(s.root, 'salida');
    try {
      assert.equal(await s.run(JOB_ID, '--descargar', dir), 1);
      assert.ok(s.err().length > 0);
      assert.equal(s.imageCalls.length, 0);
      assert.equal(await exists(dir), false);
    } finally {
      await s.cleanup();
    }
  }
});

test('trabajo --descargar con un trabajo fallido: sale 1 con el mensaje y no escribe nada', async () => {
  const mensaje = 'El carrusel falló. No se descontó de tu cuota; intenta de nuevo.';
  const s = await setup([() => jsonResponse(200, jobView('fallido', { mensaje }, 'carrusel'))]);
  const dir = join(s.root, 'salida');
  try {
    assert.equal(await s.run(JOB_ID, '--descargar', dir), 1);
    assert.ok(s.err().includes(mensaje));
    assert.equal(await exists(dir), false);
  } finally {
    await s.cleanup();
  }
});

test('trabajo --descargar vacío es error de uso; con --json los archivos van a stderr', async () => {
  const s = await setup([() => jsonResponse(200, carruselListo())]);
  const dir = join(s.root, 'salida');
  try {
    assert.equal(await s.run(JOB_ID, '--descargar', ''), 2);
    assert.equal(s.calls.length, 0);
    assert.equal(await s.run(JOB_ID, '--descargar', dir, '--json'), 0);
    assert.deepEqual(JSON.parse(s.out()), carruselListo());
    assert.match(s.err(), /caption\.txt/);
  } finally {
    await s.cleanup();
  }
});

test('trabajo --descargar: si la bajada falla, el error dice cómo repetirla sin pedir otro carrusel', async () => {
  const s = await setup([() => jsonResponse(200, carruselListo())]);
  s.deps.fetch = withImages(scriptedFetch({ get: [() => jsonResponse(200, carruselListo())] }).fetch, {
    image: (url, n) => (n === 3 ? new Response('x', { status: 500 }) : pngResponseFor(url)),
  }).fetch;
  const dir = join(s.root, 'salida');
  try {
    assert.equal(await s.run(JOB_ID, '--descargar', dir), 1);
    assert.ok(s.err().includes('no gastaste otra generación'));
    assert.ok(s.err().includes(`npx contentleader trabajo ${JOB_ID} --descargar ${dir}`));
  } finally {
    await s.cleanup();
  }
});

test('carrusel listo: cierra con el id, y del zip solo salen las plataformas conocidas', async () => {
  const zip = { tiktok: 'https://img-a.example.test/z/a.zip', '../evil': 'https://evil.example.test/x.zip', instagram: 'https://img-b.example.test/z/b.zip' };
  const s = await setup([() => jsonResponse(200, carruselListo({ zip }))]);
  try {
    assert.equal(await s.run(JOB_ID), 0);
    assert.ok(s.out().endsWith(`Trabajo ${JOB_ID}\n`));
    assert.match(s.out(), /Zip tiktok: /);
    assert.match(s.out(), /Zip instagram: /);
    assert.ok(!s.out().includes('evil'));
  } finally {
    await s.cleanup();
  }
});

test('trabajo --descargar: el comando para retomar cita la carpeta con espacios', async () => {
  const s = await setup([() => jsonResponse(200, jobView('procesando', {}, 'carrusel'))]);
  const dir = join(s.root, 'mi carpeta');
  try {
    assert.equal(await s.run(JOB_ID, '--descargar', dir), 1);
    assert.ok(s.err().includes(`--descargar "${dir}"`), s.err());
  } finally {
    await s.cleanup();
  }
});
