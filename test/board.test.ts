import assert from 'node:assert/strict';
import { test } from 'node:test';
import { falta, fase, haQuanto, type Item, migrationsPendentes, montarItens, previews, sinais, tipo } from '../src/board';
import type { Blocks, Branch, CodeState, Deploy } from '../src/messages';
import { toTitle } from '../src/title';

type Ready = Extract<CodeState, { status: 'ready' }>;

const mig = (aplicada: Item['migrations'][number]['aplicada']) => ({ version: '1', name: 'metas', file: '1_metas.sql', aplicada });
const item = (extra: Partial<Item> = {}): Item => ({
  id: 'i', titulo: 'Metas', quando: 'há 3 horas', data: 0, branch: 'financas', principal: 'main', enviar: 0, preview: 'pronto',
  arquivos: ['src/pages/financas/Metas.tsx'], migrations: [], ...extra,
});
const solta = (extra: Partial<Item> = {}) => item({ solta: true, branch: undefined, preview: undefined, ...extra });

test('fase 0: sem commit', () => {
  assert.equal(fase(solta()), 0);
  assert.equal(fase(solta({ migrations: [mig(false)] })), 0);
  assert.deepEqual(falta(solta({ provavel: 'financas' }), 'configuracoes'), ['aviso', 'Falta: commit em financas']);
  assert.deepEqual(falta(solta({ provavel: 'financas' }), 'financas'), ['leve', 'Falta: commit']);
  assert.deepEqual(falta(solta()), ['leve', 'Você decide a branch no commit']);
  assert.deepEqual(sinais(solta({ arquivos: ['a', 'b'], migrations: [mig(false)] })).map(([, , texto]) => texto), [
    '2 arquivos alterados',
    'Traz 1 migration',
  ]);
});

test('fase 1: na branch, com algo faltando', () => {
  const casos: [Partial<Item>, string][] = [
    [{ preview: 'erro' }, 'Falta: corrigir o build'],
    [{ enviar: 2, preview: null }, 'Falta: push'],
    [{ preview: 'build', migrations: [mig(false)] }, 'Aguarde: preview em build'],
    [{ migrations: [mig(false)] }, 'Falta: aplicar a migration'],
    [{ migrations: [mig('carregando')] }, 'Aguarde: conferindo o banco'],
    [{ migrations: [mig('desconhecida')] }, 'Banco não conferido'],
    [{ preview: 'carregando' }, 'Aguarde: conferindo a Vercel'],
    [{ preview: 'desconhecido' }, 'Preview não conferido'],
    [{ preview: 'antigo' }, 'Aguarde: preview do último commit'],
    [{ preview: 'cancelado' }, 'Falta: refazer o preview'],
    [{ preview: null }, 'Falta: preview na Vercel'],
    [{ mesclada: true, producao: 'erro' }, 'Falta: corrigir o build'],
    [{ mesclada: true, producao: 'pronto', migrations: [mig(false)] }, 'Falta: aplicar a migration'],
    [{ mesclada: true, producao: 'desconhecido' }, 'Produção não conferida'],
  ];
  for (const [extra, texto] of casos) {
    assert.equal(fase(item(extra)), 1, texto);
    assert.equal(falta(item(extra))[1], texto);
  }
  assert.deepEqual(sinais(item({ enviar: 1, preview: null, migrations: [mig(false)] })), [
    ['github', 'aviso', '1 commit a enviar'],
    ['vercel', 'leve', 'Aguardando push'],
    ['supabase', 'aviso', '1 migration pendente'],
  ]);
});

test('fase 2: pronta para publicar', () => {
  for (const [extra, texto] of [
    [{ migrations: [mig(true)] }, 'Falta: merge na main'],
    [{ mesclada: true, producao: 'build' }, 'Aguarde: publicando'],
    [{ mesclada: true, producao: null }, 'Falta: publicar em produção'],
  ] as [Partial<Item>, string][]) {
    assert.equal(fase(item(extra)), 2, texto);
    assert.equal(falta(item(extra))[1], texto);
  }
});

