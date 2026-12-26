import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Uri } from 'vscode';
import { connectGit } from '../src/code';
import { type Branch, type Change, Status } from '../src/git-api';
import { App } from '../src/webview/App';
import { executed, executedArgs, extensions, workspace } from './vscode-stub';

const uri = (path: string) => ({ path, toString: () => `file://${path}` }) as unknown as Uri;
const change = (path: string, status: Status, original = path): Change => ({
  uri: uri(path),
  originalUri: uri(original),
  status,
});
const flush = () => new Promise(setImmediate);

function repository(root: string, HEAD: Branch | undefined, extra = {}) {
  const listeners: (() => void)[] = [];
  return {
    rootUri: uri(root),
    changed: () => listeners.forEach((listener) => listener()),
    state: {
      HEAD,
      remotes: [{ name: 'origin' }],
      mergeChanges: [] as Change[],
      indexChanges: [] as Change[],
      workingTreeChanges: [] as Change[],
      untrackedChanges: [] as Change[],
      onDidChange: (listener: () => void) => listeners.push(listener),
      ...extra,
    },
    getRefs: async () => (HEAD?.name && HEAD.commit ? [{ name: HEAD.name, commit: HEAD.commit }] : []),
    getCommit: async (hash: string) => ({ hash, message: 'feat: x', parents: [], commitDate: new Date() }),
    log: async () => [],
    diffBetween: async () => [],
  };
}

async function connect(repositories: ReturnType<typeof repository>[], options = {}) {
  let opened: (item: unknown) => void = () => {};
  extensions.git = {
    enabled: true,
    onDidChangeEnablement: () => {},
    getAPI: () => ({
      state: 'initialized',
      repositories,
      onDidChangeState: () => {},
      onDidCloseRepository: () => {},
      onDidOpenRepository: (listener: typeof opened) => void (opened = listener),
      toGitUri: (item: Uri, ref: string) => `${item.path}@${ref}`,
      getRepository: (folder: Uri) => repositories.find(({ rootUri }) => rootUri.path === folder.path) ?? null,
      ...options,
    }),
  };
  let changes = 0;
  const git = connectGit([], () => changes++);
  await flush();
  return { git, changes: () => changes, open: (item: unknown) => opened(item) };
}

const main: Branch = { name: 'main', commit: '1234567890', upstream: { remote: 'origin', name: 'main' }, ahead: 2, behind: 1 };

beforeEach(() => {
  workspace.workspaceFolders = [{ uri: uri('/app') }];
  executed.length = executedArgs.length = 0;
});

test('lista os arquivos alterados e marca a migration nova', async () => {
  const { git } = await connect([
    repository('/app', main, {
      indexChanges: [change('/app/src/a.ts', Status.INDEX_ADDED)],
      workingTreeChanges: [change('/app/supabase/migrations/1_velha.sql', Status.MODIFIED)],
      untrackedChanges: [change('/app/supabase/migrations/2_nova.sql', Status.UNTRACKED)],
      mergeChanges: [change('/app/d.ts', Status.BOTH_MODIFIED)],
    }),
  ]);
  const code = await git.state();
  assert.ok(code.status === 'ready' && code.linked);
  assert.deepEqual(code.changes.map((f) => [f.path, f.label, f.staged, f.migration?.version]), [
    ['src/a.ts', 'Adicionado', true, undefined],
    ['d.ts', 'Conflito', false, undefined],
    ['supabase/migrations/1_velha.sql', 'Modificado', false, undefined],
    ['supabase/migrations/2_nova.sql', 'Não rastreado', false, '2'],
  ]);
  const html = renderToStaticMarkup(<App view={{ blocks: { code } }} send={() => {}} update={() => {}} />);
  for (const text of ['O push vai direto para produção', '1 alteração sem commit', 'Compartilhado', '4 arquivos alterados']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('<select'));
});

