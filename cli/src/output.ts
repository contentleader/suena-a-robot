import type { Deps } from './deps.js';

// Con --json, stdout es SOLO esto: un arnés de agente lo pasa a JSON.parse, y
// cualquier línea de apoyo (aviso, progreso) lo rompería.
export function printJson(deps: Deps, value: unknown): void {
  deps.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

// El texto de la respuesta se imprime en una terminal y parte de él viene del
// texto de la persona (el fragmento de un tic): sin caracteres de control, para
// que no pueda mover el cursor ni pintar secuencias de escape.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Para una sola línea: los saltos de línea y tabuladores pasan a espacio. */
export function oneLine(text: unknown): string {
  return String(text ?? '').replace(/[\t\r\n]+/g, ' ').replace(CONTROL, '');
}

/** Para un bloque (el texto reescrito): conserva saltos de línea y tabuladores. */
export function block(text: unknown): string {
  return String(text ?? '').replace(CONTROL, '').replace(/\r\n/g, '\n');
}

export type SuenaTic = {
  id: string;
  label: string;
  excerpt: string;
  span: { start: number; end: number };
  explicacion: string;
};

export type SuenaResponse = {
  suena_a_robot: boolean;
  tics: SuenaTic[];
  reescrito: string | null;
  aviso: string | null;
  detector: string;
  cta: string | null;
};

function renderTics(tics: SuenaTic[]): string[] {
  const lines: string[] = [];
  for (const t of tics) {
    lines.push(`  - ${oneLine(t.label)}: «${oneLine(t.excerpt)}»`);
    lines.push(`    ${oneLine(t.explicacion)}`);
  }
  return lines;
}

export function renderSuena(res: SuenaResponse): string {
  const tics = Array.isArray(res.tics) ? res.tics : [];
  const lines: string[] = [];
  if (res.suena_a_robot) {
    lines.push(`Suena a robot: sí (${tics.length} ${tics.length === 1 ? 'tic' : 'tics'}).`);
    lines.push(...renderTics(tics));
  } else {
    lines.push('No suena a robot.');
    // El veredicto es del servidor y no se recalcula: con un solo tic dice
    // "no", pero ese tic sigue siendo algo que la persona puede pulir.
    if (tics.length > 0) {
      lines.push('Detalles que podrías pulir:');
      lines.push(...renderTics(tics));
    }
  }
  if (res.reescrito) lines.push('', 'Reescrito:', block(res.reescrito));
  if (res.aviso) lines.push('', `Aviso: ${oneLine(res.aviso)}`);
  if (res.cta) lines.push('', oneLine(res.cta));
  return lines.join('\n') + '\n';
}
