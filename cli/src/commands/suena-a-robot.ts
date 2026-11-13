import { parseArgs } from '../args.js';
import { UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import type { Ctx } from '../main.js';
import { printJson, renderSuena, type SuenaResponse } from '../output.js';

// Solo protege la memoria: el tope real de caracteres es del servidor y su
// mensaje es el que se muestra cuando el texto no cabe.
const MAX_STDIN_BYTES = 1024 * 1024;
// La reescritura espera a un modelo hasta 45 s; el plazo normal la cortaría.
const REWRITE_TIMEOUT_MS = 90_000;

export async function runSuenaARobot(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;
  const args = parseArgs(ctx.argv, commandSpec('suena-a-robot').flags);
  const { positionals } = args;

  // stdin se lee SOLO si no hay texto en la línea de comandos. Los arneses de
  // agentes (Claude Code y similares) dejan stdin abierto y sin terminal: leerlo
  // "por si acaso" cuando ya hay texto colgaría el comando para siempre.
  let text: string;
  if (positionals.length === 0 || (positionals.length === 1 && positionals[0] === '-')) {
    if (deps.stdinIsTTY) {
      throw new UsageError(
        'Falta el texto. Pásalo entre comillas o por una tubería, por ejemplo:\n' +
          '  echo "Texto que quieres revisar" | npx contentleader suena-a-robot',
      );
    }
    // `echo` y los editores agregan un salto de línea final que no es parte del
    // texto; los de en medio sí se conservan.
    text = (await deps.readStdin(MAX_STDIN_BYTES)).replace(/(\r?\n)+$/, '');
  } else {
    text = positionals.join(' ');
  }
  if (!text.trim()) {
    throw new UsageError('El texto está vacío. Pásalo entre comillas o por una tubería.');
  }

  const reescribir = args.booleans.reescribir === true;
  // El texto va completo y sin recortar (los rangos de la respuesta apuntan a
  // él), y el canal tal como se escribió: el servidor lo normaliza y valida.
  const body: Record<string, unknown> = { text, reescribir };
  if (args.strings.canal !== undefined) body.canal = args.strings.canal;

  const res = await client.request<SuenaResponse>('POST', '/suena-a-robot', {
    body,
    timeoutMs: reescribir ? REWRITE_TIMEOUT_MS : undefined,
  });

  // Salida 0 sea cual sea el veredicto: el comando salió bien. Quien decide
  // algo con el veredicto en un script usa --json.
  if (ctx.json) printJson(deps, res);
  else deps.stdout.write(renderSuena(res));
  return 0;
}
