import type { Deps } from './deps.js';
import type { JobView } from './jobs.js';
import { PLATFORMS } from './platforms.js';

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
  // Opcionales: un servidor anterior no los manda, y entonces manda el booleano.
  nivel?: string | null;
  tendencia?: string | null;
  piso_detector_previo?: boolean;
  detector_previo_tics?: string[];
};

function renderTics(tics: SuenaTic[]): string[] {
  const lines: string[] = [];
  for (const t of tics) {
    lines.push(`  - ${oneLine(t.label)}: «${oneLine(t.excerpt)}»`);
    lines.push(`    ${oneLine(t.explicacion)}`);
  }
  return lines;
}

/**
 * El nivel en palabras, o null si el servidor no lo manda o manda uno que este
 * CLI no conoce. Un dudoso llega con `suena_a_robot: false`: decir "No suena a
 * robot" sería esconder la mitad del resultado.
 */
function levelText(res: SuenaResponse): string | null {
  if (res.nivel === 'robot') return 'Suena a robot';
  if (res.nivel === 'dudoso') {
    return res.tendencia === 'humana' ? 'Dudoso, más humano' : 'Dudoso, con tendencia a IA';
  }
  // No dice "suena a persona": no encontrar frases de plantilla no es saber
  // quién escribió, y este nivel también llega con tics.
  if (res.nivel === 'humano') {
    return Array.isArray(res.tics) && res.tics.length > 0 ? 'Pocas señales de plantilla' : 'No encontramos frases de plantilla';
  }
  return null;
}

export function renderSuena(res: SuenaResponse): string {
  const tics = Array.isArray(res.tics) ? res.tics : [];
  const lines: string[] = [];
  const level = levelText(res);
  const count = `(${tics.length} ${tics.length === 1 ? 'tic' : 'tics'})`;
  if (level !== null && res.nivel !== 'humano') {
    // Un dudoso puede llegar sin tics: "(0 tics)" no diría nada.
    lines.push(tics.length > 0 ? `${level} ${count}.` : `${level}.`);
    if (res.piso_detector_previo === true) {
      const previous = Array.isArray(res.detector_previo_tics) ? res.detector_previo_tics.map(oneLine) : [];
      const detail = previous.length > 0 ? ` Lo que puedes revisar: ${previous.join(', ')}.` : '';
      lines.push(`El detector anterior también lo marcaba.${detail}`);
    }
    lines.push(...renderTics(tics));
  } else if (level === null && res.suena_a_robot) {
    lines.push(`Suena a robot: sí ${count}.`);
    lines.push(...renderTics(tics));
  } else {
    lines.push(level === null ? 'No suena a robot.' : `${level}.`);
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

/**
 * Una URL que viene del servidor. Si trae controles, espacios o marcas de
 * dirección no se imprime cruda: quitarlos la cambiaría en silencio, y una URL
 * firmada alterada no sirve para nada.
 */
export function safeUrl(value: unknown): string {
  const text = String(value ?? '');
  if (text === '' || oneLine(text) !== text || /\s/.test(text)) return '[enlace omitido: trae caracteres no válidos]';
  return text;
}

type Source = { hecho?: unknown; url?: unknown };

function renderFuentes(fuentes: unknown): string[] {
  const items = (Array.isArray(fuentes) ? fuentes : []).filter((f): f is Source => f !== null && typeof f === 'object');
  if (items.length === 0) return [];
  return ['Fuentes:', ...items.map((f) => `- ${oneLine(f.hecho)} (${safeUrl(f.url)})`)];
}

function renderPieza(pieza: Record<string, unknown>, jobId: string): string[] {
  const lines = [`── ${oneLine(pieza.canal)} ──`, block(pieza.texto), `Tics restantes: ${oneLine(pieza.tics_final)}`];
  const urls = (Array.isArray(pieza.imagenes) ? pieza.imagenes : []).filter((u) => typeof u === 'string' && u !== '');
  if (urls.length === 0) {
    // El servidor encola las imágenes después de marcar el trabajo listo.
    lines.push(
      `Imágenes: todavía no hay. Si tu plan las incluye, llegan después: vuelve a consultar con npx contentleader trabajo ${oneLine(jobId)}`,
    );
  } else {
    for (const u of urls) lines.push(`Imágenes: ${safeUrl(u)} (válida 1 hora)`);
  }
  lines.push(...renderFuentes(pieza.fuentes));
  return lines;
}

function renderLamina(lamina: Record<string, unknown>): string {
  // El texto de una lámina puede traer saltos de línea: las siguientes líneas
  // se sangran para que no parezcan otra lámina.
  const text = block(lamina.texto).split('\n').join('\n   ');
  return `${oneLine(lamina.n)}. ${oneLine(lamina.rol)}: ${text}`;
}

function objects(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : []).filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object');
}

export function renderJob(view: JobView): string {
  const id = oneLine(view.trabajo_id);
  if (view.estado === 'fallido') return `${oneLine(view.mensaje ?? 'El trabajo falló. No se descontó de tu cuota; intenta de nuevo.')}\n`;
  if (view.estado !== 'listo') {
    return `Trabajo ${id}: ${oneLine(view.estado)}. Vuelve a consultar con: npx contentleader trabajo ${id}\n`;
  }

  const lines: string[] = [];
  if (view.tipo === 'generar') {
    const piezas = objects(view.piezas);
    piezas.forEach((p, i) => {
      if (i > 0) lines.push('');
      lines.push(...renderPieza(p, view.trabajo_id));
    });
    if (piezas.length === 0) lines.push('El trabajo terminó sin piezas.');
  } else if (view.tipo === 'carrusel') {
    lines.push(...objects(view.laminas).map(renderLamina));
    if (typeof view.caption === 'string' && view.caption !== '') lines.push('', 'Caption:', block(view.caption));
    // Los hashtags ya traen "#": se unen tal cual.
    const hashtags = (Array.isArray(view.hashtags) ? view.hashtags : []).map(oneLine).filter((h) => h !== '');
    if (hashtags.length > 0) lines.push('', `Hashtags: ${hashtags.join(' ')}`);
    // Los avisos son textos ya listos en español, no códigos.
    const avisos = (Array.isArray(view.avisos) ? view.avisos : []).map(oneLine).filter((a) => a !== '');
    if (avisos.length > 0) lines.push('', 'Avisos:', ...avisos);
    const fuentes = renderFuentes(view.fuentes);
    if (fuentes.length > 0) lines.push('', ...fuentes);
    // Solo las plataformas conocidas: una llave que invente el servidor no se imprime.
    const zipObj = view.zip && typeof view.zip === 'object' ? (view.zip as Record<string, unknown>) : {};
    const zip = PLATFORMS.map((p) => [p, zipObj[p]] as const).filter(([, u]) => typeof u === 'string' && u !== '');
    if (zip.length > 0) {
      lines.push('', ...zip.map(([plataforma, u]) => `Zip ${oneLine(plataforma)}: ${safeUrl(u)}`), '(enlaces válidos 1 hora)');
    }
  } else {
    // Un tipo que este cliente no conoce se muestra completo, sin adivinar.
    // JSON.stringify no escapa las marcas de dirección: se escapan aquí.
    return (
      JSON.stringify(view, null, 2).replace(CONTROL, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n'
    );
  }
  // Los enlaces duran 1 hora; el id es lo que permite pedirlos de nuevo.
  lines.push('', `Trabajo ${id}`);
  return lines.join('\n') + '\n';
}
