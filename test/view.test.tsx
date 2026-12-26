import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { deployState, withSupabase } from '../src/blocks';
import type { SecretStorage } from 'vscode';
import type { Branch, CodeState, DeployState } from '../src/messages';
import { renderHtml } from '../src/html';
import { SUPABASE_KEY } from '../src/tokens';
import { App } from '../src/webview/App';
import type { View } from '../src/webview/common';
import { fakeSecrets } from './vscode-stub';

const REF = 'a'.repeat(20);
const supabaseState = (secrets: SecretStorage, ref: string) =>
  withSupabase(secrets, ref, async () => assert.fail('não deveria consultar'));
const render = (blocks: View['blocks'], view: Partial<View> = {}) =>
  renderToStaticMarkup(<App view={{ blocks, ...view }} send={() => {}} update={() => {}} />);

test('sem configuração, Vercel e Supabase ficam como não configurados', async () => {
  const { secrets } = fakeSecrets({ [SUPABASE_KEY]: `{"${REF}":"segredo"}` });
  assert.equal((await deployState(secrets)).status, 'unconfigured');
  assert.equal((await deployState(secrets, '/pasta')).status, 'unconfigured');
  assert.equal((await supabaseState(secrets, '')).status, 'unconfigured');
  assert.equal((await supabaseState(secrets, 'b'.repeat(20))).status, 'unconfigured');
  assert.equal((await supabaseState(secrets, '../x')).status, 'error');
});

test('falha no SecretStorage vira erro sem detalhes', async () => {
  const { secrets } = fakeSecrets();
  secrets.get = async () => {
    throw new Error('segredo');
  };
  for (const state of [await deployState(secrets, '/pasta'), await supabaseState(secrets, REF)]) {
    assert.deepEqual(state, { status: 'error', message: 'Não foi possível ler os tokens salvos.' });
  }
});

test('cada aba mostra o estado do seu serviço, e a falha de um não esconde os outros', () => {
  const loading = render({});
  for (const title of ['Alterações', 'Deploys', 'Banco', 'Atualizar tudo']) assert.ok(loading.includes(title), title);
  assert.equal(loading.match(/Carregando…/g)?.length, 4);

  const blocks: View['blocks'] = {
    deploy: { status: 'error', message: 'm-erro', reconfigure: true },
    migrations: { status: 'unavailable', message: 'm-pausado' },
    tables: { status: 'unconfigured', message: 'm-config' },
  };
  const deploys = render(blocks, { tab: 'deploys' });
  assert.ok(deploys.includes('m-erro') && deploys.includes('Reconfigurar'));
  const banco = render(blocks, { tab: 'banco' });
  for (const text of ['Indisponível', 'm-pausado', 'Não configurado', 'm-config']) assert.ok(banco.includes(text), text);
});

const branch = (n: number, merged: boolean): Branch => ({
  name: `b${n}`, title: `Título ${n}`, date: Date.now() - n * 60_000, tip: `${n}`, toPush: 0, merged, files: ['src/a.ts'], migrations: [],
});
const code: CodeState = {
  status: 'ready', root: 'r', repositories: [{ root: 'r', name: 'loja' }], branch: 'b0', linked: true, main: 'main', older: 2, all: false,
  changes: [], branches: [branch(0, false), ...[1, 2, 3, 4, 5, 6, 7].map((n) => branch(n, true))], branchNames: [], unpublished: [],
};
const deploy: DeployState = {
  status: 'ready',
  deploys: [
    { id: 'dpl_p', state: 'READY', target: 'production', createdAt: 1, currentProduction: true },
    { id: 'dpl_0', state: 'ERROR', target: 'preview', createdAt: 2, branch: 'b0', sha: '0', currentProduction: false },
  ],
};

test('o quadro mostra 5 no ar, e "ver todas" libera o resto', () => {
  const html = render({ code, deploy });
  for (const text of ['loja', 'Título 0', 'Branch aberta', 'Falta: corrigir o build', 'Título 5', '1 preview com erro', 'Ver todas as branches (mais 4)']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('Título 6'));
  const all = render({ code: { ...code, all: true, older: 0 }, deploy });
  assert.ok(all.includes('Título 7') && all.includes('Ver só as recentes'));
});

test('o detalhe mostra o ciclo, o log e os arquivos, com o diff só no que não tem commit', () => {
  const log: View['log'] = { id: 'dpl_0', state: { status: 'ready', lines: ['ok', 'Error: x'], errorIndex: 1 } };
  const html = render({ code, deploy }, { detail: 'branch:b0', log });
  for (const text of ['<dialog', 'Ciclo completo', 'O build falhou', '<mark>Error: x</mark>', 'src/a.ts']) assert.ok(html.includes(text), text);

  const changes = [{ uri: 'file:///a', path: 'package.json', label: 'Modificado', staged: true, resumo: '+2 linhas · react' }];
  const solta = render({ code: { ...code, changes }, deploy }, { detail: 'solta:comum' });
  assert.match(solta, /<button[^>]*class="link"[^>]*><code>package.json<\/code><\/button><span class="leve">Modificado, staged/);
  assert.equal(solta.split('+2 linhas · react').length, 3, 'o resumo aparece no cartão e no detalhe');
});

test('a CSP bloqueia tudo por padrão e só libera script com nonce', () => {
  const html = renderHtml({ nonce: 'abc', cspSource: 'vscode-resource:', scriptUri: 's.js', styleUri: 's.css' });
  assert.match(html, /default-src 'none'; script-src 'nonce-abc'; style-src vscode-resource:;/);
  assert.match(html, /<script nonce="abc" src="s.js">/);
  assert.doesNotMatch(html, /unsafe|connect-src/);
});
