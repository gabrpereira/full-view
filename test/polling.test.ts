import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { ExtensionContext } from 'vscode';
import { activate } from '../src/extension';
import { commands, executed, fakeSecrets, listeners, panel, posted, sidebar, workspace } from './vscode-stub';

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
};

const deploys = () => posted.filter(({ id }) => id === 'deploy').length;
const migrations = () => posted.filter(({ id }) => id === 'migrations').length;

test('Deploy atualiza a cada 10 segundos e migrations a cada 30, só com o painel visível', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  workspace.workspaceFolders = [];
  const { secrets } = fakeSecrets();
  activate({ secrets, extensionUri: 'ext', subscriptions: [] } as unknown as ExtensionContext);
  await commands.executeCommand('fullView.open');
  const pass = async (ms: number) => {
    mock.timers.tick(ms);
    await flush();
    return deploys();
  };

  listeners.message({ type: 'ready' });
  await flush();
  assert.equal(deploys(), 1);
  assert.equal(await pass(9_999), 1);
  assert.equal(await pass(1), 2);
  assert.equal(await pass(10_000), 3);
  assert.equal(migrations(), 1);
  await pass(10_000);
  assert.equal(migrations(), 2);

  panel.visible = false;
  listeners.viewState();
  assert.equal(await pass(120_000), 4);
  assert.equal(migrations(), 2);

  panel.visible = true;
  listeners.message({ type: 'ready' });
  await flush();
  assert.equal(deploys(), 5);
  assert.equal(await pass(10_000), 6);

  listeners.message({ type: 'configure' });
  assert.equal(executed.at(-1), 'fullView.configure');

  listeners.dispose();
  assert.equal(await pass(120_000), 6);

  // O ícone abre a tela inteira. Se a barra continuar visível, ela funciona sozinha, sem a aba.
  const closed = listeners.dispose;
  const events = {} as { message(message: unknown): void; visibility(): void };
  const received: { id?: string }[] = [];
  const view = {
    visible: true,
    onDidDispose: () => {},
    onDidChangeVisibility: (listener: () => void) => void (events.visibility = listener),
    webview: {
      ...panel.webview,
      onDidReceiveMessage: (listener: typeof events.message) => void (events.message = listener),
      postMessage: async (message: { id?: string }) => void received.push(message),
    },
  };
  const inSidebar = async (ms: number) => {
    await pass(ms);
    return received.filter(({ id }) => id === 'deploy').length;
  };
  sidebar.provider.resolveWebviewView(view);
  await flush();
  assert.equal(executed.at(-1), 'workbench.view.explorer');
  assert.ok(listeners.dispose !== closed, 'o ícone abre a tela inteira');
  listeners.dispose();
  events.message({ type: 'ready' });
  await flush();
  assert.equal(await inSidebar(10_000), 2);
  view.visible = false;
  events.visibility();
  assert.equal(await inSidebar(120_000), 2);
  view.visible = true;
  events.visibility();
  await flush();
  assert.ok(executed.filter((id) => id === 'workbench.view.explorer').length === 2, 'cada clique abre de novo');
  listeners.dispose();
  assert.equal(deploys(), 6, 'a aba fechada não recebe mais nada');
  mock.timers.reset();
});
