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

  constructor(
    code: string,
    message: string,
    init: { status?: number; signupUrl?: string; retryAfterSeconds?: number; keySent?: boolean } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = init.status ?? 0;
    this.signupUrl = init.signupUrl;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.keySent = init.keySent ?? false;
  }
}

// Un error inesperado puede traer la key en su texto (una URL con ?key=, una
// cabecera pegada por una librería): nada se imprime sin pasar por aquí.
export function redact(text: string): string {
  return text.replace(/cl_live_[A-Za-z0-9_-]+/g, '[redacted]');
}
