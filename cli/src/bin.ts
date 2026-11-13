#!/usr/bin/env node

// El fetch de Node 18 imprime un ExperimentalWarning en stderr que ensucia la
// salida de un CLI. Se filtra solo ese aviso; cualquier otro sale como siempre.
const emitWarning = process.emitWarning.bind(process) as (...args: unknown[]) => void;
process.emitWarning = ((warning: unknown, ...args: unknown[]) => {
  const text = typeof warning === 'string' ? warning : (warning as Error | undefined)?.message ?? '';
  const type = typeof args[0] === 'string' ? args[0] : (args[0] as { type?: string } | undefined)?.type;
  const name = typeof warning === 'string' ? type : (warning as Error | undefined)?.name;
  if (name === 'ExperimentalWarning' && /\bfetch\b/i.test(text)) return;
  emitWarning(warning, ...args);
}) as typeof process.emitWarning;

// Import dinámico a propósito: uno estático se evaluaría antes del filtro de arriba.
const { main, defaultHandlers } = await import('./main.js');
const { realDeps } = await import('./deps.js');
process.exitCode = await main(process.argv.slice(2), realDeps(), defaultHandlers);
