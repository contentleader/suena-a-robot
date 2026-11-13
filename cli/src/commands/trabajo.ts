import { parseArgs } from '../args.js';
import { resolve } from 'node:path';
import { LOCAL_HOSTS } from '../api-client.js';
import { ApiError, CliError, UsageError } from '../errors.js';
import { downloadCarousel, isCarouselView, quote } from '../download.js';
import { commandSpec } from '../help.js';
import { fetchJob, isFinal, JobWaitError, waitForJob, type JobView } from '../jobs.js';
import type { Ctx } from '../main.js';
import { oneLine, printJson, renderJob } from '../output.js';

/**
 * Muestra un trabajo ya leído y devuelve el código de salida: 1 si falló, 0 en
 * cualquier otro caso (uno en proceso no es un error, solo no está listo).
 * La comparten `trabajo` y `generar --esperar`.
 */
export function reportJob(ctx: Ctx, view: JobView): number {
  const failed = view.estado === 'fallido';
  if (ctx.json) printJson(ctx.deps, view);
  // El motivo de un fallo es un error: va a stderr y stdout queda limpio.
  else if (failed) ctx.deps.stderr.write(renderJob(view));
  else ctx.deps.stdout.write(renderJob(view));
  return failed ? 1 : 0;
}

/** `trabajo creado` para generar y carrusel sin espera: el id y cómo seguirlo. */
export function reportCreated(ctx: Ctx, view: JobView, extra?: string): void {
  if (ctx.json) {
    printJson(ctx.deps, view);
    return;
  }
  const id = oneLine(view.trabajo_id);
  ctx.deps.stdout.write(
    `Trabajo creado: ${id} (${oneLine(view.estado)}).\nConsúltalo con: npx contentleader trabajo ${id}\n${extra ?? ''}`,
  );
}

/** El comando para retomar un trabajo; con `dir`, el que además baja el carrusel. */
export function resumeCommand(id: string, dir?: string): string {
  return `npx contentleader trabajo ${oneLine(id)}${dir === undefined ? '' : ` --descargar ${quote(dir)}`}`;
}

/**
 * Espera un trabajo recién creado. Antes de esperar escribe el id en stderr
 * (siempre, con o sin terminal y con o sin --json): la generación ya se
 * gastó, y si el proceso muere en la espera —Ctrl-C, el tope de tiempo de un
 * arnés— el id es lo único que evita pedir otra. Cualquier fallo de la espera
 * sale con el id y el comando para retomar.
 */
export async function waitForCreated(ctx: Ctx, created: JobView, dir?: string): Promise<JobView> {
  if (isFinal(created)) return created;
  const { deps, client } = ctx;
  const id = oneLine(created.trabajo_id);
  const resume = resumeCommand(id, dir);
  deps.stderr.write(`Trabajo ${id} creado. Si esta espera se interrumpe, no pidas otro: ${resume}\n`);
  try {
    return await waitForJob(client, created, {
      deps,
      // Un carrusel tarda minutos; un texto, segundos. Diez minutos cubren ambos.
      timeoutMs: 600_000,
      // El progreso solo ante una terminal: en un arnés sería ruido.
      onTick: (v) => {
        if (deps.stderrIsTTY) deps.stderr.write(`… ${oneLine(v.estado)}\n`);
      },
    });
  } catch (e) {
    if (e instanceof JobWaitError) {
      // Un carrusel se retoma con el comando que además descarga.
      if (dir !== undefined) throw new CliError(`${e.headline} Retómalo con: ${resume}`);
      throw e;
    }
    // Un 404 dice que el servidor no conoce ese id: afirmar que "sigue su
    // curso" sería falso. Se da el mensaje de la API, el id y cómo consultarlo.
    if (e instanceof ApiError && e.status === 404) {
      throw new CliError(`${e.message} Trabajo ${id}. Consúltalo con: ${resume}`);
    }
    if (e instanceof CliError || e instanceof ApiError) {
      throw new CliError(`${e.message} El trabajo ${id} sigue su curso: retómalo con: ${resume}`);
    }
    throw e;
  }
}

// Solo con una API local (desarrollo) las imágenes pueden venir por http de
// loopback; contra la API real, https o nada.
function apiIsLoopback(baseUrl: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Baja un carrusel listo y lo muestra. Con --json stdout es solo el JSON del
 * trabajo y todo lo demás (archivos, avisos) va a stderr.
 */
export async function downloadAndReport(ctx: Ctx, view: JobView, dir: string): Promise<number> {
  const { deps } = ctx;
  if (!isCarouselView(view)) {
    throw new CliError(
      `El trabajo ${oneLine(view.trabajo_id)} terminó pero no trae las láminas del carrusel. Consúltalo con: npx contentleader trabajo ${oneLine(view.trabajo_id)}`,
    );
  }
  const { files, missing } = await downloadCarousel(view, dir, deps, { allowLoopbackHttp: apiIsLoopback(ctx.baseUrl) });
  const note = ctx.json ? deps.stderr : deps.stdout;
  if (ctx.json) printJson(deps, view);
  else deps.stdout.write(renderJob(view));
  if (missing.length > 0) note.write(`${ctx.json ? '' : '\n'}${missing.join('\n')}\n`);
  note.write(`${ctx.json ? '' : '\n'}Archivos guardados en ${oneLine(resolve(dir))}:\n${files.map((f) => `  ${f}\n`).join('')}`);
  return 0;
}

export async function runTrabajo(ctx: Ctx): Promise<number> {
  const args = parseArgs(ctx.argv, commandSpec('trabajo').flags);
  if (args.positionals.length !== 1 || args.positionals[0].trim() === '') {
    throw new UsageError('Falta el id del trabajo (uno solo). Por ejemplo:\n  npx contentleader trabajo 9b8a7c6d-1234-4abc-8def-0123456789ab');
  }
  const dir = args.strings.descargar;
  if (dir !== undefined && dir.trim() === '') throw new UsageError('--descargar necesita la carpeta donde guardar las imágenes. Por ejemplo: --descargar ./carrusel');

  const view = await fetchJob(ctx.client, args.positionals[0].trim());
  if (dir === undefined) return reportJob(ctx, view);

  // Descargar no crea nada: solo lee un trabajo que ya existe. Si no es un
  // carrusel listo no hay qué bajar, y no se escribe nada.
  const id = oneLine(view.trabajo_id);
  if (view.estado === 'fallido') return reportJob(ctx, view);
  if (view.tipo !== 'carrusel') {
    throw new CliError(`El trabajo ${id} es de tipo ${oneLine(view.tipo)}: --descargar solo aplica a carruseles.`);
  }
  if (view.estado !== 'listo') {
    throw new CliError(
      `El carrusel ${id} todavía no está listo (${oneLine(view.estado)}). Cuando termine, bájalo con: ${resumeCommand(id, dir)}`,
    );
  }
  return downloadAndReport(ctx, view, dir);
}
