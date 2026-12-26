import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';
import type { ExtensionContext } from 'vscode';
import { REF_SETTING } from '../src/configure';
import { createPanel } from '../src/panel';
import { SUPABASE_KEY, VERCEL_KEY } from '../src/tokens';
import { fakeSecrets, listeners, opened, posted, state, watcher, workspace } from './vscode-stub';

const REF = 'a'.repeat(20);
const folder = mkdtempSync(join(tmpdir(), 'full-view-'));
const migrations = join(folder, 'supabase', 'migrations');
mkdirSync(migrations, { recursive: true });
writeFileSync(join(migrations, '1_a.sql'), '');
after(() => rmSync(folder, { recursive: true }));

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
const last = (id: string) => posted.filter((message) => message.id === id).at(-1)?.state;

let urls: string[] = [];
function mockSupabase(reply: (path: string) => Response) {
  urls = [];
  mock.method(globalThis, 'fetch', async (url: URL) => {
    urls.push(url.pathname);
    return reply(url.pathname);
  });
}

workspace.workspaceFolders = [{ uri: { fsPath: folder, path: folder } }];
state.settings[REF_SETTING] = REF;
const { secrets } = fakeSecrets({ [VERCEL_KEY]: 'v', [SUPABASE_KEY]: JSON.stringify({ [REF]: 's' }) });
createPanel({ secrets, extensionUri: 'ext', subscriptions: [] } as unknown as ExtensionContext).open();
after(() => listeners.dispose());

beforeEach(() => void (posted.length = 0));

test('projeto pausado: explica na tela e não consulta o banco', async () => {
  mockSupabase(() => Response.json({ name: 'app', status: 'INACTIVE' }));
  listeners.message({ type: 'ready' });
  await wait();
  assert.equal(last('project').kind, 'paused');
  for (const id of ['migrations', 'tables']) {
    assert.equal(last(id).status, 'unavailable');
    assert.match(last(id).message, /pausado/);
  }
  assert.deepEqual(urls, [`/v1/projects/${REF}`]);
});

test('a falha de um bloco não derruba os outros', async () => {
  mockSupabase((path) => {
    if (path === `/v1/projects/${REF}`) return new Response('', { status: 500 });
    return Response.json([{ version: '1' }]);
  });
  listeners.message({ type: 'refreshAll' });
  await wait();
  assert.equal(last('project').status, 'error');
  assert.equal(last('migrations').status, 'ready');
});

test('mudança na pasta relê as migrations, e o clique só abre arquivos dela', async () => {
  writeFileSync(join(migrations, '2_b.sql'), '');
  watcher.create();
  watcher.create();
  await wait(600);
  assert.equal(posted.filter(({ id }) => id === 'migrations').length, 1);
  assert.deepEqual(last('migrations').migrations.map((m: { situation: string }) => m.situation), ['pending', 'applied']);

  listeners.message({ type: 'openMigration', file: '../../segredo.sql' });
  listeners.message({ type: 'openMigration', file: '2_b.sql' });
  await wait();
  assert.deepEqual(opened, [join(migrations, '2_b.sql')]);
});

test('depois de um 429, o Supabase tenta de novo sozinho no tempo indicado', async () => {
  mockSupabase(() => new Response('', { status: 429, headers: { 'x-ratelimit-reset': '1' } }));
  listeners.message({ type: 'refreshAll' });
  await wait();
  assert.match(last('project').message, /Muitas consultas/);
  mockSupabase((path) => Response.json(path.endsWith(REF) ? { name: 'app', status: 'ACTIVE_HEALTHY' } : []));
  await wait(500);
  assert.equal(urls.length, 0);
  await wait(700);
  assert.equal(last('project').kind, 'active');
});

test('só abre tabelas que o banco listou', async () => {
  mockSupabase((path) => {
    if (path.endsWith(REF)) return Response.json({ name: 'app', status: 'ACTIVE_HEALTHY' });
    return Response.json(path.endsWith('read-only') ? [{ schema: 'public', name: 't', oid: '1', rls: true }] : []);
  });
  listeners.message({ type: 'refreshAll' });
  await wait();
  const before = urls.length;
  listeners.message({ type: 'openTable', schema: 'auth', name: 'users', page: 0 });
  await wait();
  assert.equal(posted.at(-1)?.state.status, 'error');
  assert.equal(urls.length, before);
  listeners.message({ type: 'openTable', schema: 'public', name: 't', page: 0 });
  await wait();
  assert.equal(urls.length, before + 2);
});
