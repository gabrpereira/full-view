import { fail, toState } from './http';
import type { Column, Table, TablesState, TableState } from './messages';
import { runReadOnlyQuery, type Target } from './supabase';

export const PAGE_SIZE = 50;
const MAX_CELL = 300;

/** Escapa um nome vindo do banco como identificador SQL. */
export const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

const TABLES_SQL = `
select n.nspname as schema, c.relname as name, c.oid::pg_catalog.text as oid, c.relrowsecurity as rls
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
order by n.nspname, c.relname`;

const columnsSql = (oid: string) => `
select a.attname as name,
  pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
  a.attnotnull as required,
  coalesce(a.attnum = any(i.indkey), false) as "primaryKey"
from pg_catalog.pg_attribute a
left join pg_catalog.pg_index i on i.indrelid = a.attrelid and i.indisprimary
where a.attrelid = ${oid} and a.attnum > 0 and not a.attisdropped
order by a.attnum`;

// O texto evita perder precisão de números grandes no JSON, e o corte evita baixar células enormes.
// shortcut: offset fica lento em páginas muito distantes, trocar por paginação pela chave se incomodar.
export function rowsSql({ schema, name }: Table, columns: Column[], page: number) {
  const values = columns.map(
    (column, i) => `pg_catalog.left(${quoteIdentifier(column.name)}::pg_catalog.text, ${MAX_CELL + 1}) as c${i}`,
  );
  const key = columns.filter(({ primaryKey }) => primaryKey).map((column) => quoteIdentifier(column.name));
  // Sem chave primária, a posição física mantém as páginas estáveis.
  const order = key.length ? key : ['tableoid', 'ctid'];
  return `select ${values.join(', ')} from ${quoteIdentifier(schema)}.${quoteIdentifier(name)} order by ${order.join(', ')} limit ${PAGE_SIZE + 1} offset ${page * PAGE_SIZE}`;
}

export async function loadTables(target: Target): Promise<TablesState> {
  try {
    const { data: tables } = await runReadOnlyQuery<Table>(target, TABLES_SQL);
    return tables.length ? { status: 'ready', tables } : { status: 'empty', message: 'O banco não tem tabelas.' };
  } catch (reason) {
    return toState(reason);
  }
}

/** `table` precisa vir da lista carregada por loadTables, nunca direto da webview. */
export async function loadTable(target: Target, table: Table, page: number): Promise<TableState> {
  try {
    if (!/^\d+$/.test(table.oid) || !Number.isInteger(page) || !Number.isSafeInteger(page * PAGE_SIZE) || page < 0) throw fail('Página inválida.');
    const { data: columns } = await runReadOnlyQuery<Column>(target, columnsSql(table.oid));
    if (!columns.length) return { status: 'empty', message: 'A tabela não tem colunas ou não existe mais. Clique em Atualizar tudo.' };
    const { data } = await runReadOnlyQuery<Record<string, string | null>>(target, rowsSql(table, columns, page));
    const rows = data.slice(0, PAGE_SIZE).map((row) =>
      columns.map((_, i) => {
        const value = row[`c${i}`];
        return value && value.length > MAX_CELL ? `${value.slice(0, MAX_CELL)}…` : value;
      }),
    );
    return { status: 'ready', columns, rows, hasNext: data.length > PAGE_SIZE };
  } catch (reason) {
    return toState(reason);
  }
}
