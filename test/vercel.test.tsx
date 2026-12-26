import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DeployState } from '../src/messages';
import { loadBuildLog, loadDeploys } from '../src/vercel';
import { App } from '../src/webview/App';
import type { View } from '../src/webview/common';

const folder = mkdtempSync(join(tmpdir(), 'full-view-'));
mkdirSync(join(folder, '.vercel'));
after(() => rmSync(folder, { recursive: true }));

const link = (content: string) => writeFileSync(join(folder, '.vercel', 'project.json'), content);
const linked = (orgId = 'team_1') => link(JSON.stringify({ projectId: 'prj_1', orgId }));

/** Responde por rota e guarda as URLs consultadas. */
function mockVercel(reply: (url: URL) => Response) {
  const urls: URL[] = [];
  mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(init.method, 'GET');
    urls.push(url);
    return reply(url);
  });
  return urls;
}

const deployment = (n: number, extra = {}) => ({ uid: `dpl_${n}`, readyState: 'READY', target: null, createdAt: n, ...extra });
const recent = Array.from({ length: 10 }, (_, i) => deployment(100 - i));
const api = (production: unknown, ofBranch: unknown[]) => (url: URL) => {
  if (url.pathname.startsWith('/v9/projects/')) return Response.json({ targets: { production } });
  return Response.json({ deployments: url.searchParams.has('branch') ? ofBranch : recent });
};

const render = (deploy: DeployState, log?: View['log']) =>
  renderToStaticMarkup(<App view={{ blocks: { deploy }, log, tab: 'deploys' }} send={() => {}} update={() => {}} />);

test('lista os últimos e inclui a produção atual e o último da branch, mesmo fora da lista', async () => {
  linked();
  const meta = { githubCommitRef: 'minha-branch', githubCommitMessage: 'feat: natal\n\ncorpo', githubCommitSha: 'abcdef123456' };
  const urls = mockVercel(
    api({ id: 'dpl_1', readyState: 'READY', target: 'production', createdAt: 1 }, [deployment(2, { readyState: 'ERROR', meta })]),
  );
  const state = await loadDeploys('segredo', folder, 'minha-branch');
  assert.ok(state.status === 'ready');
  assert.deepEqual(state.deploys.map((d) => d.id), ['dpl_1', 'dpl_2', ...recent.map((d) => d.uid)]);
  assert.deepEqual(state.deploys.filter((d) => d.currentProduction).map((d) => d.id), ['dpl_1']);
  assert.deepEqual(urls.map((u) => u.pathname + u.search).sort(), [
    '/v7/deployments?projectId=prj_1&teamId=team_1&branch=minha-branch&limit=1',
    '/v7/deployments?projectId=prj_1&teamId=team_1&limit=100',
    '/v9/projects/prj_1?teamId=team_1',
  ]);

  const html = render(state);
  for (const text of ['Em produção', 'Falhou', 'Natal', 'minha-branch · abcdef1']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('corpo'));
  assert.equal(html.match(/Ver log do build/g)?.length, 1);
});

test('deploy que já está na lista não se repete', async () => {
  linked();
  mockVercel(api({ id: 'dpl_95', readyState: 'READY', target: 'production', createdAt: 95 }, [deployment(95)]));
  const state = await loadDeploys('t', folder, 'minha-branch');
  assert.ok(state.status === 'ready');
  assert.equal(state.deploys.length, 10);
  assert.ok(state.deploys[0].currentProduction);
});

test('conta pessoal não envia teamId, e projeto sem deploys fica vazio', async () => {
  linked('usuario123');
  const urls = mockVercel((url) => Response.json(url.pathname.startsWith('/v9') ? {} : { deployments: [] }));
  assert.equal((await loadDeploys('t', folder, 'minha-branch')).status, 'empty');
  assert.ok(urls.every((url) => !url.searchParams.has('teamId')));
});

test('log do build vira texto puro com a primeira linha de erro em destaque', async () => {
  linked();
  const urls = mockVercel(() =>
    Response.json([
      { type: 'stdout', text: 'Compilando app/error.tsx, 0 errors' },
      { type: 'stdout', payload: { text: '\u001b[31mType error: <b>x</b>\u001b[0m\nsegunda linha' } },
      { type: 'delimiter' },
      { type: 'stderr', level: 'error', text: 'Error: Command "npm run build" exited with 1' },
    ]),
  );
  const state = await loadBuildLog('t', folder, 'dpl_100');
  assert.deepEqual(state, {
    status: 'ready',
    lines: [
      'Compilando app/error.tsx, 0 errors',
      'Type error: <b>x</b>',
      'segunda linha',
      'Error: Command "npm run build" exited with 1',
    ],
    errorIndex: 1,
  });
  assert.equal(urls[0].pathname + urls[0].search, '/v3/deployments/dpl_100/events?teamId=team_1&builds=1&follow=0&limit=-1');

  const flags = { target: 'preview', createdAt: 0, currentProduction: false };
  const html = render({ status: 'ready', deploys: [{ id: 'dpl_100', state: 'ERROR', ...flags }] }, { id: 'dpl_100', state });
  assert.ok(html.includes('<mark>Type error: &lt;b&gt;x&lt;/b&gt;</mark>'));
  assert.match(html, /<details[^>]*open/);
});

test('com HEAD solto, não consulta deploy de branch', async () => {
  linked();
  const urls = mockVercel(api(undefined, [deployment(1)]));
  assert.equal((await loadDeploys('t', folder, undefined)).status, 'ready');
  assert.equal(urls.length, 2);
});

test('id de deploy inválido não chega à Vercel', async () => {
  linked();
  const urls = mockVercel(() => Response.json([]));
  assert.equal((await loadBuildLog('t', folder, '../../v9/projects')).status, 'error');
  assert.equal(urls.length, 0);
});

test('401 e 403 mostram a mensagem e o botão para reconfigurar', async () => {
  linked();
  for (const status of [401, 403]) {
    mockVercel(() => new Response('segredo', { status }));
    const state = await loadDeploys('segredo', folder, 'minha-branch');
    assert.deepEqual(state, { status: 'error', message: 'Token inválido ou sem acesso.', reconfigure: true });
    assert.match(render(state), /Token inválido ou sem acesso.*<button[^>]*>Reconfigurar/);
  }
});

test('outras falhas viram erro claro, sem o token e sem o botão', async () => {
  linked();
  const replies: [() => Response, RegExp][] = [
    [() => new Response('segredo', { status: 500 }), /erro 500/],
    [() => new Response('segredo'), /Não foi possível ler/],
    [() => Response.json({}), /inesperada/],
    [() => { throw new Error('segredo'); }, /Não foi possível consultar/],
  ];
  for (const [reply, expected] of replies) {
    mockVercel(reply);
    const state = await loadDeploys('segredo', folder, 'minha-branch');
    assert.equal(state.status, 'error');
    assert.match(JSON.stringify(state), expected);
    assert.doesNotMatch(JSON.stringify(state) + render(state), /segredo|Reconfigurar/);
  }
});

test('project.json inválido vira erro sem consultar a Vercel', async () => {
  const urls = mockVercel(() => Response.json({}));
  for (const content of ['{', 'null', '{"projectId":1}']) {
    link(content);
    assert.equal((await loadDeploys('t', folder, 'minha-branch')).status, 'error');
  }
  assert.equal(urls.length, 0);
});

