import type { FlagDef } from './args.js';

export type CommandName = 'login' | 'suena-a-robot' | 'brand-kit' | 'generar' | 'carrusel' | 'marcas' | 'trabajo';

export type CommandSpec = {
  name: CommandName;
  summary: string;
  usage: string;
  flags: readonly FlagDef[];
  examples: readonly string[];
};

const json: FlagDef = { name: 'json', type: 'boolean', description: 'Imprime solo JSON, sin texto de apoyo.' };

// Única declaración de banderas: los comandos parsean con parseArgs(argv,
// spec.flags) y la ayuda se arma de la misma lista, así no se desincronizan.
export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'login',
    summary: 'Conecta tu cuenta de contentleader y guarda tu API key en este equipo.',
    usage: 'npx contentleader login',
    flags: [],
    examples: ['npx contentleader login'],
  },
  {
    name: 'suena-a-robot',
    summary: 'Detecta si un texto suena a robot y, si quieres, lo reescribe.',
    usage: 'npx contentleader suena-a-robot "texto" [--reescribir] [--canal x] [--json]',
    flags: [
      { name: 'reescribir', type: 'boolean', description: 'Devuelve además una versión reescrita del texto.' },
      { name: 'canal', type: 'string', valueName: 'canal', description: 'Canal de destino, por ejemplo linkedin o instagram.' },
      json,
    ],
    examples: [
      'npx contentleader suena-a-robot "Texto que quieres revisar" --reescribir',
      'echo "Texto que quieres revisar" | npx contentleader suena-a-robot -',
    ],
  },
  {
    name: 'brand-kit',
    summary: 'Arma un Brand Kit a partir de la URL de un sitio.',
    usage: 'npx contentleader brand-kit https://sitio.mx [--guardar] [--json]',
    flags: [
      { name: 'guardar', type: 'boolean', description: 'Guarda el Brand Kit en tu cuenta (necesita API key).' },
      json,
    ],
    // El primero va sin --guardar: es el que sale en la ayuda raíz y en el
    // README, y brand-kit funciona sin cuenta; guardar sí la necesita.
    examples: ['npx contentleader brand-kit https://sitio.mx', 'npx contentleader brand-kit https://sitio.mx --guardar'],
  },
  {
    name: 'generar',
    summary: 'Genera contenido para uno o varios canales a partir de un tema.',
    usage: 'npx contentleader generar --tema "…" --canales instagram,linkedin [--brand <id>] [--esperar] [--json]',
    flags: [
      { name: 'tema', type: 'string', valueName: 'texto', description: 'Tema del contenido.' },
      { name: 'canales', type: 'string', valueName: 'lista', description: 'Canales separados por coma, por ejemplo instagram,linkedin.' },
      { name: 'brand', type: 'string', valueName: 'id', description: 'Id de la marca (mira `marcas`).' },
      { name: 'esperar', type: 'boolean', description: 'Espera a que el trabajo termine en lugar de regresar el id.' },
      json,
    ],
    examples: ['npx contentleader generar --tema "Lanzamiento de otoño" --canales instagram,linkedin --esperar'],
  },
  {
    name: 'carrusel',
    summary: 'Genera un carrusel con sus láminas, caption y hashtags.',
    usage: 'npx contentleader carrusel --tema "…" [--plataformas tiktok,instagram] [--brand <id>] [--descargar ./dir] [--json]',
    flags: [
      { name: 'tema', type: 'string', valueName: 'texto', description: 'Tema del carrusel.' },
      { name: 'plataformas', type: 'string', valueName: 'lista', description: 'Plataformas separadas por coma: tiktok, instagram.' },
      { name: 'brand', type: 'string', valueName: 'id', description: 'Id de la marca (mira `marcas`).' },
      { name: 'descargar', type: 'string', valueName: 'dir', description: 'Carpeta donde guardar las imágenes del carrusel.' },
      json,
    ],
    examples: ['npx contentleader carrusel --tema "5 errores al fijar precios" --plataformas tiktok,instagram --descargar ./carrusel'],
  },
  {
    name: 'marcas',
    summary: 'Lista las marcas de tu cuenta.',
    usage: 'npx contentleader marcas [--json]',
    flags: [json],
    examples: ['npx contentleader marcas'],
  },
  {
    name: 'trabajo',
    summary: 'Consulta un trabajo por su id y, si es un carrusel listo, descarga sus imágenes.',
    usage: 'npx contentleader trabajo <id> [--json] [--descargar ./dir]',
    flags: [
      json,
      { name: 'descargar', type: 'string', valueName: 'dir', description: 'Carpeta donde guardar las imágenes de un carrusel listo.' },
    ],
    examples: ['npx contentleader trabajo 9b8a7c6d-1234-4abc-8def-0123456789ab --descargar ./carrusel'],
  },
];

export function commandSpec(name: CommandName): CommandSpec {
  const spec = COMMANDS.find((c) => c.name === name);
  if (!spec) throw new Error(`Comando sin especificación: ${name}`);
  return spec;
}

export function renderRootHelp(version: string): string {
  const lines = [
    'contentleader — detecta texto que suena a robot, arma tu Brand Kit y genera contenido y carruseles.',
    '(English: detect AI-sounding Spanish text, build brand kits, generate content and carousels.)',
    '',
    'Uso: npx contentleader <comando> [opciones]',
    '',
    'Comandos:',
  ];
  for (const c of COMMANDS) {
    lines.push(`  ${c.name.padEnd(14)}${c.summary}`);
    lines.push(`  ${' '.repeat(14)}${c.examples[0]}`);
  }
  lines.push(
    '',
    'Variables:',
    '  CONTENTLEADER_API_KEY  tiene prioridad sobre la key guardada por `login`.',
    '',
    'Cada comando acepta --help. Con --version ves la versión instalada.',
    `(contentleader ${version})`,
  );
  return lines.join('\n') + '\n';
}

export function renderCommandHelp(spec: CommandSpec): string {
  const lines = [spec.summary, '', `Uso: ${spec.usage}`];
  if (spec.flags.length > 0) {
    lines.push('', 'Opciones:');
    for (const f of spec.flags) {
      const label = f.type === 'string' ? `--${f.name} <${f.valueName ?? 'valor'}>` : `--${f.name}`;
      lines.push(`  ${label.padEnd(24)}${f.description}`);
    }
  }
  lines.push('', spec.examples.length > 1 ? 'Ejemplos:' : 'Ejemplo:');
  for (const e of spec.examples) lines.push(`  ${e}`);
  return lines.join('\n') + '\n';
}
