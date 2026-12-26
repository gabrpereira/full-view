import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import type { Uri } from 'vscode';
import { createBranchReader } from '../src/branches';
import { type Change, type Commit, type Repository, Status } from '../src/git-api';

// Git de verdade, com os mesmos argumentos que a extensão vscode.git 1.104.3 usa em cada método.
const root = mkdtempSync(join(tmpdir(), 'full-view-git-'));
after(() => rmSync(root, { recursive: true }));
const DAY = 86_400_000;
let clock = Date.now() - 90 * DAY;
let calls = 0;
const git = (...args: string[]) => {
  calls++;
  const date = new Date(clock).toISOString();
  return execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date,
      GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t',
    },
  });
};
const parse = (text: string): Commit[] =>
  text.split('\0').filter((part) => part.trim()).map((part) => {
    const [hash, date, parents, ...message] = part.trim().split('\n');
    return { hash, commitDate: new Date(Number(date) * 1000), parents: parents ? parents.split(' ') : [], message: message.join('\n') };
  });
const FORMAT = '--format=%H%n%ct%n%P%n%B';
const uri = (path: string) => ({ path, toString: () => path }) as unknown as Uri;
const STATUS: Record<string, Status> = { A: Status.INDEX_ADDED, M: Status.MODIFIED, D: Status.DELETED };

const repository = () =>
  ({
    rootUri: uri(root),
    state: { HEAD: { name: git('branch', '--show-current').trim() || undefined }, remotes: [{ name: 'origin' }] },
    getRefs: async ({ pattern, sort }: { pattern: string[]; sort: string }) =>
      git('for-each-ref', '--sort', `-${sort}`, '--format=%(refname) %(objectname)', ...pattern).trim().split('\n').map((line) => {
        const [ref, commit] = line.split(' ');
        const remote = /^refs\/remotes\/([^/]+)\//.exec(ref)?.[1];
        return { name: ref.replace(/^refs\/(heads|remotes)\//, ''), commit, remote };
      }),
    getCommit: async (ref: string) => parse(git('show', '-s', FORMAT, '-z', ref, '--'))[0],
    log: async ({ range, reverse }: { range: string; reverse?: boolean }) =>
      parse(git('log', FORMAT, '-z', ...(reverse ? ['--reverse', '--ancestry-path'] : []), range)),
    getMergeBase: async (a: string, b: string) => {
      try {
        return git('merge-base', a, b).trim();
      } catch {
        return undefined;
      }
    },
    diffBetween: async (a: string, b: string) => {
      const parts = git('diff', '--name-status', '-z', '--diff-filter=ADMR', '--no-renames', `${a}...${b}`).split('\0').filter(Boolean);
      const changes: Change[] = [];
      for (let i = 0; i < parts.length; i += 2) {
        changes.push({ status: STATUS[parts[i]], uri: uri(join(root, parts[i + 1])), originalUri: uri(join(root, parts[i + 1])) });
      }
      return changes;
    },
  }) as unknown as Repository;

function commit(message: string, ...files: string[]) {
  clock += 60_000;
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), message);
  }
  git('add', '.');
  git('commit', '-m', message);
}
/** Como um push, sem rede: só move a referência do remoto. */
const push = (name: string) => void git('update-ref', `refs/remotes/origin/${name}`, name);

