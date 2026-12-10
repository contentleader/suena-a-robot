// Dos clases para que bin.ts decida el código de salida sin inspeccionar mensajes.

/** Uso incorrecto de la línea de comandos: salida 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Fallo de ejecución con mensaje ya listo para mostrar: salida 1. */
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

/** Falla de red o plazo vencido, con un mensaje que nunca incluye el `cause`. */
export class NetworkError extends CliError {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

/** Error que la API devolvió con su envoltura `{ error: { code, message } }`. */
export class ApiError extends Error {
  code: string;
  status: number;
  signupUrl?: string;
  retryAfterSeconds?: number;
  // Si la petición llevaba key: un 401 con key puede ser una key revocada o un
  // permiso que falta, y el consejo para la persona es distinto.
  keySent: boolean;
  // Si la respuesta traía el sobre de error de la API. Sin él (un 502 del
  // proxy, HTML) no sabemos si la petición llegó a procesarse.
  hadEnvelope: boolean;

  constructor(
    code: string,
    message: string,
    init: { status?: number; signupUrl?: string; retryAfterSeconds?: number; keySent?: boolean; hadEnvelope?: boolean } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = init.status ?? 0;
    this.signupUrl = init.signupUrl;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.keySent = init.keySent ?? false;
    this.hadEnvelope = init.hadEnvelope ?? false;
  }
}

// Valores que no tienen forma reconocible pero no deben salir nunca (el código
// de dispositivo del login: quien lo tenga puede canjearlo por una key). Un
// valor corto se ignora: sustituirlo tacharía texto ordinario del mensaje.
const secrets = new Set<string>();
const MIN_SECRET_LENGTH = 8;

export function registerSecret(value: string): void {
  if (value.length >= MIN_SECRET_LENGTH && value.trim() !== '') secrets.add(value);
}

/** Solo para pruebas: el registro es del proceso y no debe pasar de una a otra. */
export function clearSecrets(): void {
  secrets.clear();
}

// Un error inesperado puede traer la key en su texto (una URL con ?key=, una
// cabecera pegada por una librería): nada se imprime sin pasar por aquí.
// Además de las keys (cl_live_) se tapan los tokens de una conexión de chat
// (cl_oat_, cl_ort_, cl_oac_): el CLI no los usa, pero alguien puede pegar uno
// en CONTENTLEADER_API_KEY y el mensaje de error de vuelta podría citarlo.
export function redact(text: string): string {
  let out = text.replace(/cl_(?:live|oat|ort|oac)_[A-Za-z0-9_-]+/g, '[redacted]');
  // split/join y no una expresión regular: el secreto es texto literal.
  for (const secret of secrets) out = out.split(secret).join('[redacted]');
  return out;
}