test('em um monorepo, as migrations são as da pasta aberta', async () => {
  workspace.workspaceFolders = [{ uri: uri('/app/web') }];
  const untrackedChanges = [change('/app/web/supabase/migrations/2_b.sql', Status.UNTRACKED), change('/app/supabase/migrations/1_a.sql', Status.UNTRACKED)];
  const repo = repository('/app', main, { untrackedChanges });
  const code = await (await connect([repo], { getRepository: () => ({ ...repo }) })).git.state();
  assert.ok(code.status === 'ready' && code.linked);
  assert.deepEqual(code.changes.map((f) => f.migration?.version), ['2', undefined]);
});

test('trata sem Git, sem repositório, HEAD solto e sem commits', async () => {
  extensions.git = undefined;
  const missing = connectGit([], () => {});
  assert.equal((await missing.state()).status, 'loading');
  await flush();
  assert.equal((await missing.state()).status, 'error');

  assert.equal((await (await connect([])).git.state()).status, 'unconfigured');
  assert.equal((await (await connect([], { state: 'uninitialized' })).git.state()).status, 'loading');

  const read = async (HEAD: Branch | undefined) => {
    const code = await (await connect([repository('/app', HEAD)])).git.state();
    assert.ok(code.status === 'ready');
    return code;
  };
  assert.deepEqual((await read({ name: 'main' })).branches, []);
  const detached = await read({ commit: '1234567890' });
  assert.equal(detached.branch, undefined);
  const html = renderToStaticMarkup(<App view={{ blocks: { code: detached } }} send={() => {}} update={() => {}} />);
  assert.ok(html.includes('Você não está em nenhuma branch') && html.includes('1234567'));
});

test('com vários repositórios, começa pelo da pasta e permite trocar', async () => {
  const { git } = await connect([repository('/outro', { name: 'x', commit: '1' }), repository('/app', main)]);
  const code = await git.state();
  assert.ok(code.status === 'ready');
  assert.equal(code.branch, 'main');
  assert.deepEqual(code.repositories.map((r) => r.name), ['outro', 'app']);
  const html = renderToStaticMarkup(<App view={{ blocks: { code } }} send={() => {}} update={() => {}} />);
  assert.ok(html.includes('<select'));

  git.select('file:///outro');
  const other = await git.state();
  assert.ok(other.status === 'ready' && other.branch === 'x' && !other.linked);
  assert.equal(git.folderBranch(), 'main', 'o Deploy continua seguindo a pasta aberta');
});

test('avisa por eventos, inclusive de repositório aberto depois', async () => {
  const first = repository('/app', main);
  const { changes, open } = await connect([first]);
  const start = changes();
  first.changed();
  const second = repository('/novo', main);
  open(second);
  second.changed();
  assert.equal(changes() - start, 3);
});

test('clique abre o diff nativo com os lados certos', async () => {
  const { git } = await connect([
    repository('/app', main, {
      indexChanges: [
        change('/app/a', Status.INDEX_MODIFIED),
        change('/app/novo', Status.INDEX_RENAMED, '/app/velho'),
        change('/app/del', Status.INDEX_DELETED),
      ],
      workingTreeChanges: [change('/app/a', Status.MODIFIED), change('/app/u', Status.UNTRACKED)],
    }),
  ]);
  const open = async (path: string, staged: boolean) => {
    await git.openChange(`file://${path}`, staged);
    return [executed.at(-1), ...executedArgs.at(-1)!.slice(0, 2).map(String)];
  };
  assert.deepEqual(await open('/app/a', true), ['vscode.diff', '/app/a@HEAD', '/app/a@']);
  assert.deepEqual(await open('/app/a', false), ['vscode.diff', '/app/a@~', 'file:///app/a']);
  assert.deepEqual(await open('/app/novo', true), ['vscode.diff', '/app/velho@HEAD', '/app/novo@']);
  assert.deepEqual(await open('/app/del', true), ['vscode.open', '/app/del@HEAD']);
  assert.deepEqual(await open('/app/u', false), ['vscode.open', 'file:///app/u']);

  const before = executed.length;
  await git.openChange('file:///etc/passwd', false);
  assert.equal(executed.length, before, 'só abre arquivos da lista');
});
