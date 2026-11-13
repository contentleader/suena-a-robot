// `contentleader login`: flujo de dispositivo. El CLI pide un código, la
// persona lo aprueba en la web con su sesión, y el CLI recibe la key y la
// guarda. La key nunca se imprime ni pasa por el portapapeles.
//
// Lo delicado: el servidor entrega la key UNA sola vez. Un segundo sondeo tras
// `aprobado` da 404, y si guardar falla la key ya existe en la cuenta sin que
// nadie la tenga. Por eso en cuanto llega se guarda, sin nada en medio, y no
// se sondea más.
import { credentialsPath, saveCredentials } from '../credentials.js';
import { ApiError, CliError, NetworkError, redact, registerSecret } from '../errors.js';
import type { Ctx } from '../main.js';

type CodeResponse = {
  codigo_usuario: string;
  codigo_dispositivo: string;
  url: string;
  intervalo: number;
  expira_en: number;
};

const AGAIN = 'Corre `npx contentleader login` otra vez.';
const KEY_MAY_EXIST =
  'Si alcanzaste a confirmar en el navegador, es posible que tu key sí se haya creado: revísala o revócala en https://contentleader.ai/agents y corre npx contentleader login otra vez.';
const MAX_TRANSIENT_FAILURES = 3;
// El servidor cuenta la vigencia desde que emite el código; el margen cubre la
// latencia de la respuesta y que un sondeo caiga justo en el borde.
const EXPIRY_GRACE_SECONDS = 5;
const DEFAULT_INTERVAL_SECONDS = 5;

