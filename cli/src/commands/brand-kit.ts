import { parseArgs } from '../args.js';
import { ApiError, CliError, NetworkError, UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import type { Ctx } from '../main.js';
import { printJson, renderBrandKit, type PublicBrandKit } from '../output.js';

// Leer el sitio y pasarlo por un modelo puede tomar hasta ~50 s; el plazo
// normal de 30 s cortaría una petición que sí iba a terminar.
const READ_TIMEOUT_MS = 90_000;

// Con --guardar, una falla sin respuesta de la API (corte, plazo, una página
// del proxy) no dice si la marca alcanzó a guardarse. "Intenta de nuevo"
// podría dejar la marca dos veces o toparse con el límite de marcas del plan.
const NOT_SURE_SAVED = 'No sabemos si tu marca se alcanzó a guardar. Antes de repetir, revisa con: npx contentleader marcas';

export async function runBrandKit(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;
  const args = parseArgs(ctx.argv, commandSpec('brand-kit').flags);
  if (args.positionals.length !== 1) {
    throw new UsageError('Falta la dirección del sitio (una sola). Por ejemplo:\n  npx contentleader brand-kit https://tusitio.mx');
  }

  // Línea de progreso solo para una persona frente a una terminal: con --json
  // o en un arnés (stderr sin terminal) no se escribe nada extra.
  if (deps.stderrIsTTY && !ctx.json) deps.stderr.write('Leyendo el sitio… puede tardar hasta un minuto.\n');

  // La URL va tal cual: el servidor la normaliza y es quien aplica la
  // protección contra direcciones privadas (SSRF); duplicarlo aquí solo
  // sembraría reglas que se desincronizan.
  const guardar = args.booleans.guardar === true;
  let kit: PublicBrandKit;
  try {
    kit = await client.request<PublicBrandKit>('POST', '/brand-kit-desde-url', {
      body: { url: args.positionals[0], guardar },
      timeoutMs: READ_TIMEOUT_MS,
    });
  } catch (e) {
    if (guardar && (e instanceof NetworkError || (e instanceof ApiError && !e.hadEnvelope))) {
      throw new CliError(NOT_SURE_SAVED);
    }
    throw e;
  }

  if (ctx.json) printJson(deps, kit);
  else deps.stdout.write(renderBrandKit(kit));
  return 0;
}
