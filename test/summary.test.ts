import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Change, type Repository, Status } from '../src/git-api';
import { summarize, summarizeDiff, summarizeNew } from '../src/summary';

test('resume o diff com a contagem e os nomes, sem o conteúdo das linhas', () => {
  const diff = [
    'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts',
    '@@ -1,3 +1,4 @@ export function salvar() {', ' x', '-  const token = "velho";', '+  const token = "segredo";', '+++contador;',
    '@@ -20 +21 @@', '+export const LIMITE = 5;', '\\ No newline at end of file', '',
  ].join('\n');
  assert.equal(summarizeDiff('a.ts', diff), '+3 −1 linhas · LIMITE, salvar');
  assert.equal(summarizeDiff('a.png', 'Binary files a/a.png and b/a.png differ'), undefined);
});

test('resume arquivo novo pelo tipo', () => {
  assert.equal(summarizeNew('x.json', '{\n  "recommendations": []\n}\n'), 'Arquivo novo, 3 linhas · recommendations');
  assert.equal(summarizeNew('1_a.sql', 'create table if not exists public.metas (id int);\n'), 'Arquivo novo, 1 linha · create table if not exists public.metas');
  assert.equal(summarizeNew('a.md', '# A\n## B\n## C\n## D\n'), 'Arquivo novo, 4 linhas · A, B, C e mais 1');
  assert.equal(summarizeNew('.env.local', 'SENHA=123\n'), 'Arquivo novo, 1 linha');
  assert.equal(summarizeNew('vazio.txt', ''), 'Arquivo novo, vazio');
  assert.equal(summarizeNew('a.bin', 'a\0b'), undefined);
});

test('usa o diff do lado certo, lê o não rastreado do disco e não falha', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'full-view-resumo-'));
  const path = join(folder, 'a.ts');
  writeFileSync(path, 'class Novo {}\n');
  const change = (status: Status, fsPath = path) => ({ uri: { path: fsPath, fsPath }, status }) as unknown as Change;
  const repo = {
    diffIndexWithHEAD: async () => '@@ -1 +1 @@\n+a',
    diffWithHEAD: async () => '@@ -1 +1 @@\n-a',
  } as unknown as Repository;
  assert.equal(await summarize(repo, change(Status.INDEX_MODIFIED), true), '+1 linha');
  assert.equal(await summarize(repo, change(Status.MODIFIED), false), '−1 linha');
  assert.equal(await summarize(repo, change(Status.UNTRACKED), false), 'Arquivo novo, 1 linha · Novo');
  assert.equal(await summarize(repo, change(Status.UNTRACKED, folder), false), undefined);
  assert.equal(await summarize(repo, change(Status.UNTRACKED, join(folder, 'sumiu')), false), undefined);
  rmSync(folder, { recursive: true });
});
