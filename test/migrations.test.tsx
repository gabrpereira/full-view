import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadMigrations } from '../src/migrations';
import { loadProject, unavailable } from '../src/supabase';
import { App } from '../src/webview/App';

const target = { token: 'segredo', ref: 'a'.repeat(20) };
const root = mkdtempSync(join(tmpdir(), 'full-view-'));
after(() => rmSync(root, { recursive: true }));

const folder = join(root, 'app');
mkdirSync(join(folder, 'supabase', 'migrations'), { recursive: true });
for (const file of ['20250101000000_um.sql', '20250103000000_tres.sql', '20250104000000_quatro.sql', 'LEIA.md', 'x_1.sql']) {
  writeFileSync(join(folder, 'supabase', 'migrations', file), '');
}
const reply = (body: unknown, status = 200) =>
  mock.method(globalThis, 'fetch', async () => Response.json(body, { status }));

test('compara pela versão, com pendentes primeiro e aviso de desalinhamento', async () => {
  reply([{ version: '20250101000000', name: 'outro_nome' }, { version: '20250102000000', name: 'dois' }]);
  const migrations = await loadMigrations(target, folder);
  assert.ok(migrations.status === 'ready');
  assert.deepEqual(migrations.migrations.map((m) => [m.version, m.situation, m.file]), [
    ['20250104000000', 'pending', '20250104000000_quatro.sql'],
    ['20250103000000', 'pending', '20250103000000_tres.sql'],
    ['20250102000000', 'remote', undefined],
    ['20250101000000', 'applied', '20250101000000_um.sql'],
  ]);
  const html = renderToStaticMarkup(<App view={{ blocks: { migrations }, tab: 'banco' }} send={() => {}} update={() => {}} />);
  for (const text of ['2 migrations pendentes', 'Só no banco', 'Está na pasta', 'Ver as aplicadas']) {
    assert.ok(html.includes(text), text);
  }
});

test('sem pasta local, mostra só o que está no banco; sem nada, fica vazio', async () => {
  reply([{ version: '1' }]);
  const state = await loadMigrations(target, join(root, 'sem-pasta'));
  assert.ok(state.status === 'ready');
  assert.equal(state.migrations[0].situation, 'remote');
  reply([]);
  assert.equal((await loadMigrations(target, join(root, 'sem-pasta'))).status, 'empty');
});

test('só projeto ativo libera a consulta ao banco', async () => {
  const cases = { ACTIVE_HEALTHY: 'active', ACTIVE_UNHEALTHY: 'active', INACTIVE: 'paused', RESTORING: 'transition', PAUSE_FAILED: 'problem', NOVO_ESTADO: 'problem' };
  for (const [status, kind] of Object.entries(cases)) {
    reply({ name: 'app', status, database: { host: 'interno' } });
    const project = await loadProject(target);
    assert.ok(project.status === 'ready');
    assert.equal(project.kind, kind);
    assert.equal(!unavailable(project), kind === 'active');
    assert.doesNotMatch(JSON.stringify(project), /interno|segredo/);
  }
  reply({ message: 'segredo' }, 403);
  assert.deepEqual(await loadProject(target), { status: 'error', message: 'Token inválido ou sem acesso.', reconfigure: true });
});
