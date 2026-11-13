import type { Deps } from './deps.js';

// Con --json, stdout es SOLO esto: un arnés de agente lo pasa a JSON.parse, y
// cualquier línea de apoyo (aviso, progreso) lo rompería.
export function printJson(deps: Deps, value: unknown): void {
  deps.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

// El texto de la respuesta se imprime en una terminal y parte de él viene del
// texto de la persona (el fragmento de un tic): sin caracteres de control, para
// que no pueda mover el cursor ni pintar secuencias de escape.
// También los de ancho cero y de dirección (U+200B a U+200F, U+202A a U+202E,
// U+2066 a U+2069): un texto no debe poder reordenar ni esconder lo que se ve.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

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

export type PublicBrandKit = {
  marca: string;
  propuesta: string;
  audiencias: string[];
  voz: { tono: string[]; trato: 'tú' | 'usted' | 'vos' };
  palabras_si: string[];
  palabras_no: string[];
  colores: string[];
  brand_kit_id: string | null;
};

export type PublicBrand = {
  id: string;
  nombre: string;
  trato: 'tú' | 'usted' | 'vos';
  por_defecto: boolean;
  creada: string;
};

// El servidor acota los largos, pero un cliente no debe asumir que la lista
// llegó bien formada: lo que no es arreglo cuenta como vacío.
function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map(oneLine) : [];
}

export function renderBrandKit(kit: PublicBrandKit): string {
  const tono = list(kit.voz?.tono);
  const lines = [`Marca: ${oneLine(kit.marca)}`, `Propuesta: ${oneLine(kit.propuesta)}`];
  const audiencias = list(kit.audiencias);
  if (audiencias.length > 0) lines.push('Audiencias:', ...audiencias.map((a) => `  - ${a}`));
  lines.push(`Voz: ${tono.join(', ')} · trato ${oneLine(kit.voz?.trato)}`);
  // Una lista vacía (los colores pueden venir sin nada) no deja un rótulo solo.
  for (const [label, values] of [
    ['Palabras que sí', list(kit.palabras_si)],
    ['Palabras que no', list(kit.palabras_no)],
    ['Colores', list(kit.colores)],
  ] as const) {
    if (values.length > 0) lines.push(`${label}: ${values.join(', ')}`);
  }
  if (kit.brand_kit_id) lines.push('', `Guardada como marca ${oneLine(kit.brand_kit_id)}.`);
  return lines.join('\n') + '\n';
}

export function renderMarcas(marcas: PublicBrand[]): string {
  if (marcas.length === 0) {
    return 'Tu workspace todavía no tiene marcas. Crea una en https://contentleader.ai/brand.\n';
  }
  // Un elemento que no es objeto no dice nada: se ignora en vez de tronar.
  const valid = marcas.filter((m) => m !== null && typeof m === 'object');
  if (valid.length === 0) {
    return 'Tu workspace todavía no tiene marcas. Crea una en https://contentleader.ai/brand.\n';
  }
  return (
    valid
      .map((m) => `${oneLine(m.id)}  ${oneLine(m.nombre)}  (${oneLine(m.trato)})${m.por_defecto ? ' · por defecto' : ''}`)
      .join('\n') + '\n'
  );
}
