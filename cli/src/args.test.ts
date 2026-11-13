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