test('lê as branches de um repositório real', async () => {
  git('init', '-b', 'main');
  commit('chore: início', 'a.txt', 'supabase/migrations/1_base.sql');
  git('switch', '-c', 'antiga');
  commit('feat: antiga', 'antiga.txt');
  push('antiga');
  git('switch', 'main');
  clock = Date.now() - 2 * DAY;

  git('switch', '-c', 'mesclada');
  commit('feat(x): primeiro', 'm1.txt');
  commit('fix(x): segundo', 'm2.txt', 'supabase/migrations/2_nova.sql');
  push('mesclada');
  git('switch', 'main');
  commit('chore: outra coisa na main', 'main.txt');
  clock += DAY;
  git('merge', '--no-ff', '-m', 'Merge pull request #1', 'mesclada');
  const mergeTime = Math.floor(clock / 1000) * 1000;
  push('main');
  git('branch', 'sem-trabalho');

  git('switch', '-c', 'squash');
  commit('feat: vai por squash', 's.txt');
  push('squash');
  git('switch', 'main');
  git('merge', '--squash', 'squash');
  commit('feat: vai por squash (#2)');
  git('switch', '-c', 'rapida');
  commit('feat: avanço rápido', 'r.txt');
  push('rapida');
  git('switch', 'main');
  git('merge', '--ff-only', 'rapida');
  push('main');
  const publicado = git('rev-parse', 'main~1').trim();

  git('switch', '-c', 'feat/aberta');
  commit('feat(aberta): um', 'src/a.ts');
  push('feat/aberta');
  commit('feat(aberta): dois', 'supabase/migrations/3_z.sql', 'supabase/migrations/1_base.sql');
  git('update-ref', 'refs/remotes/origin/so-remota', 'feat/aberta');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

  const read = createBranchReader();
  const state = await read(repository(), root, false, publicado);
  const by = Object.fromEntries(state.branches.map((branch) => [branch.name, branch]));
  assert.deepEqual(Object.keys(by).sort(), ['feat/aberta', 'mesclada', 'rapida', 'so-remota', 'squash']);
  assert.equal(state.branches[0].name, 'feat/aberta', 'a branch aberta vem primeiro');
  assert.equal(state.older, 1);

  assert.deepEqual([by['feat/aberta'].toPush, by['feat/aberta'].merged, by['feat/aberta'].title], [1, false, 'Dois']);
  assert.deepEqual(by['feat/aberta'].files, ['src/a.ts', 'supabase/migrations/1_base.sql', 'supabase/migrations/3_z.sql']);
  assert.deepEqual(by['feat/aberta'].migrations.map((m) => m.version), ['3'], 'migration só editada não é nova');
  assert.equal(by['so-remota'].toPush, 0);

  assert.ok(by.mesclada.merged);
  assert.equal(by.mesclada.date, mergeTime, 'a data é a do merge');
  assert.deepEqual(by.mesclada.files, ['m1.txt', 'm2.txt', 'supabase/migrations/2_nova.sql'], 'só o que a branch trouxe');
  assert.deepEqual([by.rapida.merged, by.rapida.files], [true, ['r.txt']]);
  // Limite documentado no README: o squash cria outro commit, e o Git local não liga um ao outro.
  assert.equal(by.squash.merged, false);

  assert.ok(state.unpublished!.includes(by.rapida.tip) && !state.unpublished!.includes(by.mesclada.tip));

  const repo = repository();
  calls = 0;
  await read(repo, root, false, publicado);
  assert.equal(calls, 1, 'sem novidade, só relê a lista de branches');

  const all = await read(repo, root, true, 'f'.repeat(40));
  assert.ok(all.branches.some(({ name }) => name === 'antiga') && all.older === 0);
  assert.equal(all.unpublished, undefined, 'commit em produção que não existe aqui');
  assert.equal((await read(repo, root, false, '--output=x')).unpublished, undefined);
});

test('commit direto na main sem push vira um cartão; sem main, nada é comparado', async () => {
  git('switch', 'main');
  commit('fix: direto', 'd.txt');
  const read = createBranchReader();
  const main = (await read(repository(), root, false)).branches.find(({ name }) => name === 'main');
  assert.deepEqual([main?.toPush, main?.merged, main?.files], [1, false, ['d.txt']]);

  const repo = repository();
  repo.getRefs = async () => [{ name: 'dev', commit: 'a'.repeat(40) }];
  assert.deepEqual(await read(repo, root, false), { branches: [], branchNames: ['dev'], older: 0 });
});

test('main do remoto sem histórico em comum não derruba a leitura; outra falha no diff continua sendo erro', async () => {
  git('switch', '--orphan', 'publico');
  commit('feat: versão pública', 'p.txt');
  git('update-ref', 'refs/remotes/origin/main', 'publico');
  git('switch', 'main');
  const { branches } = await createBranchReader()(repository(), root, false);
  const main = branches.find(({ name }) => name === 'main');
  assert.ok(main && !main.merged && main.toPush > 0);
  assert.deepEqual(main.files, []);

  git('update-ref', 'refs/remotes/origin/main', 'main~1');
  const repo = repository();
  repo.diffBetween = () => Promise.reject(new Error('falhou'));
  await assert.rejects(createBranchReader()(repo, root, false), /falhou/);
});