test('fase 3: no ar', () => {
  const noAr = item({ mesclada: true, preview: undefined, producao: 'pronto', migrations: [mig(true)] });
  assert.equal(fase(noAr), 3);
  assert.deepEqual(falta(noAr), ['ok', 'No ar há 3 horas']);
  assert.deepEqual(sinais(noAr).map(([, cor, texto]) => [cor, texto]), [['ok', 'Na main'], ['ok', 'Em produção'], ['ok', 'Migration aplicada']]);
});

test('tipo separa Front, Banco e os dois', () => {
  const sql = 'supabase/migrations/1_metas.sql';
  assert.equal(tipo(item()), 'Front');
  assert.equal(tipo(item({ arquivos: [sql], migrations: [mig(false)] })), 'Banco');
  assert.equal(tipo(item({ arquivos: ['a.ts', sql], migrations: [mig(false)] })), 'Front + Banco');
});

test('títulos e tempos ficam legíveis', () => {
  assert.equal(toTitle('feat(aniversário)!: data nas configurações\n\ncorpo'), 'Data nas configurações');
  assert.equal(toTitle('Loja: novo banner'), 'Loja: novo banner');
  assert.equal(toTitle('átomo'), 'Átomo');
  const hora = 3_600_000;
  assert.deepEqual([0, 5 * 60_000, 3 * hora, 24 * hora, 72 * hora].map((ms) => haQuanto(1e12 - ms, 1e12)), [
    'agora', 'há 5 minutos', 'há 3 horas', 'ontem', 'há 3 dias',
  ]);
});

const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name, title: name, date: 0, tip: name.padEnd(40, '0'), toPush: 0, merged: false, files: [], migrations: [], ...extra,
});
const code = (extra: Partial<Ready> = {}): Ready => ({
  status: 'ready', root: 'r', repositories: [], branch: 'configuracoes', linked: true, main: 'main', changes: [], branches: [],
  branchNames: ['main'], older: 0, all: false, unpublished: [], ...extra,
});

const deploy = (id: string, extra: Partial<Deploy>): Deploy => ({ id, state: 'READY', target: 'preview', createdAt: 1, currentProduction: false, ...extra });
const blocks = (deploys: Deploy[], extra: Partial<Ready>, others: Partial<Blocks> = {}): Partial<Blocks> => ({
  code: code(extra), deploy: { status: 'ready', deploys }, migrations: { status: 'empty', message: '' }, ...others,
});

test('junta o preview da branch com o commit certo', () => {
  const b = branch('a');
  const preview = (deploys: Deploy[], extra: Partial<Branch> = {}) =>
    montarItens(blocks(deploys, { branches: [{ ...b, ...extra }] }))[0].preview;
  assert.equal(preview([deploy('1', { branch: 'a', sha: b.tip })]), 'pronto');
  assert.equal(preview([deploy('1', { branch: 'a', sha: 'f'.repeat(40) })]), 'antigo');
  assert.equal(preview([deploy('1', { branch: 'a', sha: b.tip, state: 'ERROR' }), deploy('2', { branch: 'a', sha: b.tip, createdAt: 2, state: 'QUEUED' })]), 'build');
  assert.equal(preview([deploy('1', { branch: 'a', state: 'ERROR' })], { toPush: 1 }), null);
  assert.equal(preview([]), null);
  assert.equal(montarItens({ code: code({ branches: [b] }) })[0].preview, 'carregando');
  assert.equal(montarItens(blocks([], { branches: [b] }, { deploy: { status: 'error', message: '' } }))[0].preview, 'desconhecido');
  assert.equal(montarItens(blocks([deploy('1', { branch: 'a' })], { branches: [b], linked: false }))[0].preview, 'desconhecido', 'outro repositório não usa os deploys desta pasta');
});

