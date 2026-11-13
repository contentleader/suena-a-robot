import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createOpenBrowser } from './deps.js';

type SpawnCall = { cmd: string; args: string[]; opts: Record<string, unknown> };

function harness(over: { platform?: NodeJS.Platform; env?: Record<string, string>; mode?: 'spawn' | 'error' | 'throw' } = {}) {
  const calls: SpawnCall[] = [];
  let unrefs = 0;
  const open = createOpenBrowser({
    platform: over.platform ?? 'linux',
    env: over.env ?? {},
    spawn: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      if (over.mode === 'throw') throw new Error('ENOENT');
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => void (unrefs += 1);
      queueMicrotask(() => child.emit(over.mode === 'error' ? 'error' : 'spawn'));
      return child;
    },
  });
  return { open, calls, unrefs: () => unrefs };
}

const URL_OK = 'https://contentleader.ai/conectar?code=BCDF-4567&ref=cli';

test('openBrowser: comando por plataforma, sin shell, separado y sin esperar al hijo', { timeout: 5000 }, async () => {
  const expected: Array<[NodeJS.Platform, string, string[]]> = [
    ['darwin', 'open', [URL_OK]],
    ['linux', 'xdg-open', [URL_OK]],
    ['win32', 'rundll32', ['url.dll,FileProtocolHandler', URL_OK]],
  ];
  for (const [platform, cmd, args] of expected) {
    const h = harness({ platform });
    await h.open(URL_OK);
    assert.equal(h.calls.length, 1, platform);
    assert.equal(h.calls[0].cmd, cmd);
    assert.deepEqual(h.calls[0].args, args);
    assert.deepEqual(h.calls[0].opts, { stdio: 'ignore', detached: true });
    assert.equal(h.unrefs(), 1);
  }
});

test('openBrowser: solo https', { timeout: 5000 }, async () => {
  for (const u of ['javascript:alert(1)', 'http://contentleader.ai/x', 'file:///etc/passwd', 'no es una url', '']) {
    const h = harness();
    await h.open(u);
    assert.equal(h.calls.length, 0, u);
  }
});

test('openBrowser: con CI o CONTENTLEADER_NO_BROWSER definidas no abre nada', { timeout: 5000 }, async () => {
  for (const env of [{ CI: 'true' }, { CI: '' }, { CONTENTLEADER_NO_BROWSER: '1' }] as Array<Record<string, string>>) {
    const h = harness({ env });
    await h.open(URL_OK);
    assert.equal(h.calls.length, 0, JSON.stringify(env));
  }
});

test('openBrowser: un fallo de spawn (evento o excepción) se traga', { timeout: 5000 }, async () => {
  for (const mode of ['error', 'throw'] as const) {
    const h = harness({ mode });
    await h.open(URL_OK);
    assert.equal(h.calls.length, 1, mode);
  }
});

test('openBrowser: abre la URL normalizada (parsed.href), no la cadena cruda', { timeout: 5000 }, async () => {
  const h = harness();
  await h.open('https://contentleader.ai');
  assert.deepEqual(h.calls[0].args, ['https://contentleader.ai/']);
});
