import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, commandSpec, renderCommandHelp, renderRootHelp } from './help.js';

test('COMMANDS lista exactamente los siete comandos, en orden', () => {
  assert.deepEqual(
    COMMANDS.map((c) => c.name),
    ['login', 'suena-a-robot', 'brand-kit', 'generar', 'carrusel', 'marcas', 'trabajo'],
  );
});

test('banderas exactas por comando', () => {
  const flags = (name: Parameters<typeof commandSpec>[0]) =>
    commandSpec(name).flags.map((f) => `${f.name}:${f.type}`);
  assert.deepEqual(flags('login'), []);
  assert.deepEqual(flags('suena-a-robot'), ['reescribir:boolean', 'canal:string', 'json:boolean']);
  assert.deepEqual(flags('brand-kit'), ['guardar:boolean', 'json:boolean']);
  assert.deepEqual(flags('generar'), ['tema:string', 'canales:string', 'brand:string', 'esperar:boolean', 'json:boolean']);
  assert.deepEqual(flags('carrusel'), ['tema:string', 'plataformas:string', 'brand:string', 'descargar:string', 'json:boolean']);
  assert.deepEqual(flags('marcas'), ['json:boolean']);
  assert.deepEqual(flags('trabajo'), ['json:boolean', 'descargar:string']);
});

test('la ayuda raíz lista cada comando con su primer ejemplo', () => {
  const help = renderRootHelp('0.1.0');
  for (const c of COMMANDS) {
    assert.match(help, new RegExp(`\\b${c.name}\\b`));
    assert.ok(help.includes(c.examples[0]));
    assert.ok(c.examples[0].startsWith(`npx contentleader ${c.name}`));
  }
  assert.match(help, /CONTENTLEADER_API_KEY/);
  assert.match(help, /tiene prioridad sobre la key guardada por `login`/);
  assert.match(help, /English:/);
  assert.match(help, /Uso: npx contentleader <comando> \[opciones\]/);
  assert.match(help, /Cada comando acepta --help\./);
  assert.match(help, /--version/);
});

test('la ayuda de cada comando trae uso, cada bandera y al menos un ejemplo', () => {
  for (const c of COMMANDS) {
    const help = renderCommandHelp(c);
    assert.ok(help.includes(`Uso: ${c.usage}`), c.name);
    for (const f of c.flags) assert.ok(help.includes(`--${f.name}`), `${c.name} --${f.name}`);
    assert.ok(c.examples.length >= 1);
    for (const e of c.examples) assert.ok(help.includes(e), c.name);
  }
});

test('el primer ejemplo de brand-kit funciona sin cuenta; el de --guardar va después', () => {
  const examples = commandSpec('brand-kit').examples;
  assert.equal(examples[0], 'npx contentleader brand-kit https://sitio.mx');
  assert.ok(!examples[0].includes('--guardar'));
  assert.ok(examples.slice(1).some((e) => e.includes('--guardar')));
});

test('los ejemplos se pueden pegar en una terminal: sin <, > ni …', () => {
  for (const c of COMMANDS) {
    for (const e of c.examples) assert.ok(!/[<>…]/.test(e), `${c.name}: ${e}`);
  }
});
