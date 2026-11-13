import { parseArgs } from '../args.js';
import { UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import { createJob } from '../jobs.js';
import type { Ctx } from '../main.js';
import { reportCreated, reportJob, waitForCreated } from './trabajo.js';

// Se parte, recorta y pasa a minúsculas, como lo hace el servidor; cuáles
// canales existen y si hay repetidos lo decide él, para no duplicar su lista.
export function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x !== '');
}

export async function runGenerar(ctx: Ctx): Promise<number> {
  const { client } = ctx;
  const args = parseArgs(ctx.argv, commandSpec('generar').flags);
  if (args.positionals.length > 0) {
    throw new UsageError('generar no recibe argumentos sueltos: usa --tema y --canales. Si el tema lleva espacios, ponlo entre comillas.');
  }
  const tema = args.strings.tema;
  if (tema === undefined || tema.trim() === '') throw new UsageError('Falta --tema. Por ejemplo: --tema "Lanzamiento de otoño"');
  const canales = splitList(args.strings.canales ?? '');
  if (canales.length === 0) throw new UsageError('Falta --canales (por ejemplo: --canales instagram,linkedin).');
  const brand = args.strings.brand;
  if (brand !== undefined && brand.trim() === '') throw new UsageError('--brand necesita el id de una marca (mira `marcas`).');

  const esperar = args.booleans.esperar === true;
  // `objetivo` no se manda: el servidor usa awareness. createJob fija
  // `esperar: 0`: la espera la hace este cliente, mostrando el id antes.
  const body: Record<string, unknown> = { tema, canales };
  if (brand !== undefined) body.brand_id = brand.trim();

  // Esta petición gasta una generación: el cliente no la reintenta nunca.
  const created = await createJob(client, 'generar', body);
  if (!esperar) {
    reportCreated(ctx, created);
    return 0;
  }
  return reportJob(ctx, await waitForCreated(ctx, created));
}
