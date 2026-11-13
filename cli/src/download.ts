// Descarga de un carrusel listo: un PNG por lámina y plataforma, más el caption.
//
// Se bajan los PNG sueltos y no los zip porque lo que la persona sube a cada
// red es un PNG por lámina, y descomprimir un zip exigiría una dependencia o un
// lector propio. Los zip se siguen mostrando como enlaces para quien los
// prefiera.
//
// Los nombres de archivo salen de la posición de la lámina y de una lista fija
// de plataformas, jamás de la URL ni de una llave que mande el servidor: una
// respuesta alterada (o un sitio intermedio) no debe poder escribir fuera de la
// carpeta elegida ni pisar otro archivo.
//
// Lo delicado: el carrusel ya costó una generación cuando se llega aquí. Una
// descarga que falla (la URL caduca en 1 h, se corta la red) no debe dejar a
// la persona sin forma de recuperarlo, así que cada error dice cómo bajarlo de
// nuevo con `trabajo <id> --descargar`, sin pedir otro. Las URLs firmadas son
// de otro host que la API: se piden sin ninguna cabecera, y nunca con la key.
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LOCAL_HOSTS } from './api-client.js';
import type { Deps } from './deps.js';
import { CliError } from './errors.js';
import type { JobView } from './jobs.js';
import { block, oneLine } from './output.js';
import { PLATFORMS, type Platform } from './platforms.js';

export type CarouselView = JobView & {
  laminas: { n: number; rol: string; texto: string; imagenes: Partial<Record<'tiktok' | 'instagram', string>> }[];
  caption: string;
  hashtags: string[];
};

const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// El servicio entrega de 3 a 10 láminas; más de esto es una respuesta rara.
const MAX_LAMINAS = 30;

export function isCarouselView(view: JobView): view is CarouselView {
  return view.tipo === 'carrusel' && view.estado === 'listo' && Array.isArray(view.laminas);
}

type Item = { platform: Platform; file: string; url: string };

function isObject(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object';
}

// `n` se respeta solo si todas las láminas traen uno válido y distinto; con
// cualquier duda (falta, repetido, fuera de rango) se numera por posición, para
// que dos láminas nunca compartan archivo.
function numbering(laminas: Record<string, unknown>[]): number[] {
  const ns = laminas.map((l) => l.n);
  const valid = ns.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 99) && new Set(ns).size === ns.length;
  return valid ? (ns as number[]) : laminas.map((_, i) => i + 1);
}

export function quote(path: string): string {
  const clean = oneLine(path);
  return /^[\w@%+=:,./\\-]+$/.test(clean) ? clean : `"${clean.replace(/(["\\$`])/g, '\\$1')}"`;
}

