export type BlockState =
  | { status: 'loading' }
  | { status: 'empty' | 'error' | 'unconfigured' | 'unavailable'; message: string; reconfigure?: boolean; retryAt?: number; /** A pasta não está ligada à Vercel. */ semVercel?: boolean };

/** migration existe só quando o arquivo é uma migration nova. */
export type GitFile = { uri: string; path: string; label: string; staged: boolean; migration?: MigrationFile; resumo?: string };
export type MigrationFile = { version: string; name: string; file: string };

export type Branch = {
  name: string;
  title: string;
  date: number;
  /** Hash completo do commit mais novo da branch. */
  tip: string;
  toPush: number;
  merged: boolean;
  files: string[];
  migrations: MigrationFile[];
};

export type CodeState =
  | BlockState
  | {
      status: 'ready';
      root: string;
      repositories: { root: string; name: string }[];
      /** Ausente com HEAD solto. */
      branch?: string;
      /** Ausente em repositório sem commits. */
      head?: string;
      /** Só o repositório da pasta aberta tem ligação com a Vercel e o Supabase. */
      linked: boolean;
      /** Ausente quando não há main nem master. */
      main?: string;
      changes: GitFile[];
      branches: Branch[];
      /** Todas as branches, inclusive as que não foram lidas por serem antigas. */
      branchNames: string[];
      older: number;
      all: boolean;
      /** Commits da main fora da produção atual. Ausente quando não dá para saber. */
      unpublished?: string[];
    };

export type Deploy = {
  id: string;
  state: string;
  target: string;
  createdAt: number;
  branch?: string;
  commit?: string;
  sha?: string;
  currentProduction: boolean;
};

export type DeployState = BlockState | { status: 'ready'; deploys: Deploy[] };

/** errorIndex é -1 quando nenhuma linha parece ser de erro. */
export type LogState = BlockState | { status: 'ready'; lines: string[]; errorIndex: number };

export type ProjectState =
  | BlockState
  | { status: 'ready'; name: string; kind: 'active' | 'paused' | 'transition' | 'problem'; label: string };

/** pending: só na pasta. remote: só no banco. file existe apenas quando há arquivo local. */
export type Migration = { version: string; name: string; situation: 'pending' | 'remote' | 'applied'; file?: string };

export type MigrationsState = BlockState | { status: 'ready'; migrations: Migration[] };

export type Table = { schema: string; name: string; oid: string; rls: boolean };
export type TablesState = BlockState | { status: 'ready'; tables: Table[] };

export type Column = { name: string; type: string; required: boolean; primaryKey: boolean };
export type TableState =
  | BlockState
  | { status: 'ready'; columns: Column[]; rows: (string | null)[][]; hasNext: boolean };

export type Blocks = {
  code: CodeState;
  deploy: DeployState;
  project: ProjectState;
  migrations: MigrationsState;
  tables: TablesState;
};
export type BlockId = keyof Blocks;

export type ToWebview =
  | { [K in BlockId]: { type: 'block'; id: K; state: Blocks[K] } }[BlockId]
  | { type: 'log'; id: string; state: LogState }
  | { type: 'table'; schema: string; name: string; page: number; state: TableState };

export type ToExtension =
  | { type: 'ready' }
  | { type: 'configure' }
  | { type: 'selectRepository'; root: string }
  | { type: 'openChange'; uri: string; staged: boolean }
  | { type: 'openLog'; id: string }
  | { type: 'refreshAll' }
  | { type: 'showBranches'; all: boolean }
  | { type: 'openMigration'; file: string }
  | { type: 'openTable'; schema: string; name: string; page: number };
