import { parseArgs } from '../args.js';
import { UsageError } from '../errors.js';
import { commandSpec } from '../help.js';
import type { Ctx } from '../main.js';
import { printJson, renderMarcas, type PublicBrand } from '../output.js';

export async function runMarcas(ctx: Ctx): Promise<number> {
  const { deps, client } = ctx;
  const args = parseArgs(ctx.argv, commandSpec('marcas').flags);
  if (args.positionals.length > 0) throw new UsageError('marcas no recibe argumentos. Prueba: npx contentleader marcas');

  // El servidor envuelve la lista en { marcas: [...] }, no la manda sola.
  const res = await client.request<{ marcas?: unknown }>('GET', '/marcas');

  // Con --json se imprime lo que llegó, sin interpretarlo.
  if (ctx.json) {
    printJson(deps, res);
    return 0;
  }
  const marcas = Array.isArray(res?.marcas) ? (res.marcas as PublicBrand[]) : [];
  deps.stdout.write(renderMarcas(marcas));
  return 0;
}
