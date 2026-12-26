import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaOf, groupChanges } from '../src/areas';
import type { Branch, GitFile } from '../src/messages';

const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name, title: name, date: 0, tip: name.padEnd(40, '0'), toPush: 0, merged: false, files: [], migrations: [], ...extra,
});
const file = (path: string, migration = false): GitFile => ({
  uri: path, path, label: 'Modificado', staged: false, ...(migration && { migration: { version: '9', name: 'nova', file: '9_nova.sql' } }),
});

test('reconhece a área em português e em inglês, e não inventa quando o caminho não diz', () => {
  const casos: Record<string, string | undefined> = {
    'src/pages/financas/Metas.tsx': 'Finanças',
    'src/pages/Finances.tsx': 'Finanças',
    'src/lib/financeGoals.ts': 'Finanças',
    'src/pages/CalendarPage.tsx': 'Agenda',
    'app/(loja)/pedidos/page.tsx': 'Pedidos',
    'src/pages/Index.tsx': undefined,
    'src/components/Botao.tsx': undefined,
    'src/components/ui/button.tsx': undefined,
    'supabase/functions/api/users.ts': undefined,
    '.vscode/settings.json': undefined,
    'package.json': undefined,
  };
  for (const [path, area] of Object.entries(casos)) assert.equal(areaOf(path), area, path);
});

test('agrupa sem commit pela área e pela branch provável; na dúvida, Compartilhado', () => {
  const group = (changes: GitFile[], extra: Partial<Parameters<typeof groupChanges>[1]>) =>
    groupChanges(changes, { branch: 'configuracoes', main: 'main', branches: [], branchNames: ['main'], ...extra }).map(({ area, provavel, files }) => [area, provavel, files.length]);
  const names = ['main', 'financas', 'configuracoes', 'banner-inicial'];
  const metas = file('src/pages/financas/Metas.tsx');
  const botao = file('src/components/Botao.tsx');
  const sql = file('supabase/migrations/9_nova.sql', true);

  // O exemplo do mockup: Finanças leva a migration, e o componente fica em Compartilhado.
  assert.deepEqual(group([botao, metas, sql], { branchNames: names }), [['Finanças', 'financas', 2], [undefined, undefined, 1]]);
  // Uma única branch já mexeu no arquivo.
  assert.deepEqual(group([botao], { branchNames: names, branches: [branch('banner-inicial', { files: [botao.path] })] }), [[undefined, 'banner-inicial', 1]]);
  // Duas mexeram: não escolhe, a menos que uma seja a aberta.
  const duas = [branch('banner-inicial', { files: [botao.path] }), branch('configuracoes', { files: [botao.path] })];
  assert.deepEqual(group([botao], { branchNames: names, branches: duas, branch: 'main' }), [[undefined, undefined, 1]]);
  assert.deepEqual(group([botao], { branchNames: names, branches: duas }), [[undefined, 'configuracoes', 1]]);
  // Uma branch já na main não diz mais nada sobre o arquivo.
  assert.deepEqual(group([botao], { branches: [branch('velha', { files: [botao.path], merged: true })] }), [[undefined, undefined, 1]]);
  // Pela área que a branch já alterou.
  assert.deepEqual(group([metas], { branches: [branch('metas-2026', { files: ['src/pages/financas/Outro.tsx'] })] }), [['Finanças', 'metas-2026', 1]]);
  // feat/ e fix/ da mesma área: vale a aberta; fora delas, não escolhe nem aponta outra que só mexeu na área.
  const empate = {
    branchNames: ['main', 'feat/assistente', 'fix/assistente', 'temp/exclusao'],
    branches: [branch('temp/exclusao', { files: ['src/components/WhatsAppAssistantCard.tsx'] })],
  };
  const pagina = file('src/pages/AssistantPage.tsx');
  assert.deepEqual(group([pagina], { ...empate, branch: 'feat/assistente' }), [['Assistente', 'feat/assistente', 1]]);
  assert.deepEqual(group([pagina], { ...empate, branch: 'main' }), [['Assistente', undefined, 1]]);
  // Com duas áreas, não dá para saber de quem é a migration.
  assert.deepEqual(group([metas, file('src/pages/saude/Treino.tsx'), sql], {}), [
    ['Finanças', undefined, 1], ['Saúde', undefined, 1], [undefined, undefined, 1],
  ]);
});
