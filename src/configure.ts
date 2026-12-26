import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { getSupabaseToken, getVercelToken, isValidRef, removeAllTokens, saveSupabaseToken, saveVercelToken } from './tokens';

export const REF_SETTING = 'fullView.supabaseProjectRef';

/** Ref que o comando "supabase link" deixou na pasta aberta. */
function linkedRef() {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  try {
    const ref = folder ? readFileSync(join(folder, 'supabase', '.temp', 'project-ref'), 'utf8').trim() : '';
    return isValidRef(ref) ? ref : '';
  } catch {
    return '';
  }
}

/** Um valor vazio salvo no workspace é a escolha de não usar o Supabase. */
export function getRef() {
  const saved = vscode.workspace.getConfiguration().inspect<string>(REF_SETTING);
  return (saved?.workspaceValue ?? saved?.globalValue)?.trim() ?? linkedRef();
}

async function ask(options: vscode.InputBoxOptions) {
  // ignoreFocusOut: a pessoa vai ao navegador copiar o token e volta.
  return (await vscode.window.showInputBox({ ignoreFocusOut: true, ...options }))?.trim();
}

const askToken = (title: string, where: string, saved: boolean) =>
  ask({
    title,
    password: true,
    prompt: `Crie em ${where}. ${saved ? 'Deixe em branco para manter o token salvo.' : 'Deixe em branco para pular.'}`,
  });

export async function configure(secrets: vscode.SecretStorage) {
  if (!vscode.workspace.workspaceFolders?.length) {
    void vscode.window.showWarningMessage('Full View: abra uma pasta antes de configurar.');
    return;
  }
  try {
    // Esc em qualquer passo cancela tudo; por isso só salva no final.
    const vercelToken = await askToken(
      'Token da Vercel',
      'vercel.com/account/settings/tokens',
      !!(await getVercelToken(secrets)),
    );
    if (vercelToken === undefined) return;

    const ref = await ask({
      title: 'Ref do projeto Supabase',
      prompt: 'É o código que aparece em supabase.com/dashboard/project/<ref>. Deixe em branco para não usar o Supabase.',
      value: getRef(),
      validateInput: (value) =>
        !value.trim() || isValidRef(value.trim()) ? undefined : 'O ref tem exatamente 20 letras minúsculas.',
    });
    if (ref === undefined) return;

    let supabaseToken: string | undefined = '';
    if (ref) {
      supabaseToken = await askToken(
        `Token do Supabase para ${ref}`,
        'supabase.com/dashboard/account/tokens',
        !!(await getSupabaseToken(secrets, ref)),
      );
      if (supabaseToken === undefined) return;
    }

    await vscode.workspace
      .getConfiguration()
      .update(REF_SETTING, ref || (linkedRef() ? '' : undefined), vscode.ConfigurationTarget.Workspace);
    if (vercelToken) await saveVercelToken(secrets, vercelToken);
    if (supabaseToken) await saveSupabaseToken(secrets, ref, supabaseToken);
    void vscode.window.showInformationMessage('Full View: configuração salva.');
  } catch {
    // Sem detalhes do erro: ele poderia conter um token.
    void vscode.window.showErrorMessage('Full View: não foi possível salvar a configuração.');
  }
}

export async function removeTokens(secrets: vscode.SecretStorage) {
  const confirm = 'Remover';
  const answer = await vscode.window.showWarningMessage(
    'Remover os tokens do Full View?',
    { modal: true, detail: 'Apaga o token da Vercel e os tokens do Supabase de todos os projetos. O ref continua nas configurações.' },
    confirm,
  );
  if (answer !== confirm) return;
  try {
    await removeAllTokens(secrets);
    void vscode.window.showInformationMessage('Full View: tokens removidos.');
  } catch {
    void vscode.window.showErrorMessage('Full View: não foi possível remover os tokens.');
  }
}
