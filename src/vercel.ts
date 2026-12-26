import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { createClient, fail, Failure, toState } from './http';
import type { Deploy, DeployState, LogState } from './messages';

const request = createClient('Vercel', 'https://api.vercel.com');

type Link = { projectId: string; teamId?: string };

async function readLink(folder: string): Promise<Link> {
  let text: string;
  try {
    text = await readFile(join(folder, '.vercel', 'project.json'), 'utf8');
  } catch {
    throw new Failure({
      status: 'unconfigured',
      message: 'Esta pasta não está ligada à Vercel. Se o projeto usa a Vercel, execute "vercel link" no terminal.',
      semVercel: true,
    });
  }
  try {
    const { projectId, orgId } = JSON.parse(text);
    if (typeof projectId !== 'string' || typeof orgId !== 'string') throw new Error();
    // Em conta pessoal, o orgId é o id do usuário e a API não aceita teamId.
    return { projectId, teamId: orgId.startsWith('team_') ? orgId : undefined };
  } catch {
    throw fail('O arquivo .vercel/project.json é inválido. Execute "vercel link" de novo.');
  }
}

type ApiDeployment = {
  readyState: string;
  target?: string | null;
  createdAt: number;
  meta?: Record<string, string>;
};
type Listed = ApiDeployment & { uid: string };
type Project = { targets?: { production?: (ApiDeployment & { id: string }) | null } };

/** Consulta mínima para o comando de testar conexões. */
export async function checkDeployments(token: string, folder: string) {
  return request(token, '/v7/deployments', { params: { ...(await readLink(folder)), limit: '1' } });
}

export async function loadDeploys(token: string, folder: string, branch?: string): Promise<DeployState> {
  try {
    const { projectId, teamId } = await readLink(folder);
    const list = (params: Record<string, string>) =>
      request<{ deployments: Listed[] }>(token, '/v7/deployments', { params: { projectId, teamId, ...params } });
    const [recent, project, ofBranch] = await Promise.all([
      // 100 é o máximo por página: cobre o último preview de cada branch sem uma consulta por branch.
      list({ limit: '100' }),
      // Depois de um rollback, a produção atual não é o deploy de produção mais recente; só o projeto sabe qual é.
      request<Project>(token, `/v9/projects/${encodeURIComponent(projectId)}`, { params: { teamId } }),
      branch ? list({ branch, limit: '1' }) : undefined,
    ]);

    const production = project.data.targets?.production;
    const latest = ofBranch?.data.deployments[0];
    // A produção e a branch atual entram mesmo que sejam mais antigas que os 100 últimos.
    const byId = new Map<string, ApiDeployment>();
    if (production) byId.set(production.id, production);
    for (const item of [...(latest ? [latest] : []), ...recent.data.deployments]) byId.set(item.uid, item);

    if (!byId.size) return { status: 'empty', message: 'Este projeto ainda não tem deploys.' };
    const deploys = [...byId].map(([id, { readyState, target, createdAt, meta = {} }]): Deploy => {
      const git = (field: string) =>
        meta[`github${field}`] ?? meta[`gitlab${field}`] ?? meta[`bitbucket${field}`] ?? meta[`git${field}`];
      return {
        id,
        state: readyState,
        target: target ?? 'preview',
        createdAt,
        branch: git('CommitRef'),
        commit: git('CommitMessage')?.split('\n')[0],
        sha: git('CommitSha'),
        currentProduction: id === production?.id,
      };
    });
    return { status: 'ready', deploys };
  } catch (reason) {
    return toState(reason);
  }
}

// Exige separador depois de "error" para não confundir com nomes como "error.tsx" ou "0 errors".
const ERROR_LINE = /(?:^|[\s[(])\w*(?:error|err!)(?=[\s:\])]|$)|\bexited with [1-9]|failed to compile|build failed/i;

type LogEvent = { text?: string; level?: string; payload?: { text?: string } };

export async function loadBuildLog(token: string, folder: string, id: string): Promise<LogState> {
  try {
    // O id vem da webview e entra no caminho da URL.
    if (!/^dpl_\w+$/.test(id)) throw fail('Deploy inválido.');
    const { teamId } = await readLink(folder);
    const { data: events } = await request<LogEvent[]>(token, `/v3/deployments/${id}/events`, {
      params: { teamId, builds: '1', follow: '0', limit: '-1' },
    });
    const lines: string[] = [];
    let errorIndex = -1;
    for (const { text, level, payload } of events) {
      const content = stripVTControlCharacters(text ?? payload?.text ?? '').trimEnd();
      if (!content) continue;
      for (const line of content.split(/\r?\n/)) {
        if (errorIndex < 0 && line.trim() && (level === 'error' || ERROR_LINE.test(line))) errorIndex = lines.length;
        lines.push(line);
      }
    }
    return lines.length
      ? { status: 'ready', lines, errorIndex }
      : { status: 'empty', message: 'A Vercel não tem log de build para este deploy.' };
  } catch (reason) {
    return toState(reason);
  }
}
