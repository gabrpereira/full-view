import type { SecretStorage } from 'vscode';
import { withSupabase, withVercel } from './blocks';
import { Failure, toState } from './http';
import type { BlockState, CodeState } from './messages';
import { getMigrations, getProject, runReadOnlyQuery, type Target, toProjectState, unavailable } from './supabase';
import { checkDeployments } from './vercel';

type Result = { ok: boolean; http?: number; reason?: string };

/** Guarda só o código HTTP: os dados da resposta são descartados. */
async function attempt(run: () => Promise<{ status: number }>): Promise<Result> {
  try {
    return { ok: true, http: (await run()).status };
  } catch (reason) {
    const state = toState(reason);
    return {
      ok: false,
      http: reason instanceof Failure ? reason.httpStatus : undefined,
      reason: 'message' in state ? state.message : undefined,
    };
  }
}

const toResult = (value: Result | BlockState): Result =>
  'ok' in value ? value : { ok: false, reason: 'message' in value ? value.message : 'Ainda carregando.' };

const format = (name: string, { ok, http, reason }: Result) =>
  `${ok ? '✓' : '✗'} ${name}: ${ok ? 'OK' : 'falha'}${http ? ` (HTTP ${http})` : ''}${reason ? `. ${reason}` : ''}`;

async function testSupabase(target: Target): Promise<Result[]> {
  let blocked: BlockState | undefined;
  const project = await attempt(async () => {
    const { status, data } = await getProject(target);
    blocked = unavailable(toProjectState(data));
    return { status };
  });
  if (blocked) return [project, toResult(blocked), toResult(blocked)];
  return [
    project,
    ...(await Promise.all([
      attempt(() => getMigrations(target)),
      attempt(() => runReadOnlyQuery(target, 'select 1 as ok')),
    ])),
  ];
}

export async function testConnections(
  secrets: SecretStorage,
  folder: string | undefined,
  ref: string,
  readGit: () => Promise<CodeState>,
): Promise<string> {
  const [code, vercel, supabase] = await Promise.all([
    readGit(),
    withVercel<Result>(secrets, folder, (token, path) => attempt(() => checkDeployments(token, path))),
    withSupabase(secrets, ref, testSupabase),
  ]);
  const [project, migrations, query] = Array.isArray(supabase) ? supabase : Array(3).fill(toResult(supabase));
  return [
    format('Git', code.status === 'ready' ? { ok: true } : toResult(code)),
    format('Vercel', toResult(vercel)),
    format('Projeto Supabase', project),
    format('Migrations', migrations),
    format('Consulta de leitura', query),
  ].join('\n');
}
