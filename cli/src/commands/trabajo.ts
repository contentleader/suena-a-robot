import { parseArgs } from '../args.js';
import { CliError, UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import { fetchJob, type JobView } from '../jobs.js';
import type { Ctx } from '../main.js';
import { printJson, renderJob } from '../output.js';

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

export async function runTrabajo(ctx: Ctx): Promise<number> {
  const args = parseArgs(ctx.argv, commandSpec('trabajo').flags);
  if (args.positionals.length !== 1 || args.positionals[0].trim() === '') {
    throw new UsageError('Falta el id del trabajo (uno solo). Por ejemplo:\n  npx contentleader trabajo 9b8a7c6d-1234-4abc-8def-0123456789ab');
  }
  if (args.strings.descargar !== undefined) throw new CliError('--descargar todavía no está disponible.');

  const view = await fetchJob(ctx.client, args.positionals[0].trim());
  return reportJob(ctx, view);
}
