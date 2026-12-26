import type { InputBoxOptions, SecretStorage } from 'vscode';

// Substitui o módulo "vscode", que só existe dentro do editor.
export const state = {
  answers: [] as (string | undefined)[],
  prompts: [] as InputBoxOptions[],
  messages: [] as string[],
  settings: {} as Record<string, unknown>,
  confirm: undefined as string | undefined,
};

export function reset() {
  Object.assign(state, { answers: [], prompts: [], messages: [], settings: {}, confirm: undefined });
}

const show = async (message: string) => {
  state.messages.push(message);
  return state.confirm;
};

// Painel falso: "listeners" guarda o que a extensão registrou, para o teste disparar os eventos.
export const listeners = {} as { message(message: unknown): void; viewState(): void; dispose(): void };
export const posted: { type: string; id?: string; state?: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
export const panel = {
  visible: true,
  reveal() {},
  onDidDispose: (listener: () => void) => {
    const previous = listeners.dispose;
    listeners.dispose = () => (previous?.(), listener());
  },
  onDidChangeViewState: (listener: () => void) => void (listeners.viewState = listener),
  webview: {
    html: '',
    cspSource: 'csp',
    asWebviewUri: (uri: unknown) => uri,
    onDidReceiveMessage: (listener: (message: unknown) => void) => void (listeners.message = listener),
    postMessage: async (message: { type: string }) => void posted.push(message),
  },
};

export const sidebar = { provider: undefined as unknown as { resolveWebviewView(view: unknown): void } };

const registered = new Map<string, () => unknown>();
export const executed: string[] = [];
export const executedArgs: unknown[][] = [];
export const commands = {
  registerCommand: (id: string, run: () => unknown) => void registered.set(id, run),
  executeCommand: async (id: string, ...args: unknown[]) => {
    executed.push(id);
    executedArgs.push(args);
    return registered.get(id)?.();
  },
};
export const extensions = {
  git: undefined as unknown,
  getExtension: () => (extensions.git ? { activate: async () => extensions.git } : undefined),
};
export class RelativePattern {
  constructor(
    readonly base: unknown,
    readonly pattern: string,
  ) {}
}
export const watcher = {
  create: () => {},
  onDidCreate: (listener: () => void) => void (watcher.create = listener),
  onDidDelete: () => {},
};
export const opened: unknown[] = [];
export const Uri = {
  file: (path: string) => path, joinPath: (...parts: string[]) => parts.join('/') };
export const ViewColumn = { Active: -1 };
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };
export const window = {
  showInputBox: async (options: InputBoxOptions) => {
    state.prompts.push(options);
    return state.answers.shift();
  },
  showInformationMessage: show,
  showWarningMessage: show,
  showErrorMessage: show,
  createWebviewPanel: () => panel,
  registerWebviewViewProvider: (_id: string, provider: typeof sidebar.provider) => void (sidebar.provider = provider),
  showTextDocument: async (uri: unknown) => void opened.push(uri),
};
export const workspace = {
  workspaceFolders: [{ uri: {} }] as unknown[],
  onDidChangeConfiguration: () => {},
  createFileSystemWatcher: () => watcher,
  getConfiguration: () => ({
    inspect: (key: string) => ({ workspaceValue: state.settings[key] }),
    update: async (key: string, value: unknown, target: number) => {
      if (target !== ConfigurationTarget.Workspace) throw new Error('alvo errado');
      state.settings[key] = value;
    },
  }),
};

export function fakeSecrets(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const secrets = {
    get: async (key: string) => data.get(key),
    store: async (key: string, value: string) => void data.set(key, value),
    delete: async (key: string) => void data.delete(key),
    onDidChange: () => {},
  } as unknown as SecretStorage;
  return { data, secrets };
}
