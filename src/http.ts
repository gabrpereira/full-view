import type { BlockState } from './messages';

/** Falha já traduzida para a tela. Nunca carrega o erro original, que poderia conter o token. */
export class Failure extends Error {
  constructor(
    readonly state: BlockState,
    readonly httpStatus?: number,
  ) {
    super();
  }
}

export const fail = (message: string, extra?: { reconfigure?: boolean; retryAt?: number }, httpStatus?: number) =>
  new Failure({ status: 'error', message, ...extra }, httpStatus);

export const toState = (reason: unknown): BlockState =>
  (reason instanceof Failure ? reason : fail('O serviço enviou uma resposta inesperada.')).state;

const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' });

function retryTime(headers: Headers) {
  const seconds = Number(headers.get('retry-after'));
  if (seconds > 0) return Date.now() + seconds * 1000;
  // Na Vercel, x-ratelimit-reset é um horário em segundos desde 1970; no Supabase, são os segundos restantes.
  const reset = Number(headers.get('x-ratelimit-reset'));
  const time = reset > 1e9 ? reset * 1000 : Date.now() + reset * 1000;
  return time > Date.now() ? time : Date.now() + 60_000;
}

// Única rota com POST permitida na V1 (ver CLAUDE.md).
const READ_ONLY_QUERY = /^\/v1\/projects\/[a-z]{20}\/database\/query\/read-only$/;

type Options = { params?: Record<string, string | undefined>; body?: unknown; timeout?: number };

export function createClient(service: string, baseUrl: string) {
  // Depois de um 429, nenhuma consulta sai antes deste horário, venha do ciclo automático ou de um clique.
  let blockedUntil = 0;

  const rateLimited = () =>
    fail(
      `Muitas consultas (${service}). As consultas voltam depois das ${timeFormat.format(blockedUntil)}.`,
      { retryAt: blockedUntil },
      429,
    );

  return async function request<T>(token: string, path: string, { params = {}, body, timeout = 15_000 }: Options = {}) {
    if (body !== undefined && !READ_ONLY_QUERY.test(path)) throw fail('Consulta não permitida.');
    if (Date.now() < blockedUntil) throw rateLimited();
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);

    let response: Response;
    try {
      response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw fail(`Não foi possível consultar o serviço ${service}. Verifique sua conexão.`);
    }
    const { status } = response;
    if (status === 429) {
      blockedUntil = Math.max(blockedUntil, retryTime(response.headers));
      throw rateLimited();
    }
    if (status === 401 || status === 403) throw fail('Token inválido ou sem acesso.', { reconfigure: true }, status);
    if (status === 404) throw fail(`${service}: projeto ou item não encontrado.`, undefined, status);
    if (!response.ok) throw fail(`${service}: a consulta falhou com o erro ${status}.`, undefined, status);
    try {
      return { status, data: (await response.json()) as T };
    } catch {
      throw fail(`Não foi possível ler a resposta do serviço ${service}.`, undefined, status);
    }
  };
}
