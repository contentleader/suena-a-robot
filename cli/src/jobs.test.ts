import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJob, isFinal, waitForJob, type JobView } from './jobs.js';
import { ApiError, CliError, NetworkError } from './errors.js';
import type { ApiClient } from './api-client.js';
import { JOB_ID, jobView, memoryDeps } from './test-support.js';

type Step = JobView | Error;

// Cliente de mentira: entrega un paso por sondeo y repite el último.
function fakeClient(steps: Step[]): { client: ApiClient; paths: string[] } {
  const paths: string[] = [];
  let i = 0;
  const client: ApiClient = {
    hasKey: () => Promise.resolve(true),
    request: ((method: string, path: string) => {
      assert.equal(method, 'GET');
      paths.push(path);
      const step = steps[Math.min(i++, steps.length - 1)];
      return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
    }) as ApiClient['request'],
  };
  return { client, paths };
}

const view = (estado: 'en_cola' | 'procesando' | 'listo' | 'fallido', extra: Record<string, unknown> = {}) =>
  jobView(estado, extra) as JobView;

test('isFinal: solo listo y fallido', () => {
  assert.equal(isFinal(view('listo')), true);
  assert.equal(isFinal(view('fallido')), true);
  assert.equal(isFinal(view('en_cola')), false);
  assert.equal(isFinal(view('procesando')), false);
});

test('fetchJob pide /trabajos/<id> con el id codificado', async () => {
  const { client, paths } = fakeClient([view('listo')]);
  await fetchJob(client, 'a/../marcas');
  assert.deepEqual(paths, ['/trabajos/a%2F..%2Fmarcas']);
});

test('waitForJob: procesando, procesando, listo devuelve el listo tras 2 sondeos, durmiendo 3000', async () => {
  const { deps } = memoryDeps();
  const sleeps: number[] = [];
  const realSleep = deps.sleep;
  deps.sleep = (ms) => {
    sleeps.push(ms);
    return realSleep(ms);
  };
  const { client, paths } = fakeClient([view('procesando'), view('listo')]);
  const res = await waitForJob(client, view('procesando'), { deps });
  assert.equal(res.estado, 'listo');
  assert.equal(paths.length, 2);
  assert.deepEqual(sleeps, [3000, 3000]);
});

test('waitForJob con un primer estado ya final no sondea', async () => {
  const { deps } = memoryDeps();
  const { client, paths } = fakeClient([view('procesando')]);
  const res = await waitForJob(client, view('fallido'), { deps });
  assert.equal(res.estado, 'fallido');
  assert.equal(paths.length, 0);
});

test('waitForJob que nunca termina: CliError con el id y cómo consultarlo', async () => {
  const { deps } = memoryDeps();
  const { client } = fakeClient([view('procesando')]);
  await assert.rejects(
    waitForJob(client, view('en_cola'), { deps, timeoutMs: 60_000 }),
    (e: unknown) => {
      assert.ok(e instanceof CliError);
      assert.ok(e.message.includes(JOB_ID));
      assert.ok(e.message.includes(`npx contentleader trabajo ${JOB_ID}`));
      return true;
    },
  );
});

test('waitForJob no duerme más allá de su tope: el último sleep se recorta a lo que falta', async () => {
  const { deps } = memoryDeps();
  const sleeps: number[] = [];
  const realSleep = deps.sleep;
  deps.sleep = (ms) => {
    sleeps.push(ms);
    return realSleep(ms);
  };
  const { client } = fakeClient([view('procesando')]);
  await assert.rejects(waitForJob(client, view('en_cola'), { deps, timeoutMs: 7_000, intervalMs: 3_000 }));
  assert.deepEqual(sleeps, [3000, 3000, 1000]);
});

test('waitForJob: un 502 y luego listo se tolera', async () => {
  const { deps } = memoryDeps();
  const { client } = fakeClient([new ApiError('internal', 'La API respondió HTTP 502.', { status: 502 }), view('listo')]);
  assert.equal((await waitForJob(client, view('procesando'), { deps })).estado, 'listo');
});

test('waitForJob: una falla de red se tolera igual, y un sondeo bueno reinicia la cuenta', async () => {
  const { deps } = memoryDeps();
  const net = new NetworkError('sin red');
  const { client } = fakeClient([net, net, net, view('procesando'), net, net, net, view('listo')]);
  assert.equal((await waitForJob(client, view('procesando'), { deps })).estado, 'listo');
});

test('waitForJob: cuatro 502 seguidos abortan, y el mensaje dice cómo seguir', async () => {
  const { deps } = memoryDeps();
  const { client, paths } = fakeClient([new ApiError('internal', 'La API respondió HTTP 502.', { status: 502 })]);
  await assert.rejects(waitForJob(client, view('procesando'), { deps }), (e: unknown) => {
    assert.ok(e instanceof CliError);
    assert.ok(e.message.includes(`npx contentleader trabajo ${JOB_ID}`));
    return true;
  });
  assert.equal(paths.length, 4);
});

test('waitForJob: un 404 not_found aborta de inmediato, con el error de la API', async () => {
  const { deps } = memoryDeps();
  const notFound = new ApiError('not_found', 'No encontramos ese trabajo.', { status: 404 });
  const { client, paths } = fakeClient([notFound]);
  await assert.rejects(waitForJob(client, view('procesando'), { deps }), (e: unknown) => e === notFound);
  assert.equal(paths.length, 1);
});

test('waitForJob: un error que no es de red ni de la API se propaga tal cual', async () => {
  const { deps } = memoryDeps();
  const boom = new TypeError('bug');
  const { client } = fakeClient([boom]);
  await assert.rejects(waitForJob(client, view('procesando'), { deps }), (e: unknown) => e === boom);
});

test('el sondeo usa /trabajos/<id> aunque la consulta del servidor diga otra cosa', async () => {
  const { deps } = memoryDeps();
  const evil = { consulta: 'https://evil.example/robar' };
  const { client, paths } = fakeClient([view('listo', evil)]);
  await waitForJob(client, view('procesando', evil), { deps });
  assert.deepEqual(paths, [`/trabajos/${JOB_ID}`]);
});

test('onTick recibe cada vista sondeada', async () => {
  const { deps } = memoryDeps();
  const { client } = fakeClient([view('procesando'), view('listo')]);
  const seen: string[] = [];
  await waitForJob(client, view('en_cola'), { deps, onTick: (v) => seen.push(v.estado) });
  assert.deepEqual(seen, ['procesando', 'listo']);
});
