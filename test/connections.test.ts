import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { testConnections } from '../src/connections';
import type { CodeState } from '../src/messages';
import { SUPABASE_KEY, VERCEL_KEY } from '../src/tokens';
import { fakeSecrets } from './vscode-stub';

const REF = 'a'.repeat(20);
const folder = mkdtempSync(join(tmpdir(), 'full-view-'));
mkdirSync(join(folder, '.vercel'));
writeFileSync(join(folder, '.vercel', 'project.json'), '{"projectId":"prj_1","orgId":"team_1"}');
after(() => rmSync(folder, { recursive: true }));

const { secrets } = fakeSecrets({ [VERCEL_KEY]: 'segredo', [SUPABASE_KEY]: JSON.stringify({ [REF]: 'segredo' }) });
const git = async (): Promise<CodeState> => ({ status: 'error', message: 'O Git não está disponível.' });
const mockApi = (reply: (path: string) => Response) => {
  const paths: string[] = [];
  mock.method(globalThis, 'fetch', async (url: URL) => {
    paths.push(url.pathname);
    return reply(url.pathname);
  });
  return paths;
};

test('mostra OK ou falha em cada conexão, com código HTTP e motivo, sem token nem dados', async () => {
  mockApi((path) => {
    if (path.includes('deployments')) return Response.json({ error: 'segredo' }, { status: 403 });
    if (path.endsWith('migrations')) return Response.json({ message: 'segredo' }, { status: 500 });
    if (path.endsWith('read-only')) return Response.json([{ ok: 1 }], { status: 201 });
    return Response.json({ name: 'dado-interno', status: 'ACTIVE_HEALTHY' });
  });
  const report = await testConnections(secrets, folder, REF, git);
  assert.deepEqual(report.split('\n'), [
    '✗ Git: falha. O Git não está disponível.',
    '✗ Vercel: falha (HTTP 403). Token inválido ou sem acesso.',
    '✓ Projeto Supabase: OK (HTTP 200)',
    '✗ Migrations: falha (HTTP 500). Supabase: a consulta falhou com o erro 500.',
    '✓ Consulta de leitura: OK (HTTP 201)',
  ]);
});

test('projeto pausado não recebe consulta ao banco, e falta de configuração é explicada', async () => {
  const paths = mockApi((path) => Response.json(path.includes('deployments') ? {} : { name: 'x', status: 'INACTIVE' }));
  const report = await testConnections(secrets, folder, REF, git);
  assert.match(report, /✗ Migrations: falha\. O projeto Supabase está pausado/);
  assert.equal(paths.length, 2);

  const empty = await testConnections(fakeSecrets().secrets, folder, '', git);
  assert.match(empty, /Vercel: falha\. Falta o token/);
  assert.equal(empty.match(/Falta o ref/g)?.length, 3);
});
