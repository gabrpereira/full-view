import { type Change, type Commit, type Repository, Status } from './git-api';
import type { Branch, MigrationFile } from './messages';
import { parseMigration } from './migrations';
import { toTitle } from './title';

const RECENT = 30 * 24 * 60 * 60 * 1000;
/** Cada leitura abre processos do Git: poucas por vez. */
const BATCH = 8;

const NEW_FILE = new Set([
  Status.INDEX_ADDED,
  Status.INDEX_RENAMED,
  Status.INDEX_COPIED,
  Status.UNTRACKED,
  Status.INTENT_TO_ADD,
  Status.INTENT_TO_RENAME,
]);

export const relativePath = (root: string, { uri: { path } }: Change) =>
  path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;

/** A migration que este arquivo novo cria, se ele estiver em supabase/migrations. */
export function newMigration(folder: string, change: Change): MigrationFile | undefined {
  const file = /^supabase\/migrations\/([^/]+)$/.exec(relativePath(folder, change))?.[1];
  return file && NEW_FILE.has(change.status) ? parseMigration(file) : undefined;
}

const isMerge = ({ parents }: Commit) => parents.length > 1;

type Heads = { local?: string; remote?: string };

export function createBranchReader() {
  // As chaves são hashes, então o resultado nunca muda: um evento do Git só relê o que é novo.
  const cache = new Map<string, Promise<unknown>>();
  function once<T>(key: string, read: () => Promise<T>): Promise<T> {
    let result = cache.get(key) as Promise<T> | undefined;
    if (!result) {
      if (cache.size > 2000) cache.clear();
      result = read();
      cache.set(key, result);
      result.catch(() => cache.delete(key));
    }
    return result;
  }

  async function describe(repository: Repository, folder: string, name: string, { local, remote }: Heads, main: string): Promise<Branch | undefined> {
    const range = (from: string, to: string, reverse = false) =>
      from === to ? Promise.resolve([]) : repository.log({ range: `${from}..${to}`, reverse });

    const ahead = local && remote ? await range(remote, local) : [];
    // Sem nada a enviar, o remoto tem tudo o que há aqui e pode ter mais.
    const tip = local && (!remote || ahead.length) ? local : remote!;
    const own = await range(main, tip);
    const merged = !own.length;

    let base = main;
    let commits = own;
    let date = own[0]?.commitDate;
    if (merged) {
      const last = await repository.getCommit(tip);
      const merge = (await range(tip, main, true)).find(({ parents }) => parents.slice(1).includes(tip));
      // A ponta é um merge que já era da main: a branch saiu dela e não tem trabalho próprio.
      if (!merge && isMerge(last)) return undefined;
      base = merge ? merge.parents[0] : last.parents[0];
      commits = isMerge(last) ? await range(base, tip) : [last];
      date = (merge ?? last).commitDate;
    }
    const changes = base
      ? await repository.diffBetween(base, tip).catch(async (reason) => {
          if (await repository.getMergeBase(base, tip)) throw reason;
          // Sem histórico em comum não há o que comparar: o cartão aparece sem arquivos e as outras branches seguem.
          return [];
        })
      : [];
    const inAhead = new Set(ahead.map(({ hash }) => hash));
    return {
      name,
      title: toTitle((commits.find((commit) => !isMerge(commit)) ?? commits[0])?.message ?? name),
      date: date?.getTime() ?? 0,
      tip,
      // Commits que já estão na main não contam: chegaram ao remoto por ela.
      toPush: remote ? own.filter(({ hash }) => inAhead.has(hash)).length : own.length,
      merged,
      files: changes.map((change) => relativePath(repository.rootUri.path, change)),
      migrations: changes.flatMap((change) => newMigration(folder, change) ?? []),
    };
  }

  return async function readBranches(repository: Repository, folder: string, all: boolean, productionSha?: string) {
    const { HEAD, remotes } = repository.state;
    const remoteName = remotes.find(({ name }) => name === 'origin')?.name ?? remotes[0]?.name;
    // Da mais recente para a mais antiga, então o primeiro commit visto de cada nome é o mais novo.
    const refs = await repository.getRefs({ pattern: ['refs/heads', 'refs/remotes'], sort: 'committerdate' });
    const heads = new Map<string, Heads & { newest: string }>();
    for (const { name: fullName, commit, remote } of refs) {
      if (!fullName || !commit || (remote && remote !== remoteName)) continue;
      const name = remote ? fullName.slice(remote.length + 1) : fullName;
      if (remote && name === 'HEAD') continue;
      heads.set(name, { newest: commit, ...heads.get(name), [remote ? 'remote' : 'local']: commit });
    }

    const main = ['main', 'master'].find((name) => heads.has(name));
    const branchNames = [...heads.keys()];
    if (!main) return { branches: [], branchNames, older: 0 };
    // Os merges feitos no GitHub aparecem primeiro na main do remoto.
    const mainHead = (heads.get(main)!.remote ?? heads.get(main)!.local)!;

    const since = Date.now() - RECENT;
    const isRecent = async (name: string) => {
      const hash = heads.get(name)!.newest;
      const { commitDate } = await once(hash, () => repository.getCommit(hash));
      return (commitDate?.getTime() ?? 0) >= since;
    };
    const root = repository.rootUri.path;
    const branches: Branch[] = [];
    let older = 0;
    // A branch aberta vem primeiro e sempre aparece.
    const queue = [...branchNames].sort((a, b) => Number(b === HEAD?.name) - Number(a === HEAD?.name));
    for (let i = 0; i < queue.length; i += BATCH) {
      const batch = queue.slice(i, i + BATCH);
      const shown = await Promise.all(batch.map((name) => all || name === HEAD?.name || isRecent(name)));
      const found = await Promise.all(
        batch
          .filter((_, k) => shown[k])
          .map((name) => {
            const { local, remote } = heads.get(name)!;
            return once([root, folder, name, local, remote, mainHead].join('\0'), () =>
              describe(repository, folder, name, { local, remote }, mainHead),
            );
          }),
      );
      // A própria main só vira cartão quando tem commits a enviar.
      branches.push(...found.filter((branch) => branch !== undefined).filter(({ name, merged }) => name !== main || !merged));
      older += shown.filter((value) => !value).length;
      if (!shown.includes(true)) {
        older += queue.length - i - batch.length;
        break;
      }
    }

    // O hash vem da Vercel e entra como argumento do Git.
    const unpublished =
      productionSha && /^[0-9a-f]{40}$/.test(productionSha)
        ? await once(`${productionSha}..${mainHead}`, () =>
            productionSha === mainHead ? Promise.resolve([]) : repository.log({ range: `${productionSha}..${mainHead}` }),
          ).then(
            (commits) => commits.map(({ hash }) => hash),
            // O commit em produção ainda não foi baixado para este computador.
            () => undefined,
          )
        : undefined;
    return { main, branches, branchNames, older, unpublished };
  };
}
