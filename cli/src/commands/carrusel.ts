import { parseArgs } from '../args.js';
import { CliError, NetworkError, UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import { asJobView, isFinal, waitForJob } from '../jobs.js';
import type { Ctx } from '../main.js';
import { oneLine } from '../output.js';
import { splitList } from './generar.js';
import { downloadAndReport, reportCreated, reportJob } from './trabajo.js';

// Igual que generar: el servidor espera a lo más 50 s por petición.
const WAIT_SECONDS = 60;
const WAIT_REQUEST_TIMEOUT_MS = 90_000;
// Un carrusel tarda minutos (~2), más que un texto.
const WAIT_TOTAL_MS = 600_000;

export async function runCarrusel(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;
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
  const body: Record<string, unknown> = { tema, esperar: dir === undefined ? 0 : WAIT_SECONDS };
  if (args.strings.plataformas !== undefined) {
    const plataformas = splitList(args.strings.plataformas);
    if (plataformas.length === 0) throw new UsageError('--plataformas necesita al menos una: tiktok, instagram.');
    body.plataformas = plataformas;
  }
  if (brand !== undefined) body.brand_id = brand.trim();

  // Esta petición gasta una generación: el cliente no la reintenta nunca.
  const created = asJobView(
    await client.request<unknown>('POST', '/carrusel', {
      body,
      ...(dir !== undefined ? { timeoutMs: WAIT_REQUEST_TIMEOUT_MS } : {}),
    }),
  );

  if (dir === undefined) {
    reportCreated(ctx, created, `Cuando esté listo, bájalo con: npx contentleader trabajo ${oneLine(created.trabajo_id)} --descargar ./carrusel\n`);
    return 0;
  }

  let final = created;
  if (!isFinal(created)) {
    try {
      final = await waitForJob(client, created, {
        deps,
        timeoutMs: WAIT_TOTAL_MS,
        onTick: (v) => {
          if (deps.stderrIsTTY) deps.stderr.write(`… ${oneLine(v.estado)}\n`);
        },
      });
    } catch (e) {
      // Un plazo agotado o una red caída no pierden el carrusel: sigue en el
      // servidor, y la persona necesita el comando exacto para bajarlo.
      if (e instanceof CliError && !(e instanceof NetworkError)) {
        throw new CliError(`${e.message} Cuando termine, bájalo con: npx contentleader trabajo ${oneLine(created.trabajo_id)} --descargar ${oneLine(dir)}`);
      }
      throw e;
    }
  }
  if (final.estado === 'fallido') return reportJob(ctx, final);
  return downloadAndReport(ctx, final, dir);
}
