import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createClient, Failure } from '../src/http';

const reply = (response: () => Response) => mock.method(globalThis, 'fetch', async () => response()).mock;

test('429 suspende todas as consultas pelo tempo indicado, nos formatos da Vercel e do Supabase', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_790_000_000_000 });
  const cases: [Record<string, string>, number][] = [
    [{ 'retry-after': '90' }, 90],
    [{ 'x-ratelimit-reset': String(1_790_000_000 + 90 + 45) }, 45],
    [{ 'x-ratelimit-reset': '30' }, 30],
    [{}, 60],
  ];
  const request = createClient('Teste', 'https://exemplo.test');
  for (const [headers, seconds] of cases) {
    reply(() => new Response('', { status: 429, headers }));
    await assert.rejects(request('t', '/a'), (reason: Failure) => {
      assert.ok(reason.state.status === 'error');
      assert.equal(reason.state.retryAt, Date.now() + seconds * 1000);
      return reason.httpStatus === 429;
    });

    const calls = reply(() => Response.json({ ok: true }));
    mock.timers.tick(seconds * 1000 - 1);
    await assert.rejects(request('t', '/b'));
    assert.equal(calls.callCount(), 0);
    mock.timers.tick(1);
    assert.deepEqual(await request('t', '/b'), { status: 200, data: { ok: true } });
  }
  mock.timers.reset();
});

test('POST só sai para a consulta de leitura do Supabase', async () => {
  const calls = reply(() => Response.json([]));
  const request = createClient('Teste', 'https://exemplo.test');
  const project = `/v1/projects/${'a'.repeat(20)}`;
  for (const path of [`${project}/database/query`, `${project}/database/migrations`, `${project}/database/query/read-only/x`]) {
    await assert.rejects(request('t', path, { body: {} }));
  }
  assert.equal(calls.callCount(), 0);
  await request('t', `${project}/database/query/read-only`, { body: { query: 'select 1' } });
  assert.equal(calls.callCount(), 1);
});
