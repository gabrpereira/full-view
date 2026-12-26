import type { SecretStorage } from 'vscode';
import type { BlockState, DeployState, LogState } from './messages';
import type { Target } from './supabase';
import { getSupabaseToken, getVercelToken, isValidRef } from './tokens';
import { loadBuildLog, loadDeploys } from './vercel';

const CONFIGURE_HINT = 'Execute o comando "Full View: Configurar".';

// O erro original é descartado de propósito: ele poderia carregar um segredo até a tela.
const orError = <T>(state: Promise<T>) =>
  state.catch((): BlockState => ({ status: 'error', message: 'Não foi possível ler os tokens salvos.' }));

async function readVercel<T>(
  secrets: SecretStorage,
  folder: string | undefined,
  load: (token: string, folder: string) => Promise<T>,
): Promise<T | BlockState> {
  if (!folder) return { status: 'unconfigured', message: 'Abra uma pasta para ver os deploys.' };
  const token = await getVercelToken(secrets);
  return token
    ? load(token, folder)
    : { status: 'unconfigured', message: `Falta o token da Vercel. ${CONFIGURE_HINT}`, reconfigure: true };
}

export const withVercel = <T>(...args: Parameters<typeof readVercel<T>>) => orError(readVercel<T>(...args));

export const deployState = (secrets: SecretStorage, folder?: string, branch?: string): Promise<DeployState> =>
  withVercel<DeployState>(secrets, folder, (token, path) => loadDeploys(token, path, branch));

export const logState = (secrets: SecretStorage, folder: string | undefined, id: string): Promise<LogState> =>
  withVercel<LogState>(secrets, folder, (token, path) => loadBuildLog(token, path, id));

async function readTarget<T>(secrets: SecretStorage, ref: string, load: (target: Target) => Promise<T>): Promise<T | BlockState> {
  if (!ref) {
    return { status: 'unconfigured', message: `Falta o ref do projeto Supabase. ${CONFIGURE_HINT}`, reconfigure: true };
  }
  if (!isValidRef(ref)) {
    return { status: 'error', message: `O ref do projeto Supabase nas configurações é inválido. ${CONFIGURE_HINT}` };
  }
  const token = await getSupabaseToken(secrets, ref);
  return token
    ? load({ token, ref })
    : { status: 'unconfigured', message: `Falta o token do Supabase para este projeto. ${CONFIGURE_HINT}`, reconfigure: true };
}

export const withSupabase = <T>(secrets: SecretStorage, ref: string, load: (target: Target) => Promise<T>) =>
  orError(readTarget(secrets, ref, load));
