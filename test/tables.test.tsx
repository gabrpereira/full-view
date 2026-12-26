import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { after, before, mock, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Table } from '../src/messages';
import { loadTable, loadTables, quoteIdentifier } from '../src/tables';
import { App } from '../src/webview/App';
import type { View } from '../src/webview/common';

// Postgres de verdade, em memória: a API é simulada, mas o SQL é executado.
const db = new PGlite();
const target = { token: 'segredo', ref: 'a'.repeat(20) };
const bodies: Record<string, unknown>[] = [];

const HOSTILE = 'x"; drop table public.simples; --';

before(async () => {
  await db.exec(`
    create table public.simples (id bigint primary key, texto text, extra jsonb);
    alter table public.simples enable row level security;
    insert into public.simples select 9007199254740993 + g, case g when 0 then repeat('a', 400) end, '{"b": 1}' from generate_series(0, 119) g;
    create schema "Meu Schema";
    create table "Meu Schema"."Tabela ""Especial""" ("Col A" int, "b""c" text not null, "SELECT" date, primary key ("b""c", "Col A"));
    insert into "Meu Schema"."Tabela ""Especial""" values (1, 'z', null), (2, 'a', '2026-01-02');
    create table public.${quoteIdentifier(HOSTILE)} (v int);
    insert into public.${quoteIdentifier(HOSTILE)} values (7);
    create view public.uma_view as select 1;
  `);
  mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, `https://api.supabase.com/v1/projects/${target.ref}/database/query/read-only`);
    assert.equal(init.method, 'POST');
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    const { rows } = await db.query(body.query);
    return Response.json(rows, { status: 201 });
  });
});
after(() => db.close());

async function list() {
  const state = await loadTables(target);
  assert.ok(state.status === 'ready');
  return state.tables;
}
async function openTable(name: string, page = 0) {
  const table = (await list()).find((item) => item.name === name)!;
  const state = await loadTable(target, table, page);
  assert.ok(state.status === 'ready', JSON.stringify(state));
  return state;
}

test('lista só tabelas, com schema e RLS, e sempre com limite de tempo do banco', async () => {
  assert.deepEqual(
    (await list()).map(({ schema, name, rls }) => [schema, name, rls]),
    [
      ['Meu Schema', 'Tabela "Especial"', false],
      ['public', 'simples', true],
      ['public', HOSTILE, false],
    ],
  );
  assert.ok(bodies.every((body) => body.disable_statement_timeout === false));
});

test('abre 50 linhas por página, sem repetir, sem perder precisão e com corte de textos longos', async () => {
  const pages = [await openTable('simples', 0), await openTable('simples', 1), await openTable('simples', 2)];
  assert.deepEqual(pages.map((page) => [page.rows.length, page.hasNext]), [[50, true], [50, true], [20, false]]);
  assert.equal(new Set(pages.flatMap((page) => page.rows.map(([id]) => id))).size, 120);
  assert.equal(pages[0].rows[0][0], '9007199254740993');
  assert.equal(pages[0].rows[0][1], `${'a'.repeat(300)}…`);
  assert.deepEqual(pages[0].rows[1].slice(1), [null, '{"b": 1}']);
  assert.deepEqual(pages[0].columns, [
    { name: 'id', type: 'bigint', required: true, primaryKey: true },
    { name: 'texto', type: 'text', required: false, primaryKey: false },
    { name: 'extra', type: 'jsonb', required: false, primaryKey: false },
  ]);
});

test('nomes com aspas, espaço, maiúsculas e SQL dentro funcionam como nomes', async () => {
  const special = await openTable('Tabela "Especial"');
  assert.deepEqual(special.columns.map((c) => [c.name, c.primaryKey]), [['Col A', true], ['b"c', true], ['SELECT', false]]);
  assert.deepEqual(special.rows, [['2', 'a', '2026-01-02'], ['1', 'z', null]].sort((a, b) => Number(a[0]) - Number(b[0])));

  assert.deepEqual((await openTable(HOSTILE)).rows, [['7']]);
  assert.equal((await openTable('simples')).rows.length, 50, 'a tabela continua existindo');
});

test('recusa página e oid inválidos sem consultar', async () => {
  const table: Table = { schema: 'public', name: 'simples', oid: '1', rls: true };
  const before = bodies.length;
  for (const page of [-1, 1.5, NaN, Infinity]) assert.equal((await loadTable(target, table, page)).status, 'error');
  assert.equal((await loadTable(target, { ...table, oid: '1 or true' }, 0)).status, 'error');
  assert.equal(bodies.length, before);
});

test('a tela começa no schema public, troca de schema e mostra a tabela aberta', async () => {
  const tables = { status: 'ready' as const, tables: await list() };
  const render = (view: Partial<View>) =>
    renderToStaticMarkup(<App view={{ blocks: { tables }, tab: 'banco', ...view }} send={() => {}} update={() => {}} />);
  assert.ok(render({}).includes('simples') && !render({}).includes('Especial'));
  assert.ok(render({ schema: 'Meu Schema' }).includes('Tabela &quot;Especial&quot;'));

  const html = render({ table: { schema: 'public', name: 'simples', page: 0, state: await openTable('simples') } });
  for (const text of ['Linhas de simples', 'bigint, chave', 'NULL', 'Página 1', '9007199254740993']) {
    assert.ok(html.includes(text), text);
  }
  assert.equal(html.match(/Sem RLS/g)?.length, 1, 'avisa só na tabela sem RLS');
  const search = render({ search: 'DROP' });
  assert.ok(search.includes('drop table') && !search.includes('>simples<'));
  assert.doesNotMatch(html, /<textarea/);
});
