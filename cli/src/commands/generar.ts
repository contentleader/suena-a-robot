import { parseArgs } from '../args.js';
import { UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import { asJobView, isFinal, waitForJob } from '../jobs.js';
import type { Ctx } from '../main.js';
import { oneLine, printJson } from '../output.js';
import { reportJob } from './trabajo.js';

// El servidor espera a lo más 50 s aunque se pida 60; el plazo de la petición
// deja margen sobre eso para que no la corte un instante antes de contestar.
const WAIT_SECONDS = 60;
const WAIT_REQUEST_TIMEOUT_MS = 90_000;

// Se parte, recorta y pasa a minúsculas, como lo hace el servidor; cuáles
// canales existen y si hay repetidos lo decide él, para no duplicar su lista.
export function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x !== '');
}

export async function runGenerar(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;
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
  // `objetivo` no se manda: el servidor usa awareness.
  const body: Record<string, unknown> = { tema, canales, esperar: esperar ? WAIT_SECONDS : 0 };
  if (brand !== undefined) body.brand_id = brand.trim();

  // Esta petición gasta una generación: el cliente no la reintenta nunca.
  const created = asJobView(
    await client.request<unknown>('POST', '/generar', {
      body,
      ...(esperar ? { timeoutMs: WAIT_REQUEST_TIMEOUT_MS } : {}),
    }),
  );

  if (!esperar) {
    if (ctx.json) printJson(deps, created);
    else {
      const id = oneLine(created.trabajo_id);
      deps.stdout.write(`Trabajo creado: ${id} (${oneLine(created.estado)}).\nConsúltalo con: npx contentleader trabajo ${id}\n`);
    }
    return 0;
  }

  const final = isFinal(created)
    ? created
    : await waitForJob(client, created, {
        deps,
        // El progreso va a stderr y solo ante una terminal: en un arnés o con
        // la salida redirigida sería ruido.
        onTick: (v) => {
          if (deps.stderrIsTTY) deps.stderr.write(`… ${oneLine(v.estado)}\n`);
        },
      });
  return reportJob(ctx, final);
}
