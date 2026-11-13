import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { CliError } from './errors.js';

// Todo lo que toca el mundo exterior entra por aquí, para que las pruebas lo
// reemplacen sin red, sin terminal y sin el directorio real del usuario.
export type Deps = {
  env: Record<string, string | undefined>;
  stdout: { write(s: string): void };
  stderr: { write(s: string): void };
  stdinIsTTY: boolean;
  // Las líneas de progreso solo se escriben cuando stderr es una terminal.
  stderrIsTTY: boolean;
  readStdin(maxBytes: number): Promise<string>;
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
  openBrowser(url: string): Promise<void>;
  hostname(): string;
  platform: NodeJS.Platform;
  homedir(): string;
  version: string;
};

async function readStdin(maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    // Se corta apenas se rebasa el tope: no tiene caso leer un archivo enorme
    // completo para que la API lo rechace después.
    if (size > maxBytes) throw new CliError('El texto es demasiado largo para leerlo de la entrada estándar.');
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type SpawnLike = (
  cmd: string,
  args: string[],
  opts: { stdio: 'ignore'; detached: true },
) => {
  once(event: 'error' | 'spawn', cb: () => void): unknown;
  unref(): void;
};

// Abrir el navegador es una comodidad, nunca un requisito: la URL ya salió por
// pantalla, así que cualquier fallo aquí se traga en silencio.
export function createOpenBrowser(opts: {
  spawn: SpawnLike;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
}): (url: string) => Promise<void> {
  return async (url) => {
    // En CI o con la variable puesta no hay nadie frente a un navegador.
    if (opts.env.CI !== undefined || opts.env.CONTENTLEADER_NO_BROWSER !== undefined) return;
    // Solo https: la URL viene de la respuesta de un servidor, y un esquema
    // como javascript: o file: no debe llegar al abridor del sistema.
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:') return;

    // Nunca `cmd /c start`: la `&` de la URL sería inyección de comandos. Aquí
    // no hay shell y la URL viaja como un único argumento.
    const [cmd, args]: [string, string[]] =
      opts.platform === 'darwin'
        ? ['open', [parsed.href]]
        : opts.platform === 'win32'
          ? ['rundll32', ['url.dll,FileProtocolHandler', parsed.href]]
          : ['xdg-open', [parsed.href]];
    await new Promise<void>((resolve) => {
      try {
        const child = opts.spawn(cmd, args, { stdio: 'ignore', detached: true });
        // Un ENOENT (sin xdg-open, por ejemplo) llega como evento 'error'.
        child.once('error', () => resolve());
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      } catch {
        resolve();
      }
    });
  };
}

export function realDeps(): Deps {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return {
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
    stdinIsTTY: Boolean(process.stdin.isTTY),
    stderrIsTTY: Boolean(process.stderr.isTTY),
    readStdin,
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    openBrowser: createOpenBrowser({ spawn: spawn as SpawnLike, platform: process.platform, env: process.env }),
    hostname: () => hostname(),
    platform: process.platform,
    homedir: () => homedir(),
    version: pkg.version,
  };
}
