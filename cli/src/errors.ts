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
