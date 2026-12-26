import * as vscode from 'vscode';
import { configure, removeTokens } from './configure';
import { createPanel } from './panel';

export function activate(context: vscode.ExtensionContext) {
  const { secrets, subscriptions } = context;
  const { open, test } = createPanel(context);
  subscriptions.push(
    vscode.commands.registerCommand('fullView.open', open),
    vscode.commands.registerCommand('fullView.testConnections', test),
    vscode.commands.registerCommand('fullView.configure', () => configure(secrets)),
    vscode.commands.registerCommand('fullView.removeTokens', () => removeTokens(secrets)),
  );
}
