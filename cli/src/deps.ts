import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { UsageError } from './errors.js';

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
    if (size > maxBytes) throw new UsageError('El texto que llegó por stdin es demasiado grande.');
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function openBrowser(url: string): Promise<void> {
  const [cmd, args]: [string, string[]] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];
  return new Promise((resolve, reject) => {
    // Sin shell: la URL viaja como argumento, nunca interpolada en un comando.
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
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
    openBrowser,
    hostname: () => hostname(),
    platform: process.platform,
    homedir: () => homedir(),
    version: pkg.version,
  };
}
