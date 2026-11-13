import type { Deps } from './deps.js';
import { ApiError, NetworkError, UsageError } from './errors.js';

export const API_BASE = 'https://api.contentleader.ai/v1';

const DEFAULT_TIMEOUT_MS = 30_000;
export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// CONTENTLEADER_API_URL existe para desarrollar contra una API local. Aceptar
// cualquier host dejaría que una variable de entorno ajena (un .env copiado,
// un script de CI) desviara la key a un servidor que no es el nuestro, así
// que solo se admite loopback, sin credenciales embebidas en la URL.
export function resolveBaseUrl(env: Deps['env']): string {
  const raw = env.CONTENTLEADER_API_URL?.trim();
  if (!raw) return API_BASE;
  const reject = () => new UsageError('CONTENTLEADER_API_URL solo acepta localhost (es para desarrollo).');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw reject();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw reject();
  if (url.username || url.password) throw reject();
  if (!LOCAL_HOSTS.has(url.hostname)) throw reject();
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

export type ApiClient = {
  request<T>(
    method: 'GET' | 'POST',
    path: string,
    opts?: { body?: unknown; sendKey?: boolean; timeoutMs?: number },
  ): Promise<T>;
  hasKey(): Promise<boolean>;
};

export function createApiClient(opts: {
  baseUrl: string;
  fetch: typeof fetch;
  getKey: () => Promise<string | null>;
  version: string;
  timeoutMs?: number;
}): ApiClient {
  const readKey = async (): Promise<string | null> => (await opts.getKey())?.trim() || null;

  return {
    hasKey: async () => (await readKey()) !== null,

    async request<T>(
      method: 'GET' | 'POST',
      path: string,
      req: { body?: unknown; sendKey?: boolean; timeoutMs?: number } = {},
    ): Promise<T> {
      const key = req.sendKey === false ? null : await readKey();
      const timeoutMs = req.timeoutMs ?? opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const headers: Record<string, string> = {
        'X-CL-Client': 'cli',
        Accept: 'application/json',
        'User-Agent': `contentleader-cli/${opts.version} node/${process.versions.node}`,
      };
      // El servidor exige este tipo de contenido en todo POST, hasta sin
      // cuerpo, y lo comprueba antes que la key: sin él contesta 400.
      if (method === 'POST') headers['Content-Type'] = 'application/json';
      // Solo con una key real: un "Bearer " vacío cuenta como credencial
      // inválida y daría 401 hasta en las rutas que funcionan sin key.
      if (key) headers.Authorization = `Bearer ${key}`;

      // El plazo puede vencer en cualquiera de las dos esperas: al recibir los
      // encabezados o al leer el cuerpo. En las llamadas lentas, decir "no
      // pudimos conectar" invita a repetir una petición que gasta cuota.
      const failure = (e: unknown): NetworkError => {
        // Nunca se propaga el error original: su texto puede traer la URL o
        // cabeceras, y la key viaja en una.
        const name = e instanceof Error ? e.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
          return new NetworkError(`La API tardó más de ${Math.round(timeoutMs / 1000)} s en responder.`);
        }
        return new NetworkError('No pudimos conectar con la API de contentleader. Revisa tu conexión e intenta de nuevo.');
      };

      let res: Response;
      try {
        res = await opts.fetch(`${opts.baseUrl}${path}`, {
          method,
          headers,
          body: method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined,
          // Una redirección podría llevar la petición (y la key) a otro host.
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw failure(e);
      }

      let text: string;
      try {
        text = await res.text();
      } catch (e) {
        throw failure(e);
      }
      const keySent = key !== null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }

      if (res.ok) {
        // Un proxy puede contestar 200 con HTML; el cuerpo no se imprime.
        if (parsed === undefined) {
          throw new ApiError('internal', 'La API respondió algo que no pudimos leer.', { status: res.status, keySent });
        }
        return parsed as T;
      }

      const envelope = (parsed as { error?: { code?: unknown; message?: unknown; signup_url?: unknown } } | undefined)?.error;
      if (envelope && typeof envelope === 'object' && typeof envelope.code === 'string' && typeof envelope.message === 'string') {
        // Retry-After es un entero de segundos; cualquier otra cosa se ignora.
        const retry = res.headers.get('Retry-After');
        const retryAfterSeconds = retry && /^\d+$/.test(retry) && Number(retry) > 0 ? Number(retry) : undefined;
        throw new ApiError(envelope.code, envelope.message, {
          status: res.status,
          signupUrl: typeof envelope.signup_url === 'string' ? envelope.signup_url : undefined,
          retryAfterSeconds,
          keySent,
          hadEnvelope: true,
        });
      }
      throw new ApiError('internal', `La API respondió HTTP ${res.status}.`, { status: res.status, keySent });
    },
  };
}
