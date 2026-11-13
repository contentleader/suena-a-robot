// Trabajos asíncronos: `generar` y `carrusel` devuelven un id y el resultado se
// lee después. Aquí vive todo lo que habla de esa espera.
//
// Lo delicado: cada petición que CREA un trabajo gasta una generación del
// plan, así que nada de este archivo crea trabajos; solo los lee. Esperar es
// repetir un GET, y un GET fallido se puede repetir sin costo.
import type { ApiClient } from './api-client.js';
import type { Deps } from './deps.js';
import { ApiError, CliError, NetworkError } from './errors.js';
import { oneLine } from './output.js';

export type JobState = 'en_cola' | 'procesando' | 'listo' | 'fallido';

export type JobView = {
  trabajo_id: string;
  tipo: 'generar' | 'carrusel';
  estado: JobState;
  consulta: string;
  creado: string;
  mensaje?: string;
  [resultado: string]: unknown;
};

const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_INTERVAL_MS = 3_000;
// Tres tropiezos seguidos se toleran (un 502 del proxy, un corte de red); el
// cuarto ya no es un tropiezo.
const MAX_TRANSIENT_FAILURES = 3;

export function isFinal(view: JobView): boolean {
  return view.estado === 'listo' || view.estado === 'fallido';
}

/**
 * Lo que llegó del servidor, comprobado lo mínimo para operar con ello. El
 * trabajo ya pudo estar cobrado, pero sin id no hay nada que consultar.
 */
export function asJobView(raw: unknown): JobView {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || typeof r.trabajo_id !== 'string' || !r.trabajo_id || typeof r.estado !== 'string') {
    throw new CliError('La API respondió algo que no pudimos leer.');
  }
  return r as JobView;
}

export async function fetchJob(client: ApiClient, id: string): Promise<JobView> {
  // El id se codifica: viene de una persona (trabajo <id>) o del servidor, y
  // un "/" o ".." no debe poder cambiar a qué ruta de la API pega la petición.
  return asJobView(await client.request<unknown>('GET', `/trabajos/${encodeURIComponent(id)}`));
}

function howToContinue(id: string): string {
  return `npx contentleader trabajo ${oneLine(id)}`;
}

export async function waitForJob(
  client: ApiClient,
  first: JobView,
  opts: {
    deps: Pick<Deps, 'sleep' | 'now'>;
    timeoutMs?: number;
    intervalMs?: number;
    onTick?: (view: JobView) => void;
  },
): Promise<JobView> {
  const { deps } = opts;
  const interval = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  const deadline = deps.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  // Siempre se sondea por el id, nunca por la `consulta` que manda el
  // servidor: una ruta o URL ajena no debe decidir adónde va la key.
  const id = first.trabajo_id;
  let view = first;
  let failures = 0;

  while (!isFinal(view)) {
    const remaining = deadline - deps.now();
    if (remaining <= 0) {
      throw new CliError(
        `El trabajo ${oneLine(id)} sigue en proceso y dejamos de esperar. Sigue su curso en el servidor: consúltalo con ${howToContinue(id)}`,
      );
    }
    // Nunca se duerme más allá del tope: el último sondeo cae justo en él.
    await deps.sleep(Math.min(interval, remaining));

    try {
      view = await fetchJob(client, id);
      failures = 0;
    } catch (e) {
      // Red y 5xx son transitorios; un 4xx (404, 401) no cambia por esperar.
      const transient = e instanceof NetworkError || (e instanceof ApiError && !(e.status >= 400 && e.status < 500));
      if (!transient) throw e;
      failures += 1;
      if (failures > MAX_TRANSIENT_FAILURES) {
        const why = e instanceof Error ? e.message : '';
        throw new CliError(`${why} El trabajo ${oneLine(id)} no se perdió: consúltalo con ${howToContinue(id)}`.trim());
      }
      continue;
    }
    opts.onTick?.(view);
  }
  return view;
}
