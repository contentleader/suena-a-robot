import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, type FlagDef } from './args.js';
import { UsageError } from './errors.js';

const defs: readonly FlagDef[] = [
  { name: 'tema', type: 'string', description: 'Tema', valueName: 'texto' },
  { name: 'json', type: 'boolean', description: 'Salida JSON' },
];

test('bandera string y boolean juntas', () => {
  const r = parseArgs(['--tema', 'hola mundo', '--json'], defs);
  assert.equal(r.strings.tema, 'hola mundo');
  assert.equal(r.booleans.json, true);
});

test('--flag=valor conserva los signos = del valor', () => {
  assert.equal(parseArgs(['--tema=a=b'], defs).strings.tema, 'a=b');
});

test('los posicionales se mezclan con las banderas', () => {
  assert.deepEqual(parseArgs(['texto', '--json', 'más'], defs).positionals, ['texto', 'más']);
});

test('-- termina las banderas', () => {
  assert.deepEqual(parseArgs(['--', '-no es bandera'], defs).positionals, ['-no es bandera']);
});

test('una bandera string sin valor falla', () => {
  assert.throws(() => parseArgs(['--tema'], defs), (e: unknown) => {
    assert.ok(e instanceof UsageError);
    assert.match(e.message, /--tema necesita un valor/);
    return true;
  });
});

test('una bandera string consume el siguiente token aunque empiece con -', () => {
  assert.equal(parseArgs(['--tema', '--json'], defs).strings.tema, '--json');
});

test('una bandera boolean no acepta valor', () => {
  assert.throws(() => parseArgs(['--json=1'], defs), (e: unknown) => {
    assert.ok(e instanceof UsageError);
    assert.match(e.message, /--json no lleva valor/);
    return true;
  });
});

test('una bandera no declarada falla', () => {
  assert.throws(() => parseArgs(['--nada'], defs), (e: unknown) => {
    assert.ok(e instanceof UsageError);
    assert.match(e.message, /Opción desconocida --nada/);
    return true;
  });
});

test('-h y --help activan help', () => {
  assert.equal(parseArgs(['-h'], defs).help, true);
  assert.equal(parseArgs(['x', '--help'], defs).help, true);
});

test('una bandera repetida gana la última', () => {
  assert.equal(parseArgs(['--tema', 'a', '--tema', 'b'], defs).strings.tema, 'b');
});

test('sin banderas, booleans trae solo las declaradas en false', () => {
  const r = parseArgs([], defs);
  assert.deepEqual(r.booleans, { json: false });
  assert.deepEqual(r.strings, {});
  assert.equal(r.help, false);
});

test('--tema= da cadena vacía', () => {
  assert.equal(parseArgs(['--tema='], defs).strings.tema, '');
});

test('--tema -h consume -h como valor y no activa help', () => {
  const r = parseArgs(['--tema', '-h'], defs);
  assert.equal(r.strings.tema, '-h');
  assert.equal(r.help, false);
});

test('una bandera string consume -- como valor y el resto se sigue leyendo', () => {
  const r = parseArgs(['--tema', '--', '--json'], defs);
  assert.equal(r.strings.tema, '--');
  assert.equal(r.booleans.json, true);
});

test('--json= es error', () => {
  assert.throws(() => parseArgs(['--json='], defs), UsageError);
});

test('un - solo es posicional (marca de stdin)', () => {
  assert.deepEqual(parseArgs(['-'], defs).positionals, ['-']);
});

test('un token de un guion desconocido es error de uso', () => {
  assert.throws(() => parseArgs(['-x'], defs), (e: unknown) => {
    assert.ok(e instanceof UsageError);
    assert.match(e.message, /Opción desconocida -x/);
    return true;
  });
  assert.throws(() => parseArgs(['texto', '-json'], defs), /Opción desconocida -json/);
});

test('después de -- un -x es posicional', () => {
  assert.deepEqual(parseArgs(['--', '-x'], defs).positionals, ['-x']);
});
