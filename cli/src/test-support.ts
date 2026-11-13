// Dobles de prueba compartidos. Se excluye del paquete publicado (ver "files"
// en package.json): nada de aquí debe llegar a quien instala el CLI.
import type { Deps } from './deps.js';

/**
 * Prefijo de las keys + sufijo, armado por partes: el chequeo de higiene del
 * repo busca keys con forma real en cualquier archivo, y una de mentira
 * escrita completa lo dispararía.
 */
export function fakeKey(suffix: string): string {
  return ['cl', 'live', suffix].join('_');
}

export function memoryDeps(overrides: Partial<Deps> = {}): {
  deps: Deps;
  out: () => string;
  err: () => string;
  opened: string[];
} {
  let stdout = '';
  let stderr = '';
  const opened: string[] = [];
  let clock = 1_700_000_000_000;
  const deps: Deps = {
    env: {},
    stdout: { write: (s) => void (stdout += s) },
    stderr: { write: (s) => void (stderr += s) },
    stdinIsTTY: true,
    stderrIsTTY: false,
    readStdin: () => Promise.resolve(''),
    fetch: () => Promise.reject(new Error('fetch no está simulado en esta prueba')),
    // Sin espera real, pero el reloj avanza lo que se pidió dormir para que
    // los plazos de las pruebas se cumplan igual que en producción.
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
    openBrowser: (url) => {
      opened.push(url);
      return Promise.resolve();
    },
    hostname: () => 'equipo-de-prueba',
    platform: 'linux',
    homedir: () => '/tmp/contentleader-sin-home',
    version: '0.1.0',
    ...overrides,
  };
  return { deps, out: () => stdout, err: () => stderr, opened };
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