test('só diz que está no ar quando o commit em produção contém a branch', () => {
  const b = branch('a', { merged: true });
  const atual = deploy('p', { target: 'production', currentProduction: true });
  const producao = (deploys: Deploy[], unpublished?: string[]) => montarItens(blocks(deploys, { branches: [b], unpublished }))[0].producao;
  assert.equal(producao([atual], []), 'pronto');
  assert.equal(producao([atual], [b.tip]), null);
  assert.equal(producao([atual, deploy('n', { target: 'production', createdAt: 2, state: 'BUILDING' })], [b.tip]), 'build');
  assert.equal(producao([atual, deploy('n', { target: 'production', createdAt: 2, state: 'ERROR' })], [b.tip]), 'erro');
  assert.equal(producao([atual], undefined), 'desconhecido');
});

test('a versão no banco define se a migration foi aplicada, e as pendentes não se repetem', () => {
  const migrations = [{ version: '9', name: 'nova', file: '9_nova.sql' }];
  const state = (situation: 'pending' | 'remote') => ({ status: 'ready' as const, migrations: [{ version: '9', name: 'nova', situation }] });
  const itens = (m: Blocks['migrations']) => montarItens(blocks([], { branches: [branch('a', { migrations })] }, { migrations: m }));
  assert.equal(itens(state('remote'))[0].migrations[0].aplicada, true);
  assert.equal(itens({ status: 'empty', message: '' })[0].migrations[0].aplicada, false);
  assert.equal(itens({ status: 'error', message: '' })[0].migrations[0].aplicada, 'desconhecida');
  assert.deepEqual(migrationsPendentes(itens(state('pending')), state('pending')).map(({ version, de }) => [version, de]), [['9', 'Vem de a']]);
  assert.deepEqual(migrationsPendentes([], state('pending')).map(({ de }) => de), ['Está na pasta']);
});

test('previews: o último por branch, erros primeiro, sem as que já entraram na main', () => {
  const deploys = [
    deploy('a1', { branch: 'a', createdAt: 5 }), deploy('a0', { branch: 'a', createdAt: 1, state: 'ERROR' }),
    deploy('b', { branch: 'b', createdAt: 2, state: 'ERROR' }), deploy('c', { branch: 'c' }), deploy('p', { target: 'production', branch: 'main' }),
  ];
  const git = code({ branches: [branch('a'), branch('b'), branch('c', { merged: true })] });
  assert.deepEqual(previews(deploys, git).map(({ id }) => id), ['b', 'a1']);
  assert.deepEqual(previews(deploys).map(({ id }) => id), ['b', 'a1', 'c'], 'sem o Git, mostra todos');
});

test('sem Vercel, a main é o fim do caminho, e nada espera por preview ou produção', () => {
  const vercel = { deploy: { status: 'unconfigured' as const, message: '', semVercel: true } };
  const um = (extra: Partial<Branch>, repo: Partial<Ready> = {}, others: Partial<Blocks> = vercel) =>
    montarItens(blocks([], { branches: [branch('a', { date: Date.now(), ...extra })], ...repo }, others))[0];
  const ver = (i: Item) => [fase(i), falta(i)[1], sinais(i).map(([, , texto]) => texto)];
  assert.deepEqual(ver(um({ merged: true })), [3, 'Na main agora', ['Na main']]);
  assert.deepEqual(ver(um({})), [2, 'Falta: merge na main', ['Enviada']]);
  assert.deepEqual(ver(um({ toPush: 1 })), [1, 'Falta: push', ['1 commit a enviar']]);
  // Sem o token, ou em outro repositório, continua não conferido.
  assert.equal(fase(um({ merged: true }, {}, { deploy: { status: 'unconfigured', message: '' } })), 1);
  assert.equal(fase(um({ merged: true }, { linked: false })), 1);
});
