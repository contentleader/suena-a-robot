// Borra dist/ antes de compilar. tsc no quita lo que ya no sale de ninguna
// fuente: un módulo renombrado dejaría su .js viejo dentro del paquete, y una
// versión de npm publicada no se puede corregir. Script de Node y no `rm -rf`
// para que `npm run build` funcione igual en Windows, sin dependencias.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const target = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url));
rmSync(target, { recursive: true, force: true });
