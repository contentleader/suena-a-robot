import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packProblems } from './check-pack.mjs';

const SHEBANG = '#!/usr/bin/env node\n';
const GOOD_FILES = ['package.json', 'README.md', 'LICENSE', 'dist/bin.js', 'dist/main.js'];
const GOOD_PKG = { name: 'contentleader', bin: { contentleader: 'dist/bin.js' } };
const readGood = (path) => (path === 'dist/bin.js' ? `${SHEBANG}import './main.js';\n` : '');

test('el paquete correcto no tiene problemas', () => {
  assert.deepEqual(packProblems(GOOD_FILES, GOOD_PKG, readGood), []);
});

test('bin que apunta a un archivo que no va en el paquete', () => {
  const pkg = { ...GOOD_PKG, bin: { contentleader: 'dist/nope.js' } };
  const problems = packProblems(GOOD_FILES, pkg, readGood);
  assert.ok(problems.some((p) => p.includes('dist/nope.js')), problems.join('\n'));
});

test('bin escrito como texto y con ./ se normaliza', () => {
  assert.deepEqual(packProblems(GOOD_FILES, { name: 'contentleader', bin: './dist/bin.js' }, readGood), []);
});

test('sin bin declarado es un problema', () => {
  const problems = packProblems(GOOD_FILES, { name: 'contentleader' }, readGood);
  assert.ok(problems.some((p) => p.includes('bin')), problems.join('\n'));
});

test('shebang con CRLF se rechaza', () => {
  const read = (path) => (path === 'dist/bin.js' ? '#!/usr/bin/env node\r\nimport "./main.js";\n' : '');
  const problems = packProblems(GOOD_FILES, GOOD_PKG, read);
  assert.ok(problems.some((p) => p.includes('#!/usr/bin/env node')), problems.join('\n'));
});

test('shebang ausente se rechaza', () => {
  const read = () => 'import "./main.js";\n';
  const problems = packProblems(GOOD_FILES, GOOD_PKG, read);
  assert.ok(problems.some((p) => p.includes('#!/usr/bin/env node')), problems.join('\n'));
});

test('un .map en el paquete', () => {
  const problems = packProblems([...GOOD_FILES, 'dist/bin.js.map'], GOOD_PKG, readGood);
  assert.ok(problems.some((p) => p.includes('dist/bin.js.map')), problems.join('\n'));
});

test('dependencias de runtime declaradas', () => {
  const problems = packProblems(GOOD_FILES, { ...GOOD_PKG, dependencies: { chalk: '^5.0.0' } }, readGood);
  assert.ok(problems.some((p) => p.includes('dependencies')), problems.join('\n'));
});

test('una prueba compilada o el ayudante de pruebas en el paquete', () => {
  const problems = packProblems([...GOOD_FILES, 'dist/main.test.js', 'dist/test-support.js'], GOOD_PKG, readGood);
  assert.ok(problems.some((p) => p.includes('dist/main.test.js')));
  assert.ok(problems.some((p) => p.includes('dist/test-support.js')));
});

test('falta el README', () => {
  const problems = packProblems(GOOD_FILES.filter((f) => f !== 'README.md'), GOOD_PKG, readGood);
  assert.ok(problems.some((p) => p.includes('README.md')), problems.join('\n'));
});
