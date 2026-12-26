// Recorte da API pública da extensão vscode.git, só com o que o Full View usa e sem nenhum método de escrita.
// Fonte: https://github.com/microsoft/vscode/blob/1.104.3/extensions/git/src/api/git.d.ts
import type { Event, Uri } from 'vscode';

export const enum Status {
  INDEX_MODIFIED,
  INDEX_ADDED,
  INDEX_DELETED,
  INDEX_RENAMED,
  INDEX_COPIED,

  MODIFIED,
  DELETED,
  UNTRACKED,
  IGNORED,
  INTENT_TO_ADD,
  INTENT_TO_RENAME,
  TYPE_CHANGED,

  ADDED_BY_US,
  ADDED_BY_THEM,
  DELETED_BY_US,
  DELETED_BY_THEM,
  BOTH_ADDED,
  BOTH_DELETED,
  BOTH_MODIFIED,
}

export interface Change {
  readonly uri: Uri;
  readonly originalUri: Uri;
  readonly status: Status;
}

export interface Branch {
  readonly name?: string;
  readonly commit?: string;
  readonly upstream?: { readonly remote: string; readonly name: string };
  readonly ahead?: number;
  readonly behind?: number;
}

export interface Commit {
  readonly hash: string;
  readonly message: string;
  readonly parents: string[];
  readonly commitDate?: Date;
}

/** Em branch remota, o nome inclui o remoto ("origin/main"). */
export interface Ref {
  readonly name?: string;
  readonly commit?: string;
  readonly remote?: string;
}

export interface Repository {
  readonly rootUri: Uri;
  readonly state: {
    readonly HEAD: Branch | undefined;
    readonly remotes: readonly { readonly name: string }[];
    readonly mergeChanges: Change[];
    readonly indexChanges: Change[];
    readonly workingTreeChanges: Change[];
    readonly untrackedChanges: Change[];
    readonly onDidChange: Event<void>;
  };
  getRefs(query: { readonly pattern: string[]; readonly sort: 'committerdate' }): Promise<Ref[]>;
  getCommit(ref: string): Promise<Commit>;
  /** Com `reverse`, traz só os commits que descendem do início do intervalo, do mais antigo ao mais novo. */
  log(options: { readonly range: string; readonly reverse?: boolean }): Promise<Commit[]>;
  /** Compara `ref2` com o ponto em que ela saiu de `ref1`. */
  diffBetween(ref1: string, ref2: string): Promise<Change[]>;
  diffWithHEAD(path: string): Promise<string>;
  diffIndexWithHEAD(path: string): Promise<string>;
  getMergeBase(ref1: string, ref2: string): Promise<string | undefined>;
}

export interface API {
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: Event<unknown>;
  readonly repositories: Repository[];
  readonly onDidOpenRepository: Event<Repository>;
  readonly onDidCloseRepository: Event<Repository>;
  toGitUri(uri: Uri, ref: string): Uri;
  getRepository(uri: Uri): Repository | null;
}

export interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: Event<boolean>;
  getAPI(version: 1): API;
}
