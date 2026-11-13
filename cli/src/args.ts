import { UsageError } from './errors.js';

export type FlagDef = {
  name: string;
  type: 'boolean' | 'string';
  description: string;
  valueName?: string;
};

export type ParsedArgs = {
  positionals: string[];
  strings: Record<string, string>;
  booleans: Record<string, boolean>;
  help: boolean;
};

// Parser propio para no depender de nada en runtime. No conoce comandos: solo
// banderas y posicionales. Una bandera string consume siempre el token
// siguiente aunque empiece con "-", porque un texto como "-5% de descuento"
// es un valor legítimo y adivinar si es otra bandera lo rompería.
export function parseArgs(argv: string[], defs: readonly FlagDef[]): ParsedArgs {
  const byName = new Map(defs.map((d) => [d.name, d]));
  const result: ParsedArgs = {
    positionals: [],
    strings: {},
    booleans: Object.fromEntries(defs.filter((d) => d.type === 'boolean').map((d) => [d.name, false])),
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      result.positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === '-h' || token === '--help') {
      result.help = true;
      continue;
    }
    if (!token.startsWith('--')) {
      result.positionals.push(token);
      continue;
    }

    const eq = token.indexOf('=');
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    const inline = eq === -1 ? undefined : token.slice(eq + 1);
    const def = byName.get(name);
    if (!def) throw new UsageError(`Opción desconocida --${name}`);

    if (def.type === 'boolean') {
      if (inline !== undefined) throw new UsageError(`--${name} no lleva valor`);
      result.booleans[name] = true;
      continue;
    }

    if (inline !== undefined) {
      result.strings[name] = inline;
    } else if (i + 1 < argv.length) {
      result.strings[name] = argv[++i];
    } else {
      throw new UsageError(`--${name} necesita un valor`);
    }
  }
  return result;
}
