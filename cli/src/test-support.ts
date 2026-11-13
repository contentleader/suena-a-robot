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

export const JOB_ID = '9b8a7c6d-1234-4abc-8def-0123456789ab';

/** Vista de trabajo como la contesta el servidor; `extra` pisa o agrega campos. */
export function jobView(
  estado: 'en_cola' | 'procesando' | 'listo' | 'fallido',
  extra: Record<string, unknown> = {},
  tipo: 'generar' | 'carrusel' = 'generar',
): Record<string, unknown> {
  return {
    trabajo_id: JOB_ID,
    tipo,
    estado,
    consulta: `/v1/trabajos/${JOB_ID}`,
    creado: '2026-11-13T18:03:11.482Z',
    ...extra,
  };
}

export function generarListo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return jobView('listo', {
    piezas: [
      {
        canal: 'linkedin',
        texto: 'El cierre fiscal no tiene por qué ser una carrera contra el reloj.',
        tics_final: 0,
        imagenes: ['https://img.example.test/sign/pieza.png?token=abc'],
        fuentes: [{ hecho: 'El 31 de marzo vence la declaración anual.', url: 'https://www.sat.gob.mx/ejemplo', fecha: '2026-03-31' }],
      },
    ],
    ...extra,
  });
}

export function carruselListo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return jobView(
    'listo',
    {
      laminas: [
        {
          n: 1,
          rol: 'gancho',
          texto: 'Tu cierre fiscal no debería dar miedo',
          imagenes: { tiktok: 'https://img-a.example.test/1-tiktok.png?token=t1', instagram: 'https://img-b.example.test/1-ig.png?token=i1' },
        },
        {
          n: 2,
          rol: 'dato',
          texto: 'El 31 de marzo vence la declaración anual',
          imagenes: { tiktok: 'https://img-a.example.test/2-tiktok.png?token=t2', instagram: 'https://img-b.example.test/2-ig.png?token=i2' },
        },
      ],
      caption: 'Tres hábitos para llegar tranquilo al cierre.',
      hashtags: ['#a', '#b'],
      zip: { tiktok: 'https://img-a.example.test/z/carrusel-tiktok.zip?token=z1', instagram: 'https://img-b.example.test/z/carrusel-instagram.zip?token=z2' },
      avisos: ['Tu marca no tiene paleta de colores: usamos neutros.'],
      fuentes: [{ hecho: 'El 31 de marzo vence la declaración anual.', url: 'https://www.sat.gob.mx/ejemplo', fecha: null }],
      ...extra,
    },
    'carrusel',
  );
}

export type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };
type Reply = Response | (() => Response);

/**
 * `fetch` de mentira para la API: las respuestas de cada método se entregan en
 * orden y la última se repite, así un sondeo "que nunca termina" se escribe
 * con una sola respuesta. Un `Response` solo se lee una vez, por eso se
 * aceptan también funciones que lo fabrican en cada petición.
 */
export function scriptedFetch(script: { post?: Reply[]; get?: Reply[] }): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const next: Record<string, number> = { POST: 0, GET: 0 };
  const impl = (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const method = String(init?.method ?? 'GET');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), method, headers, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const replies = (method === 'POST' ? script.post : script.get) ?? [];
    if (replies.length === 0) return Promise.reject(new Error(`sin respuesta simulada para ${method} ${String(url)}`));
    const reply = replies[Math.min(next[method]++, replies.length - 1)];
    return Promise.resolve(typeof reply === 'function' ? reply() : reply);
  };
  return { fetch: impl as typeof fetch, calls };
}
