import type { SecretStorage } from 'vscode';

export const VERCEL_KEY = 'vercelToken';
// Um único segredo com o mapa ref → token: o SecretStorage do VSCode 1.104 não lista
// chaves, e assim "Remover tokens" alcança os tokens de todos os projetos.
export const SUPABASE_KEY = 'supabaseTokens';

export const isValidRef = (ref: string) => /^[a-z]{20}$/.test(ref);

async function readSupabaseTokens(secrets: SecretStorage): Promise<Record<string, string>> {
  return JSON.parse((await secrets.get(SUPABASE_KEY)) ?? '{}');
}

export async function getVercelToken(secrets: SecretStorage) {
  return secrets.get(VERCEL_KEY);
}

export async function getSupabaseToken(secrets: SecretStorage, ref: string): Promise<string | undefined> {
  return (await readSupabaseTokens(secrets))[ref];
}

export async function saveVercelToken(secrets: SecretStorage, token: string) {
  await secrets.store(VERCEL_KEY, token);
}

export async function saveSupabaseToken(secrets: SecretStorage, ref: string, token: string) {
  const tokens = await readSupabaseTokens(secrets);
  await secrets.store(SUPABASE_KEY, JSON.stringify({ ...tokens, [ref]: token }));
}

export async function removeAllTokens(secrets: SecretStorage) {
  await secrets.delete(VERCEL_KEY);
  await secrets.delete(SUPABASE_KEY);
}
