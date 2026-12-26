import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { deployState, logState, withSupabase } from './blocks';
import { connectGit } from './code';
import { getRef, REF_SETTING } from './configure';
import { testConnections } from './connections';
import { renderHtml } from './html';
import type { BlockId, Blocks, ProjectState, Table, TableState, ToExtension, ToWebview } from './messages';
import { loadMigrations, localMigrations, migrationPath } from './migrations';
import { loadProject, unavailable } from './supabase';
import { loadTable, loadTables } from './tables';

const DEPLOY_INTERVAL = 10_000;
const MIGRATIONS_INTERVAL = 30_000;

// shortcut: só a primeira pasta do workspace, rever se for preciso suportar várias pastas.
const getFolder = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

export function createPanel({ extensionUri, secrets, subscriptions }: vscode.ExtensionContext) {
  let panel: vscode.WebviewPanel | undefined;
  /** A barra lateral e a aba em tela inteira mostram os mesmos dados. */
  const screens = new Set<vscode.WebviewPanel | vscode.WebviewView>();
  let deployTimer: NodeJS.Timeout | undefined;
  let deployBranch: string | undefined;
  let supabaseTimer: NodeJS.Timeout | undefined;
  let migrationsTimer: NodeJS.Timeout | undefined;
  let folderTimer: NodeJS.Timeout | undefined;
  /** Tabelas que o banco listou: as únicas que podem ser abertas. */
  let tables: Table[] = [];
  let project: Promise<ProjectState> = Promise.resolve({ status: 'loading' });
  const runs: Partial<Record<BlockId, number>> = {};

  const isVisible = () => [...screens].some(({ visible }) => visible);
  const post = (message: ToWebview) => screens.forEach(({ webview }) => void webview.postMessage(message));

  /** Cada bloco carrega sozinho: um lento ou com falha não segura os outros. */
  async function load<K extends BlockId>(id: K, read: () => Promise<Blocks[K]>) {
    // Oculta, a tela é descartada pelo VSCode e envia "ready" ao voltar.
    if (!isVisible()) return;
    const run = (runs[id] ?? 0) + 1;
    runs[id] = run;
    const state = await read();
    // Uma leitura antiga e lenta não pode sobrescrever uma mais nova.
    if (runs[id] === run) post({ type: 'block', id, state } as ToWebview);
    return state;
  }

  const refreshCode = () => load('code', git.state);

  async function refreshDeploy() {
    clearTimeout(deployTimer);
    deployBranch = git.folderBranch();
    const deploy = await load('deploy', () => deployState(secrets, getFolder(), deployBranch));
    // Numa falha passageira da Vercel, o commit em produção continua sendo o último conhecido.
    if (deploy?.status === 'ready' && git.setProduction(deploy.deploys.find((item) => item.currentProduction)?.sha)) void refreshCode();
    clearTimeout(deployTimer);
    if (isVisible()) deployTimer = setTimeout(refreshDeploy, DEPLOY_INTERVAL);
  }

  async function refreshMigrations() {
    clearTimeout(migrationsTimer);
    const state = await load('migrations', async () => {
      const folder = getFolder();
      if (!folder) return { status: 'unconfigured', message: 'Abra uma pasta para ver as migrations.' };
      return unavailable(await project) ?? withSupabase(secrets, getRef(), (target) => loadMigrations(target, folder));
    });
    clearTimeout(migrationsTimer);
    if (isVisible()) migrationsTimer = setTimeout(refreshMigrations, MIGRATIONS_INTERVAL);
    return state;
  }

  const refreshTables = () =>
    load('tables', async () => {
      const state = unavailable(await project) ?? (await withSupabase(secrets, getRef(), loadTables));
      tables = state.status === 'ready' ? state.tables : [];
      return state;
    });

  async function openTable(schema: string, name: string, page: number) {
    const table = tables.find((item) => item.schema === schema && item.name === name);
    const state: TableState = table
      ? await withSupabase(secrets, getRef(), (target) => loadTable(target, table, page))
      : { status: 'error', message: 'Esta tabela não está mais na lista. Clique em Atualizar tudo.' };
    post({ type: 'table', schema, name, page, state });
  }

  async function refreshSupabase() {
    clearTimeout(supabaseTimer);
    if (!isVisible()) return;
    project = withSupabase(secrets, getRef(), loadProject);
    const states = await Promise.all([load('project', () => project), refreshMigrations(), refreshTables()]);
    // Depois de um 429, tenta de novo sozinho, só quando o serviço permitir.
    const retryAt = Math.max(...states.map((state) => (state && 'retryAt' in state && state.retryAt) || 0));
    clearTimeout(supabaseTimer);
    if (retryAt && isVisible()) supabaseTimer = setTimeout(refreshSupabase, retryAt - Date.now());
  }

  function stopTimers() {
    clearTimeout(deployTimer);
    clearTimeout(supabaseTimer);
    clearTimeout(migrationsTimer);
  }

  function refreshAll() {
    void refreshCode();
    void refreshDeploy();
    void refreshSupabase();
  }

  const git = connectGit(subscriptions, () => {
    void refreshCode();
    if (git.folderBranch() !== deployBranch) void refreshDeploy();
  });

  async function openMigration(file: string) {
    const folder = getFolder();
    try {
      // O nome vem da webview: só abre o que está mesmo na pasta de migrations.
      if (!folder || !(await localMigrations(folder)).some((item) => item.file === file)) return;
      await vscode.window.showTextDocument(vscode.Uri.file(migrationPath(folder, file)));
    } catch {
      void vscode.window.showErrorMessage('Full View: não foi possível abrir esta migration.');
    }
  }

  function watchMigrations() {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return;
    // Inclui as pastas, para notar quando elas são criadas ou apagadas inteiras.
    const pattern = '{supabase,supabase/migrations,supabase/migrations/*.sql}';
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, pattern));
    const onChange = () => {
      // Trocar de branch muda vários arquivos de uma vez.
      clearTimeout(folderTimer);
      folderTimer = setTimeout(refreshMigrations, 500);
    };
    // Editar o conteúdo não muda a comparação, que é só pela versão.
    subscriptions.push(watcher, watcher.onDidCreate(onChange), watcher.onDidDelete(onChange));
  }
  watchMigrations();

  async function onMessage(message: ToExtension | undefined) {
    switch (message?.type) {
      case 'ready':
        return refreshAll();
      case 'configure':
        return void vscode.commands.executeCommand('fullView.configure');
      case 'selectRepository':
        git.select(message.root);
        return refreshCode();
      case 'openChange':
        return git.openChange(message.uri, message.staged);
      case 'openLog': {
        const id = String(message.id);
        return post({ type: 'log', id, state: await logState(secrets, getFolder(), id) });
      }
      case 'refreshAll':
        return refreshAll();
      case 'showBranches':
        git.showAll(message.all === true);
        return refreshCode();
      case 'openMigration':
        return openMigration(message.file);
      case 'openTable':
        return openTable(message.schema, message.name, message.page);
    }
  }

  subscriptions.push(
    secrets.onDidChange(refreshAll),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(REF_SETTING)) return;
      // Fecha a tabela aberta, que é do projeto anterior.
      tables = [];
      post({ type: 'block', id: 'tables', state: { status: 'loading' } });
      void refreshSupabase();
    }),
  );

  /** O Git do VSCode pode ainda estar procurando repositórios logo após abrir a janela. */
  async function readGit() {
    for (let i = 0; i < 20 && (await git.state()).status === 'loading'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return git.state();
  }

  async function test() {
    const detail = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Full View: testando conexões…' },
      () => testConnections(secrets, getFolder(), getRef(), readGit),
    );
    void vscode.window.showInformationMessage('Full View: conexões', { modal: true, detail });
  }

  function stopIfHidden() {
    if (!isVisible()) stopTimers();
  }

  function show(screen: vscode.WebviewPanel | vscode.WebviewView) {
    const { webview } = screen;
    const dist = vscode.Uri.joinPath(extensionUri, 'dist');
    screens.add(screen);
    screen.onDidDispose(() => {
      screens.delete(screen);
      stopIfHidden();
    });
    webview.options = { enableScripts: true, localResourceRoots: [dist] };
    webview.onDidReceiveMessage(onMessage);
    webview.html = renderHtml({
      nonce: randomBytes(16).toString('hex'),
      cspSource: webview.cspSource,
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString(),
      styleUri: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'style.css')).toString(),
    });
  }

  function open() {
    if (panel) {
      panel.reveal();
      refreshAll();
      return;
    }
    panel = vscode.window.createWebviewPanel('fullView', 'Full View', vscode.ViewColumn.Active);
    panel.onDidDispose(() => void (panel = undefined));
    panel.onDidChangeViewState(stopIfHidden);
    show(panel);
  }

  /** O VSCode não deixa definir a largura da barra lateral, então o ícone leva à tela inteira. */
  async function openFromSidebar() {
    // Volta ao Explorador: com o Full View ainda na barra, clicar de novo no ícone só a fecharia.
    await vscode.commands.executeCommand('workbench.view.explorer');
    open();
  }

  subscriptions.push(
    vscode.window.registerWebviewViewProvider('fullView.sidebar', {
      resolveWebviewView(view) {
        view.onDidChangeVisibility(() => (view.visible ? void openFromSidebar() : stopIfHidden()));
        show(view);
        if (view.visible) void openFromSidebar();
      },
    }),
  );

  return { open, test };
}
