import { parseArgs } from './args.js';
import type { Deps } from './deps.js';
import { CliError, UsageError } from './errors.js';
import { COMMANDS, renderCommandHelp, renderRootHelp, type CommandName } from './help.js';

export type Ctx = { deps: Deps; argv: string[] };
export type Handler = (ctx: Ctx) => Promise<number>;

// Un error inesperado puede traer la key en su texto (una URL con ?key=, una
// cabecera pegada por una librería): nunca se imprime sin pasar por aquí.
export function redact(text: string): string {
  return text.replace(/cl_live_[A-Za-z0-9_-]+/g, '[redacted]');
}

export async function main(
  argv: string[],
  deps: Deps,
  handlers: Partial<Record<CommandName, Handler>> = {},
): Promise<number> {
  const [first, ...rest] = argv;

  // La ayuda raíz y la versión se resuelven antes de despachar: no dependen
  // de que exista ningún comando.
  if (first === undefined || first === '--help' || first === '-h') {
    deps.stdout.write(renderRootHelp(deps.version));
    return 0;
  }
  if (first === '--version') {
    deps.stdout.write(`contentleader ${deps.version}\n`);
    return 0;
  }

  const spec = COMMANDS.find((c) => c.name === first);
  if (!spec) {
    deps.stderr.write(`Comando desconocido: ${first}\nPrueba: npx contentleader --help\n`);
    return 2;
  }

  try {
    // parseArgs ya ignora lo que viene después de "--": así
    // `suena-a-robot -- --help` es texto y no ayuda.
    if (parseArgs(rest, spec.flags).help) {
      deps.stdout.write(renderCommandHelp(spec));
      return 0;
    }
    const handler = handlers[spec.name];
    if (!handler) {
      deps.stderr.write(`Error: el comando ${spec.name} todavía no está disponible.\n`);
      return 1;
    }
    return await handler({ deps, argv: rest });
  } catch (e) {
    return reportError(e, spec.name, deps);
  }
}

function reportError(e: unknown, command: CommandName, deps: Deps): number {
  if (e instanceof UsageError) {
    deps.stderr.write(`Error: ${redact(e.message)}\nPrueba: npx contentleader ${command} --help\n`);
    return 2;
  }
  if (e instanceof CliError) {
    deps.stderr.write(`Error: ${redact(e.message)}\n`);
    return 1;
  }
  const message = e instanceof Error ? e.message : String(e);
  deps.stderr.write(`Error inesperado: ${redact(message)}\n`);
  // El stack solo con CONTENTLEADER_DEBUG: es ruido para quien usa el CLI,
  // pero útil al reportar un bug. También se redacta.
  if (deps.env.CONTENTLEADER_DEBUG && e instanceof Error && e.stack) {
    deps.stderr.write(`${redact(e.stack)}\n`);
  }
  return 1;
}
