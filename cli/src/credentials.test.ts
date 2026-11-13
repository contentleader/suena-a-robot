import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { syncBuiltinESMExports } from 'node:module';
// El espacio de nombres ESM está congelado: se simula sobre el objeto CommonJS.
const nodeCrypto = createRequire(import.meta.url)('node:crypto') as typeof import('node:crypto');
import { mock } from 'node:test';
import {
  configDir,
  credentialsPath,
  readStoredKey,
  resolveApiKey,
  saveCredentials,
  type StoredCredentials,
} from './credentials.js';
import { fakeKey, memoryDeps } from './test-support.js';

const posixOnly = { skip: process.platform === 'win32' };

async function sandbox(env: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cl-creds-'));
  const m = memoryDeps({ env: { XDG_CONFIG_HOME: root, ...env }, homedir: () => root });
  return { root, ...m, cleanup: () => rm(root, { recursive: true, force: true }) };
}

function creds(overrides: Partial<StoredCredentials> = {}): StoredCredentials {
  return {
    api_key: fakeKey('TESTKEY0001'),
    prefijo: 'cl_live_ab12',
    workspace: { id: 'w-1', nombre: 'Mi marca' },
    guardada: '2026-11-13T10:00:00.000Z',
    ...overrides,
  };
}

test('configDir: XDG_CONFIG_HOME, ~/.config, APPDATA y macOS', () => {
  const base = { homedir: () => '/home/u' };
  assert.equal(configDir({ ...base, env: { XDG_CONFIG_HOME: '/x' }, platform: 'linux' }), '/x/contentleader');
  assert.equal(configDir({ ...base, env: {}, platform: 'linux' }), '/home/u/.config/contentleader');
  assert.equal(configDir({ ...base, env: { XDG_CONFIG_HOME: '  ' }, platform: 'linux' }), '/home/u/.config/contentleader');
  assert.equal(configDir({ ...base, env: {}, platform: 'darwin' }), '/home/u/.config/contentleader');
  const win = configDir({ ...base, env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, platform: 'win32' });
  assert.equal(win, 'C:\\Users\\u\\AppData\\Roaming\\contentleader');
  const winSin = configDir({ homedir: () => 'C:\\Users\\u', env: {}, platform: 'win32' });
  assert.equal(winSin, 'C:\\Users\\u\\AppData\\Roaming\\contentleader');
});

test('credentialsPath cuelga de configDir', async () => {
  const s = await sandbox();
  try {
    assert.equal(credentialsPath(s.deps), join(s.root, 'contentleader', 'credentials.json'));
  } finally {
    await s.cleanup();
  }
});

test('saveCredentials: archivo 0600 en directorio 0700 y devuelve la ruta', posixOnly, async () => {
  const s = await sandbox();
  try {
    const path = await saveCredentials(s.deps, creds());
    assert.equal(path, join(s.root, 'contentleader', 'credentials.json'));
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal((await stat(join(s.root, 'contentleader'))).mode & 0o777, 0o700);
  } finally {
    await s.cleanup();
  }
});

test('saveCredentials: un directorio que ya existía conserva sus permisos', posixOnly, async () => {
  const s = await sandbox();
  try {
    const dir = join(s.root, 'contentleader');
    await mkdir(dir, { mode: 0o755 });
    await chmod(dir, 0o755);
    await saveCredentials(s.deps, creds());
    assert.equal((await stat(dir)).mode & 0o777, 0o755);
  } finally {
    await s.cleanup();
  }
});

test('guardar dos veces sobrescribe y no deja temporales', async () => {
  const s = await sandbox();
  try {
    await saveCredentials(s.deps, creds({ api_key: fakeKey('FIRSTKEY0001') }));
    await saveCredentials(s.deps, creds({ api_key: fakeKey('SECONDKEY002') }));
    assert.equal(await readStoredKey(s.deps), fakeKey('SECONDKEY002'));
    assert.deepEqual(await readdir(join(s.root, 'contentleader')), ['credentials.json']);
  } finally {
    await s.cleanup();
  }
});

test('sobrescribir un archivo viejo con permisos abiertos lo deja en 0600', posixOnly, async () => {
  const s = await sandbox();
  try {
    const path = credentialsPath(s.deps);
    await mkdir(join(s.root, 'contentleader'), { recursive: true });
    await writeFile(path, '{}', { mode: 0o644 });
    await chmod(path, 0o644);
    await saveCredentials(s.deps, creds());
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  } finally {
    await s.cleanup();
  }
});

