import { createClient, fail, toState } from './http';
import type { BlockState, ProjectState } from './messages';

export type Target = { token: string; ref: string };

const request = createClient('Supabase', 'https://api.supabase.com');

/** Todos os estados que a API de gerenciamento documenta em GET /v1/projects/{ref}. */
const STATUSES: Record<string, [kind: 'active' | 'paused' | 'transition' | 'problem', label: string]> = {
  ACTIVE_HEALTHY: ['active', 'Ativo'],
  ACTIVE_UNHEALTHY: ['active', 'Ativo, com instabilidade'],
  INACTIVE: ['paused', 'Pausado'],
  COMING_UP: ['transition', 'Em transição: iniciando'],
  GOING_DOWN: ['transition', 'Em transição: desligando'],
  PAUSING: ['transition', 'Em transição: pausando'],
  RESTORING: ['transition', 'Em transição: restaurando'],
  RESTARTING: ['transition', 'Em transição: reiniciando'],
  UPGRADING: ['transition', 'Em transição: atualizando'],
  RESIZING: ['transition', 'Em transição: redimensionando'],
  RIGHTSIZING: ['transition', 'Em transição: redimensionando'],
  PROMOTING: ['transition', 'Em transição: promovendo'],
  INIT_FAILED: ['problem', 'Falha ao iniciar'],
  RESTORE_FAILED: ['problem', 'Falha ao restaurar'],
  PAUSE_FAILED: ['problem', 'Falha ao pausar'],
  REMOVED: ['problem', 'Removido'],
};

export const getProject = ({ token, ref }: Target) =>
  request<{ name: string; status: string }>(token, `/v1/projects/${ref}`);

export const getMigrations = ({ token, ref }: Target) =>
  request<{ version: string; name?: string }[]>(token, `/v1/projects/${ref}/database/migrations`);

/** Consulta como supabase_read_only_user. O corpo da resposta não está na especificação: é a lista de linhas. */
export async function runReadOnlyQuery<Row>({ token, ref }: Target, query: string) {
  const { status, data } = await request<Row[]>(token, `/v1/projects/${ref}/database/query/read-only`, {
    body: { query, disable_statement_timeout: false },
    timeout: 60_000,
  });
  if (!Array.isArray(data)) throw fail('O Supabase enviou uma resposta inesperada para a consulta.', undefined, status);
  return { status, data };
}

export function toProjectState({ name, status }: { name: string; status: string }): ProjectState {
  const [kind, label] = STATUSES[status] ?? ['problem', 'Estado desconhecido'];
  return { status: 'ready', name, kind, label };
}

export async function loadProject(target: Target): Promise<ProjectState> {
  try {
    return toProjectState((await getProject(target)).data);
  } catch (reason) {
    return toState(reason);
  }
}

/** Explica por que o banco não será consultado, ou undefined se ele puder ser. */
export function unavailable(project: ProjectState): BlockState | undefined {
  // Se só a consulta do projeto falhou, os outros blocos ainda tentam por conta própria.
  if (project.status !== 'ready' || project.kind === 'active') return undefined;
  return {
    status: 'unavailable',
    message:
      project.kind === 'paused'
        ? 'O projeto Supabase está pausado, por isso o banco não foi consultado. Reative-o no painel do Supabase e clique em Atualizar tudo.'
        : `O banco não foi consultado porque o projeto não está ativo (${project.label}). Clique em Atualizar tudo para verificar de novo.`,
  };
}
