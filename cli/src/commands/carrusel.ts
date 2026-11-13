import { parseArgs } from '../args.js';
import { UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import { createJob } from '../jobs.js';
import type { Ctx } from '../main.js';
import { splitList } from './generar.js';
import { downloadAndReport, reportCreated, reportJob, resumeCommand, waitForCreated } from './trabajo.js';

export async function runCarrusel(ctx: Ctx): Promise<number> {
  const { client } = ctx;
  const args = parseArgs(ctx.argv, commandSpec('carrusel').flags);
  if (args.positionals.length > 0) {
    throw new UsageError('carrusel no recibe argumentos sueltos: usa --tema. Si el tema lleva espacios, ponlo entre comillas.');
  }
  const tema = args.strings.tema;
  if (tema === undefined || tema.trim() === '') throw new UsageError('Falta --tema. Por ejemplo: --tema "5 errores al fijar precios"');
  const brand = args.strings.brand;
  if (brand !== undefined && brand.trim() === '') throw new UsageError('--brand necesita el id de una marca (mira `marcas`).');
  const dir = args.strings.descargar;
  if (dir !== undefined && dir.trim() === '') throw new UsageError('--descargar necesita la carpeta donde guardar las imágenes. Por ejemplo: --descargar ./carrusel');

  // El cuerpo es estricto en el servidor: una llave de más es un 400. Solo
  // viajan estas cuatro, y las opcionales únicamente si se pidieron.
  const body: Record<string, unknown> = { tema };
  if (args.strings.plataformas !== undefined) {
    const plataformas = splitList(args.strings.plataformas);
    if (plataformas.length === 0) throw new UsageError('--plataformas necesita al menos una: tiktok, instagram.');
    body.plataformas = plataformas;
  }
  if (brand !== undefined) body.brand_id = brand.trim();

  // Esta petición gasta una generación: el cliente no la reintenta nunca.
  const created = await createJob(client, 'carrusel', body);

  if (dir === undefined) {
    reportCreated(ctx, created, `Cuando esté listo, bájalo con: ${resumeCommand(created.trabajo_id, './carrusel')}\n`);
    return 0;
  }

  const final = await waitForCreated(ctx, created, dir);
  if (final.estado === 'fallido') return reportJob(ctx, final);
  return downloadAndReport(ctx, final, dir);
}
