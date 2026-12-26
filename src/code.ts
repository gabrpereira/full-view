import * as vscode from 'vscode';
import { type API, type Change, type GitExtension, type Repository, Status } from './git-api';
import { createBranchReader, newMigration, relativePath } from './branches';
import type { CodeState, GitFile } from './messages';
import { summarize } from './summary';

/** Cada resumo pode abrir um processo do Git: poucos por vez. */
const BATCH = 8;
// shortcut: resume só as primeiras alterações, rever se for comum ter mais que isso sem commit.
const MAX_SUMMARIES = 48;

const LABELS: Partial<Record<Status, string>> = {
  [Status.INDEX_MODIFIED]: 'Modificado',
  [Status.INDEX_ADDED]: 'Adicionado',
  [Status.INDEX_DELETED]: 'Excluído',
  [Status.INDEX_RENAMED]: 'Renomeado',
  [Status.INDEX_COPIED]: 'Copiado',
  [Status.MODIFIED]: 'Modificado',
  [Status.DELETED]: 'Excluído',
  [Status.UNTRACKED]: 'Não rastreado',
  [Status.INTENT_TO_ADD]: 'Adicionado',
  [Status.INTENT_TO_RENAME]: 'Renomeado',
  [Status.TYPE_CHANGED]: 'Tipo alterado',
};

const unstagedChanges = ({ state }: Repository) => [
  ...state.mergeChanges,
  ...state.workingTreeChanges,
  ...state.untrackedChanges,
];

/** Lados do diff, com as mesmas referências que o painel de Controle do Código-Fonte usa. */
function diffSides(git: API, { uri, originalUri, status }: Change): vscode.Uri[] {
  switch (status) {
    case Status.INDEX_MODIFIED:
    case Status.INDEX_RENAMED:
      return [git.toGitUri(originalUri, 'HEAD'), git.toGitUri(uri, '')];
    case Status.INDEX_ADDED:
    case Status.INDEX_COPIED:
      return [git.toGitUri(uri, '')];
    case Status.INDEX_DELETED:
    case Status.DELETED:
      return [git.toGitUri(uri, 'HEAD')];
    case Status.MODIFIED:
      return [git.toGitUri(uri, '~'), uri];
    case Status.TYPE_CHANGED:
    case Status.INTENT_TO_RENAME:
      return [git.toGitUri(originalUri, 'HEAD'), uri];
    case Status.DELETED_BY_US:
      return [git.toGitUri(uri, '~1'), git.toGitUri(uri, '~3')];
    case Status.DELETED_BY_THEM:
      return [git.toGitUri(uri, '~1'), git.toGitUri(uri, '~2')];
    default:
      return [uri];
  }
}

export function connectGit(subscriptions: vscode.Disposable[], onChange: () => void) {
  let git: API | 'loading' | 'unavailable' = 'loading';
  let selectedRoot: string | undefined;
  let all = false;
  let productionSha: string | undefined;
  const readBranches = createBranchReader();

  const watch = ({ state }: Repository) => subscriptions.push(state.onDidChange(onChange));

  function connect(extension: GitExtension) {
    git = extension.enabled ? extension.getAPI(1) : 'unavailable';
    if (typeof git !== 'string') {
      git.repositories.forEach(watch);
      subscriptions.push(
        git.onDidChangeState(onChange),
        git.onDidCloseRepository(onChange),
        git.onDidOpenRepository((repository) => {
          watch(repository);
          onChange();
        }),
      );
    }
    onChange();
  }

  async function start() {
    try {
      const extension = await vscode.extensions.getExtension<GitExtension>('vscode.git')?.activate();
      if (!extension) throw new Error();
      subscriptions.push(extension.onDidChangeEnablement(() => connect(extension)));
      connect(extension);
    } catch {
      git = 'unavailable';
      onChange();
    }
  }
  void start();

  const folderRepository = () => {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    return typeof git !== 'string' && folder ? git.getRepository(folder) : null;
  };

  const current = () =>
    typeof git === 'string'
      ? undefined
      : (git.repositories.find(({ rootUri }) => rootUri.toString() === selectedRoot) ??
        folderRepository() ??
        git.repositories[0]);

  async function state(): Promise<CodeState> {
    if (git === 'unavailable') {
      return { status: 'error', message: 'O Git não está disponível. Verifique se ele está instalado e se a extensão Git do VSCode está ativa.' };
    }
    if (git === 'loading' || git.state === 'uninitialized') return { status: 'loading' };
    const repository = current();
    if (!repository) return { status: 'unconfigured', message: 'O VSCode não tem nenhum repositório Git aberto nesta pasta.' };

    try {
      const { rootUri, state } = repository;
      const root = rootUri.toString();
      // A API cria um objeto novo a cada leitura, então a comparação é pelo endereço.
      const linked = folderRepository()?.rootUri.toString() === root;
      const folder = linked ? vscode.workspace.workspaceFolders![0].uri.path : rootUri.path;
      const toFile = (staged: boolean) => (change: Change): GitFile => ({
        uri: change.uri.toString(),
        path: relativePath(rootUri.path, change),
        label: LABELS[change.status] ?? 'Conflito',
        staged,
        migration: newMigration(folder, change),
      });
      const files = [
        ...state.indexChanges.map((change) => ({ change, staged: true })),
        ...unstagedChanges(repository).map((change) => ({ change, staged: false })),
      ];
      const changes = files.map(({ change, staged }) => toFile(staged)(change));
      for (let i = 0; i < Math.min(files.length, MAX_SUMMARIES); i += BATCH) {
        await Promise.all(
          files.slice(i, i + BATCH).map(async ({ change, staged }, k) => {
            // Em conflito, o diff tem três lados e a contagem não diria nada.
            if (LABELS[change.status]) changes[i + k].resumo = await summarize(repository, change, staged);
          }),
        );
      }
      return {
        status: 'ready',
        root,
        repositories: git.repositories.map(({ rootUri }) => ({
          root: rootUri.toString(),
          name: rootUri.path.split('/').pop() || rootUri.path,
        })),
        branch: state.HEAD?.name,
        head: state.HEAD?.commit?.slice(0, 7),
        linked,
        changes,
        all,
        ...(await readBranches(repository, folder, all, linked ? productionSha : undefined)),
      };
    } catch {
      return { status: 'error', message: 'Não foi possível ler o repositório Git.' };
    }
  }

  async function openChange(uri: string, staged: boolean) {
    const repository = current();
    if (!repository || typeof git === 'string') return;
    const changes = staged ? repository.state.indexChanges : unstagedChanges(repository);
    const change = changes.find((item) => item.uri.toString() === uri);
    // A lista pode ter mudado entre o desenho da tela e o clique.
    if (!change) return;
    const [left, right] = diffSides(git, change);
    try {
      if (right) {
        const name = change.uri.path.split('/').pop();
        await vscode.commands.executeCommand('vscode.diff', left, right, `${name} (${staged ? 'staged' : 'não staged'})`);
      } else {
        await vscode.commands.executeCommand('vscode.open', left);
      }
    } catch {
      void vscode.window.showErrorMessage('Full View: não foi possível abrir este arquivo.');
    }
  }

  return {
    state,
    openChange,
    select: (root: string) => void (selectedRoot = root),
    showAll: (value: boolean) => void (all = value),
    /** Informa o commit em produção. Devolve se ele mudou. */
    setProduction(sha: string | undefined) {
      const changed = sha !== productionSha;
      productionSha = sha;
      return changed;
    },
    /** Branch do repositório da pasta aberta, que é o que está ligado ao deploy. */
    folderBranch: () => folderRepository()?.state.HEAD?.name,
  };
}