// Texto que viene del servidor y se imprime en una terminal: sin caracteres
// de control, para que no pueda mover el cursor ni pintar secuencias de escape.
function stripControl(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

function clean(text: string): string {
  return redact(stripControl(text));
}

// Un intervalo absurdo (0, negativo, enorme) no debe volver el sondeo un
// martilleo ni una espera eterna: se acota. Lo que ni siquiera es un número
// finito no dice nada útil y cae al valor por omisión.
function safeInterval(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_INTERVAL_SECONDS;
  return Math.min(30, Math.max(1, value));
}

function parseCode(raw: unknown): CodeResponse {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (
    typeof r.codigo_usuario !== 'string' ||
    typeof r.codigo_dispositivo !== 'string' ||
    !r.codigo_dispositivo ||
    typeof r.url !== 'string' ||
    !r.url ||
    typeof r.expira_en !== 'number' ||
    !Number.isFinite(r.expira_en) ||
    r.expira_en <= 0
  ) {
    throw new CliError('La API respondió algo que no pudimos leer.');
  }
  return {
    codigo_usuario: r.codigo_usuario,
    codigo_dispositivo: r.codigo_dispositivo,
    url: r.url,
    intervalo: safeInterval(r.intervalo),
    expira_en: r.expira_en,
  };
}

export async function runLogin(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;

  // login ignora CONTENTLEADER_API_KEY y no manda Authorization: ambos
  // endpoints son anónimos, y una key mala daría 401 en vez de un código.
  const equipo = deps.hostname().trim();
  const code = parseCode(
    await client.request<unknown>('POST', '/conectar/codigo', {
      body: equipo ? { equipo } : {},
      sendKey: false,
    }),
  );
  // Desde aquí, un error inesperado no debe poder imprimir el código.
  registerSecret(code.codigo_dispositivo);
  const startedAt = deps.now();
  const deadline = startedAt + (code.expira_en + EXPIRY_GRACE_SECONDS) * 1000;

  deps.stdout.write(
    [
      'Abre este enlace para conectar tu cuenta:',
      clean(code.url),
      `Código: ${clean(code.codigo_usuario)} (debe coincidir con el que ves en la página)`,
      'Esperando tu confirmación…',
      '',
    ].join('\n'),
  );

  // Sin esperar el resultado y sin que un fallo lo detenga: si no hay
  // navegador (SSH, sin xdg-open) la URL ya está en pantalla.
  try {
    deps.openBrowser(code.url).catch(() => undefined);
  } catch {
    /* ignorado a propósito */
  }

  let interval = code.intervalo;
  let failures = 0;
  // Se recuerda durante todo el login (no se reinicia con un sondeo bueno):
  // explica un 404 posterior, ver abajo.
  let hadTransient = false;
  const expired = () =>
    new CliError(`El código venció antes de que lo confirmaras. ${AGAIN}`);

  for (;;) {
    const remaining = deadline - deps.now();
    if (remaining <= 0) throw expired();
    // Nunca se duerme más allá del tope.
    await deps.sleep(Math.min(interval * 1000, remaining));
    if (deps.now() >= deadline) throw expired();

    let res: unknown;
    try {
      res = await client.request<unknown>('POST', '/conectar/token', {
        body: { codigo_dispositivo: code.codigo_dispositivo },
        sendKey: false,
        // Un sondeo no debe correr mucho más allá del vencimiento del código.
        timeoutMs: Math.min(30_000, Math.max(1_000, deadline - deps.now())),
      });
    } catch (e) {
      // 5xx y fallas de red son transitorios: el servidor conserva la
      // aprobación unos segundos y el siguiente sondeo la reintenta.
      const transient = e instanceof NetworkError || (e instanceof ApiError && !(e.status >= 400 && e.status < 500));
      if (!transient) {
        // 404 (venció o se canceló), 400 u otro 4xx: no hay nada que reintentar.
        if (e instanceof ApiError) {
          // El servidor entrega la key una sola vez. Si la respuesta con la
          // key se perdió en el camino (corte de red, timeout, 5xx tras
          // entregarla), el siguiente sondeo ya ve el código como "vencido" y
          // da 404, aunque la key sí se haya creado en la cuenta. El cliente
          // no puede distinguir ese caso de un vencimiento real, así que solo
          // avisa cuando hubo un tropiezo antes.
          throw new CliError(e.status === 404 && hadTransient ? `${e.message} ${KEY_MAY_EXIST}` : e.message);
        }
        throw e;
      }
      hadTransient = true;
      failures += 1;
      if (failures > MAX_TRANSIENT_FAILURES) {
        throw new CliError(`No pudimos confirmar la conexión. ${AGAIN}`);
      }
      continue;
    }

    const body = (res ?? {}) as Record<string, unknown>;
    if (body.estado === 'pendiente') {
      failures = 0;
      // Un intervalo de 10 es el aviso de que sondeamos demasiado pronto
      // (puede llegar aunque ya esté aprobado): se adopta y se sigue.
      interval = safeInterval(body.intervalo);
      continue;
    }
    if (body.estado === 'aprobado') return finish(ctx, body);

    // Una respuesta que no es ni pendiente ni aprobado se trata como un
    // tropiezo del servidor, no como un fin.
    failures += 1;
    if (failures > MAX_TRANSIENT_FAILURES) {
      throw new CliError(`No pudimos confirmar la conexión. ${AGAIN}`);
    }
  }
}

async function finish(ctx: Ctx, body: Record<string, unknown>): Promise<number> {
  const { deps } = ctx;
  const apiKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';
  if (!apiKey) throw new CliError('La API no devolvió una key. Corre npx contentleader login otra vez.');
  // La forma cl_live_ ya la cubre redact; esto cubre una key con otra forma.
  registerSecret(apiKey);

  const prefijo = typeof body.prefijo === 'string' && body.prefijo ? body.prefijo : null;
  const ws = body.workspace as { id?: unknown; nombre?: unknown } | null | undefined;
  const workspace =
    ws && typeof ws.id === 'string' && typeof ws.nombre === 'string' ? { id: ws.id, nombre: ws.nombre } : null;

  // Lo primero que se hace con la key: guardarla.
  try {
    await saveCredentials(deps, {
      api_key: apiKey,
      prefijo,
      workspace,
      guardada: new Date(deps.now()).toISOString(),
    });
  } catch {
    // El error original no se imprime: su texto no lleva la key, pero esta
    // ruta tampoco necesita nada más que la ruta y qué hacer.
    throw new CliError(
      `No pudimos guardar tu key en ${credentialsPath(deps)}. Revisa los permisos de esa carpeta y corre npx contentleader login otra vez; la key que se creó puedes revocarla en https://contentleader.ai/agents.`,
    );
  }

  // El prefijo de muestra son 12 caracteres ("cl_live_ab12") y sirve solo
  // para que la persona reconozca la key en el panel, por eso no pasa por
  // `redact`. Solo se imprime si cabe en esa medida y de verdad es el inicio
  // de la key; si no, algo del servidor vino mal y no se arriesga nada.
  const showPrefix = prefijo !== null && prefijo.length <= 12 && apiKey.startsWith(prefijo);
  const keyPart = showPrefix ? `La key (${stripControl(prefijo)}…)` : 'La key';
  const where = `quedó guardada en ${credentialsPath(deps)}.`;
  const line = workspace
    ? `Listo. Conectado a ${clean(workspace.nombre)}. ${keyPart} ${where}`
    : `Listo. ${keyPart} ${where}`;
  deps.stdout.write(`${line}\n`);
  return 0;
}