export async function downloadCarousel(
  view: CarouselView,
  dir: string,
  deps: Pick<Deps, 'fetch'>,
  opts: { allowLoopbackHttp?: boolean } = {},
): Promise<{ files: string[]; missing: string[] }> {
  const id = oneLine(view.trabajo_id);
  const root = resolve(dir);
  const retry = `Bájalo de nuevo con: npx contentleader trabajo ${id} --descargar ${quote(dir)}`;
  const fail = (file: string, saved: number): CliError =>
    new CliError(
      `No pudimos bajar ${file}. El carrusel ya está hecho (trabajo ${id}); no gastaste otra generación. ` +
        (saved > 0 ? `Lo que ya se bajó quedó en ${oneLine(root)}. ` : '') +
        retry,
    );

  if (Array.isArray(view.laminas) && view.laminas.length > MAX_LAMINAS) {
    throw new CliError(
      `El carrusel (trabajo ${id}) trae ${view.laminas.length} láminas, más de las ${MAX_LAMINAS} que bajamos; no descargamos nada. Consúltalo con: npx contentleader trabajo ${id}`,
    );
  }

  // 1. Qué se va a bajar, solo con llaves de la lista fija.
  const laminas = (Array.isArray(view.laminas) ? view.laminas : []).filter(isObject);
  const numbers = numbering(laminas);
  const items: Item[] = [];
  const missing: string[] = [];
  const present = PLATFORMS.filter((p) =>
    laminas.some((l) => isObject(l.imagenes) && typeof l.imagenes[p] === 'string' && l.imagenes[p] !== ''),
  );
  const urlOf = (lamina: Record<string, unknown>, platform: Platform): string | undefined => {
    const url = isObject(lamina.imagenes) ? lamina.imagenes[platform] : undefined;
    return typeof url === 'string' && url !== '' ? url : undefined;
  };
  const nn = (i: number) => String(numbers[i]).padStart(2, '0');
  // Por plataforma: si algo falla a medias, lo ya bajado es una carpeta completa.
  for (const platform of present) {
    laminas.forEach((lamina, i) => {
      const url = urlOf(lamina, platform);
      if (url) items.push({ platform, file: `${platform}/lamina-${nn(i)}.png`, url });
    });
  }
  // Los avisos van por lámina, que es como los lee la persona.
  laminas.forEach((lamina, i) => {
    for (const platform of present) {
      if (!urlOf(lamina, platform)) missing.push(`Lámina ${numbers[i]}: sin imagen para ${platform}.`);
    }
  });
  if (items.length === 0) {
    throw new CliError(
      `El carrusel (trabajo ${id}) está listo pero no trae ninguna imagen para bajar. Consúltalo con: npx contentleader trabajo ${id}`,
    );
  }

  // 2. Todas las URLs se revisan antes de bajar nada: una mala no debe dejar
  // la carpeta a medias.
  const allowed = (raw: string): boolean => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return false;
    }
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    return opts.allowLoopbackHttp === true && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  };
  for (const item of items) if (!allowed(item.url)) throw fail(item.file, 0);

  // Una carpeta de plataforma que ya existe como enlace simbólico (o como
  // archivo) desviaría las escrituras fuera de la carpeta elegida: se
  // rechaza antes de escribir nada.
  for (const platform of present) {
    let info;
    try {
      info = await lstat(join(root, platform));
    } catch {
      continue; // no existe: se creará
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw fail(`${platform}/`, 0);
  }

  // 3. Carpeta y caption. El caption va primero: no depende de la red y es lo
  // único que la persona no puede recuperar de las imágenes.
  const files: string[] = [];
  // El archivo lo abrirá una persona (y quizá lo pegue en una terminal): sin
  // controles ni marcas de dirección, pero con los saltos de línea del caption.
  const caption = typeof view.caption === 'string' ? block(view.caption) : '';
  const hashtags = (Array.isArray(view.hashtags) ? view.hashtags : []).map(oneLine).filter((h) => h !== '').join(' ');
  try {
    await mkdir(root, { recursive: true });
    await writeAtomic(join(root, 'caption.txt'), Buffer.from(hashtags ? `${caption}\n\n${hashtags}\n` : `${caption}\n`));
  } catch {
    throw fail('caption.txt', 0);
  }
  files.push('caption.txt');

  // 4. Una a la vez: son pocos archivos, y en paralelo un fallo dejaría varias
  // descargas vivas sin dueño.
  for (const item of items) {
    // El caption ya escrito cuenta: el mensaje debe decir dónde quedó.
    const saved = files.length;
    let bytes: Buffer;
    try {
      // Sin cabeceras: es otro host que la API y la key no debe salir hacia allá.
      const res = await deps.fetch(item.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      // Tras una redirección también se exige el esquema permitido.
      if (res.status !== 200 || (res.url !== '' && !allowed(res.url))) throw new Error('estado o destino no válidos');
      bytes = await readCapped(res);
    } catch {
      // El error original no se propaga: su texto puede traer la URL firmada.
      throw fail(item.file, saved);
    }
    if (bytes.length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) throw fail(item.file, saved);
    try {
      await mkdir(join(root, item.platform), { recursive: true });
      await writeAtomic(join(root, item.file), bytes);
    } catch {
      throw fail(item.file, saved);
    }
    files.push(item.file);
  }
  return { files, missing };
}

// Se escribe a un temporal en la misma carpeta y se pone con rename: rename
// reemplaza un enlace simbólico en el destino en vez de seguirlo, y un corte a
// media escritura nunca deja un archivo a medias con el nombre final.
async function writeAtomic(path: string, data: Buffer): Promise<void> {
  const tmp = join(dirname(path), `.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, data, { flag: 'wx' });
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => undefined);
    throw e;
  }
}

// Se lee por trozos para cortar apenas se pasa el tope, en vez de traer a
// memoria un archivo enorme que luego se tiraría.
async function readCapped(res: Response): Promise<Buffer> {
  const declared = Number(res.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) throw new Error('demasiado grande');
  if (!res.body) {
    const all = Buffer.from(await res.arrayBuffer());
    if (all.length > MAX_FILE_BYTES) throw new Error('demasiado grande');
    return all;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('demasiado grande');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
