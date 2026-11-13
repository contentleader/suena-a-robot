import { parseArgs } from './args.js';
import type { Deps } from './deps.js';
import { createApiClient, resolveBaseUrl, type ApiClient } from './api-client.js';
import { runLogin } from './commands/login.js';
import { resolveApiKey } from './credentials.js';
import { ApiError, CliError, UsageError, redact } from './errors.js';
import { COMMANDS, renderCommandHelp, renderRootHelp, type CommandName } from './help.js';

export type Ctx = { deps: Deps; client: ApiClient; baseUrl: string; argv: string[] };
export type Handler = (ctx: Ctx) => Promise<number>;

// Los comandos reales; bin.ts los pasa a main. main no los tiene por omisión
// para que sus pruebas ejerciten el despacho sin tocar red ni disco.
export const defaultHandlers: Partial<Record<CommandName, Handler>> = { login: runLogin };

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
    deps.stderr.write(`Comando desconocido: ${redact(first)}\nPrueba: npx contentleader --help\n`);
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
    // Se resuelve aquí y no antes: la ayuda no debe fallar por una variable
    // de entorno mal puesta.
    const baseUrl = resolveBaseUrl(deps.env);
    const client = createApiClient({
      baseUrl,
      fetch: deps.fetch,
      getKey: () => resolveApiKey(deps),
      version: deps.version,
    });
    return await handler({ deps, client, baseUrl, argv: rest });
  } catch (e) {
    return reportError(e, spec.name, deps);
  }
}

function reportError(e: unknown, command: CommandName, deps: Deps): number {
  if (e instanceof UsageError) {
    deps.stderr.write(`Error: ${redact(e.message)}\nPrueba: npx contentleader ${command} --help\n`);
    return 2;
  }
  if (e instanceof ApiError) {
    deps.stderr.write(`Error: ${redact(e.message)}\n`);
    if (e.signupUrl) deps.stderr.write(`Crea tu cuenta o conecta tu key: ${redact(e.signupUrl)}\n`);
    if (e.code === 'unauthorized') {
      // Un 401 con key no siempre es una key mala: también ocurre cuando al
      // usuario le falta permiso, así que el consejo no lo afirma.
      deps.stderr.write(
        e.keySent
          ? 'Si tu key fue revocada o ya no sirve, crea otra con: npx contentleader login\n'
          : 'Conecta tu cuenta con: npx contentleader login\n',
      );
    }
    return 1;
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