test('si el rename falla: lanza, no queda temporal y no se imprime nada', async () => {
  const s = await sandbox();
  try {
    // Un directorio con el nombre del destino hace fallar el rename.
    await mkdir(join(s.root, 'contentleader', 'credentials.json'), { recursive: true });
    await assert.rejects(saveCredentials(s.deps, creds()));
    assert.deepEqual(await readdir(join(s.root, 'contentleader')), ['credentials.json']);
    assert.equal(s.out() + s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('saveCredentials no escribe en stdout ni stderr', async () => {
  const s = await sandbox();
  try {
    await saveCredentials(s.deps, creds());
    assert.equal(s.out(), '');
    assert.equal(s.err(), '');
  } finally {
    await s.cleanup();
  }
});

test('el contenido guardado trae solo los cuatro campos', async () => {
  const s = await sandbox();
  try {
    const extra = { ...creds(), codigo_dispositivo: 'secreto' } as StoredCredentials;
    const path = await saveCredentials(s.deps, extra);
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['api_key', 'guardada', 'prefijo', 'workspace']);
    assert.equal(parsed.api_key, fakeKey('TESTKEY0001'));
    assert.deepEqual(parsed.workspace, { id: 'w-1', nombre: 'Mi marca' });
  } finally {
    await s.cleanup();
  }
});

test('readStoredKey: tras guardar devuelve la key; ausente, roto o mal tipado, null', async () => {
  const s = await sandbox();
  try {
    assert.equal(await readStoredKey(s.deps), null);
    await saveCredentials(s.deps, creds());
    assert.equal(await readStoredKey(s.deps), fakeKey('TESTKEY0001'));
    const path = credentialsPath(s.deps);
    for (const content of ['{', '{"api_key": 5}', '{}', 'null', '[]', '{"api_key": ""}', '{"api_key": "   "}']) {
      await writeFile(path, content);
      assert.equal(await readStoredKey(s.deps), null, content);
    }
  } finally {
    await s.cleanup();
  }
});

test('resolveApiKey: la variable gana sobre el archivo', async () => {
  const s = await sandbox({ CONTENTLEADER_API_KEY: fakeKey('FROMENV00001') });
  try {
    await saveCredentials(s.deps, creds());
    assert.equal(await resolveApiKey(s.deps), fakeKey('FROMENV00001'));
  } finally {
    await s.cleanup();
  }
});

test('resolveApiKey: la variable se recorta y la vacía o en blanco cae al archivo', async () => {
  const s = await sandbox({ CONTENTLEADER_API_KEY: `  ${fakeKey('PADDED00001')}\n` });
  try {
    assert.equal(await resolveApiKey(s.deps), fakeKey('PADDED00001'));
    for (const v of ['', '   ', '\n']) {
      s.deps.env.CONTENTLEADER_API_KEY = v;
      await saveCredentials(s.deps, creds());
      assert.equal(await resolveApiKey(s.deps), fakeKey('TESTKEY0001'), JSON.stringify(v));
    }
  } finally {
    await s.cleanup();
  }
});

test('resolveApiKey: sin variable ni archivo es null, nunca una cadena vacía', async () => {
  const s = await sandbox({ CONTENTLEADER_API_KEY: ' ' });
  try {
    assert.equal(await resolveApiKey(s.deps), null);
  } finally {
    await s.cleanup();
  }
});

test('si el temporal ya existía (EEXIST) no se borra un archivo ajeno', async () => {
  const s = await sandbox();
  try {
    await mkdir(configDir(s.deps), { recursive: true });
    // Se fija la parte aleatoria para que el nombre del temporal choque con un
    // archivo que este proceso no creó.
    const fixed = Buffer.from('aabbccddeeff', 'hex');
    const spy = mock.method(nodeCrypto, 'randomBytes', () => fixed);
    syncBuiltinESMExports();
    const foreign = `${credentialsPath(s.deps)}.${process.pid}.aabbccddeeff.tmp`;
    await writeFile(foreign, 'de alguien más');
    try {
      await assert.rejects(saveCredentials(s.deps, creds()));
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(await readFile(foreign, 'utf8'), 'de alguien más');
  } finally {
    await s.cleanup();
  }
});
