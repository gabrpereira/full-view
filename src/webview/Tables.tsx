import type { Table, TableState } from '../messages';
import { LOADING, Message, type Props } from './common';

type Data = Extract<TableState, { status: 'ready' }>;

function TableData({ name, state, page, open }: { name: string; state: Data; page: number; open(page: number): void }) {
  const { columns, rows, hasNext } = state;
  return (
    <>
      <div className="rolagem" tabIndex={0} role="region" aria-label={`Linhas de ${name}`}>
        <table>
          <thead>
            <tr>
              {columns.map(({ name, type, primaryKey, required }) => (
                <th key={name} scope="col">
                  {name}
                  <small>{[type, primaryKey ? 'chave' : required && 'obrigatória'].filter(Boolean).join(', ')}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td key={j}>{value ?? <span className="leve">NULL</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="paginas">
        <button type="button" className="bt" disabled={page === 0} onClick={() => open(page - 1)}>
          Anterior
        </button>
        <span className="leve">{rows.length ? `Página ${page + 1}` : 'Nenhuma linha nesta página'}</span>
        <button type="button" className="bt" disabled={!hasNext} onClick={() => open(page + 1)}>
          Próxima
        </button>
      </p>
    </>
  );
}

export function Tables({ tables, view, send, update }: Props & { tables: Table[] }) {
  const { table, search = '' } = view;
  const schemas = [...new Set(['public', ...tables.map(({ schema }) => schema)])];
  const current = view.schema && schemas.includes(view.schema) ? view.schema : 'public';
  const visible = tables.filter(({ schema, name }) => schema === current && name.toLowerCase().includes(search.trim().toLowerCase()));

  function open(schema: string, name: string, page: number) {
    update({ table: { schema, name, page, state: LOADING } });
    send({ type: 'openTable', schema, name, page });
  }

  return (
    <div className="tabelas">
      <div>
        {schemas.length > 1 && (
          <select aria-label="Schema" value={current} onChange={(event) => update({ schema: event.target.value, table: undefined })}>
            {schemas.map((schema) => (
              <option key={schema}>{schema}</option>
            ))}
          </select>
        )}
        <input
          type="search"
          placeholder="Buscar tabela"
          aria-label="Buscar tabela"
          value={search}
          onChange={(event) => update({ search: event.target.value })}
        />
        <div className="nomes">
          {visible.map(({ schema, name, rls }) => (
            <button
              key={name}
              type="button"
              aria-current={table?.schema === schema && table.name === name}
              onClick={() => open(schema, name, 0)}
            >
              <code>{name}</code>
              {!rls && <span className="aviso">Sem RLS</span>}
            </button>
          ))}
          {!visible.length && <p className="vazia">{search ? 'Nenhuma tabela com esse nome.' : 'Nenhuma tabela neste schema.'}</p>}
        </div>
      </div>
      <div>
        {!table ? (
          <p className="vazia">Escolha uma tabela para ver as linhas.</p>
        ) : table.state.status === 'ready' ? (
          <TableData name={table.name} state={table.state} page={table.page} open={(page) => open(table.schema, table.name, page)} />
        ) : (
          <Message state={table.state} send={send} />
        )}
      </div>
    </div>
  );
}
