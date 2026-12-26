import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { configure, getRef, REF_SETTING, removeTokens } from '../src/configure';
import { getSupabaseToken, getVercelToken } from '../src/tokens';
import { fakeSecrets, reset, state, workspace } from './vscode-stub';

const REF_A = 'a'.repeat(20);
const REF_B = 'b'.repeat(20);

beforeEach(reset);

test('salva o ref no workspace e um token do Supabase por ref', async () => {
  const { secrets } = fakeSecrets();
  state.answers = [' tok-vercel ', REF_A, 'tok-a'];
  await configure(secrets);
  state.answers = ['', REF_B, 'tok-b'];
  await configure(secrets);

  assert.equal(await getVercelToken(secrets), 'tok-vercel');
  assert.equal(await getSupabaseToken(secrets, REF_A), 'tok-a');
  assert.equal(await getSupabaseToken(secrets, REF_B), 'tok-b');
  assert.deepEqual(state.settings, { [REF_SETTING]: REF_B });
  assert.deepEqual(state.prompts.slice(0, 3).map((p) => !!p.password), [true, false, true]);
});

test('Esc em qualquer passo não salva nada', async () => {
  for (const answers of [[undefined], ['tok', undefined], ['tok', REF_A, undefined]]) {
    const { data, secrets } = fakeSecrets();
    state.answers = [...answers];
    await configure(secrets);
    assert.equal(data.size, 0);
    assert.deepEqual(state.settings, {});
  }
});

test('recusa ref com formato inválido', async () => {
  state.answers = ['', undefined];
  await configure(fakeSecrets().secrets);
  const validate = state.prompts[1].validateInput!;
  assert.ok(validate('../outra-rota'));
  assert.equal(validate(REF_A), undefined);
});

test('falha ao salvar não expõe o token', async () => {
  const { secrets } = fakeSecrets();
  secrets.store = async (_key, value) => {
    throw new Error(value);
  };
  state.answers = ['tok-secreto', ''];
  await configure(secrets);
  assert.deepEqual(state.messages, ['Full View: não foi possível salvar a configuração.']);
});

test('remover tokens exige confirmação e apaga os de todos os projetos', async () => {
  const { data, secrets } = fakeSecrets();
  state.answers = ['tok', REF_A, 'tok-a'];
  await configure(secrets);

  await removeTokens(secrets);
  assert.equal(data.size, 2);

  state.confirm = 'Remover';
  await removeTokens(secrets);
  assert.equal(data.size, 0);
});

test('sem ref salvo, usa o do Supabase CLI da pasta aberta; o salvo e o "não usar" têm prioridade', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'full-view-'));
  const previous = workspace.workspaceFolders;
  workspace.workspaceFolders = [{ uri: { fsPath: folder } }];
  try {
    assert.equal(getRef(), '');
    mkdirSync(join(folder, 'supabase', '.temp'), { recursive: true });
    const link = (text: string) => writeFileSync(join(folder, 'supabase', '.temp', 'project-ref'), text);
    link('../outra-rota');
    assert.equal(getRef(), '');
    link(`${REF_A}\n`);
    assert.equal(getRef(), REF_A);
    state.settings[REF_SETTING] = REF_B;
    assert.equal(getRef(), REF_B);
    state.answers = ['', ''];
    await configure(fakeSecrets().secrets);
    assert.equal(getRef(), '');
  } finally {
    workspace.workspaceFolders = previous;
    rmSync(folder, { recursive: true });
  }
});
