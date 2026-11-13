import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearSecrets, redact, registerSecret } from './errors.js';
import { fakeKey } from './test-support.js';

// El registro es global del proceso: se vacía para que una prueba no dependa
// de lo que registró otra.
afterEach(() => clearSecrets());

test('redact sustituye un secreto registrado dondequiera que aparezca', () => {
  registerSecret('k3Jx9sQ2mVb7LwT0');
  assert.equal(redact('falló con k3Jx9sQ2mVb7LwT0 y otra vez k3Jx9sQ2mVb7LwT0'), 'falló con [redacted] y otra vez [redacted]');
});

test('un secreto de menos de 8 caracteres se ignora', () => {
  registerSecret('abc1234');
  assert.equal(redact('abc1234 sigue igual'), 'abc1234 sigue igual');
});

test('un secreto con caracteres especiales de expresión regular se sustituye literal', () => {
  registerSecret('a.b*c+d(e)[f]12');
  assert.equal(redact('x a.b*c+d(e)[f]12 y'), 'x [redacted] y');
  assert.equal(redact('x aXbbbcd(e)[f]12 y'), 'x aXbbbcd(e)[f]12 y');
});

test('un secreto que es solo espacios se ignora', () => {
  registerSecret('          ');
  assert.equal(redact('a          b'), 'a          b');
});

test('clearSecrets vacía el registro', () => {
  registerSecret('k3Jx9sQ2mVb7LwT0');
  clearSecrets();
  assert.equal(redact('k3Jx9sQ2mVb7LwT0'), 'k3Jx9sQ2mVb7LwT0');
});

test('redact sigue conociendo la forma de las keys sin registro', () => {
  assert.equal(redact(`x ${fakeKey('ABCDEFGHIJKL1234')} y`), 'x [redacted] y');
});
