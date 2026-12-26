import { type Item, migrationsPendentes } from '../board';
import type { Migration } from '../messages';
import { LOADING, Message, type Props, type Send } from './common';
import { Marca } from './icons';
import { Tables } from './Tables';

function Name({ name, version, file, send }: { name: string; version: string; file?: string; send: Send }) {
  return (
    <span className="cresce">
      {file ? (
        <button type="button" className="link" onClick={() => send({ type: 'openMigration', file })}>
          {name}
        </button>
      ) : (
        name || 'Sem nome'
      )}
      <br />
      <code className="leve">{version}</code>
    </span>
  );
}

function Migrations({ migrations, items, send }: { migrations: Migration[]; items: Item[]; send: Send }) {
  const pending = migrationsPendentes(items, { status: 'ready', migrations });
  const fromBranches = new Set(items.flatMap((item) => item.migrations.map(({ version }) => version)));
  // Aplicada a partir de outra branch não é desalinhamento: o arquivo existe, só não está nesta pasta.
  const remoteOnly = migrations.filter(({ situation, version }) => situation === 'remote' && !fromBranches.has(version));
  const applied = migrations
    .filter((item) => item.situation !== 'pending' && !remoteOnly.includes(item))
    .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return (
    <>
      <ul className="lista">
        {pending.map(({ version, name, file, de }) => (
          <li key={version}>
            <span className="estado aviso">
              <Marca cor="aviso" /> Pendente
            </span>
            <Name name={name} version={version} file={file} send={send} />
            <span className="leve">{de}</span>
          </li>
        ))}
        {remoteOnly.map(({ version, name }) => (
          <li key={version}>
            <span className="estado aviso">
              <Marca cor="aviso" /> Só no banco
            </span>
            <Name name={name} version={version} send={send} />
            <span className="leve">Não está na pasta nem nas branches exibidas</span>
          </li>
        ))}
        {!pending.length && !remoteOnly.length && (
          <li>
            <span className="ok">
              <Marca cor="ok" /> Nenhuma pendente. Pasta e banco estão iguais.
            </span>
          </li>
        )}
      </ul>
      {applied.length > 0 && (
        <details>
          <summary>Ver as aplicadas</summary>
          <ul className="lista">
            {applied.map(({ version, name, file }) => (
              <li key={file ?? version}>
                <Name name={name} version={version} file={file} send={send} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function Database({ items, ...props }: Props & { items: Item[] }) {
  const { migrations = LOADING, tables = LOADING } = props.view.blocks;
  const list = migrations.status === 'ready' ? migrations.migrations : migrations.status === 'empty' ? [] : undefined;
  return (
    <>
      <div className="bloco">
        <h2>Migrations</h2>
        <p className="leve">Mudanças na estrutura do banco. O que falta aplicar vem primeiro.</p>
        {list ? (
          <Migrations migrations={list} items={items} send={props.send} />
        ) : (
          <Message state={migrations as typeof LOADING} send={props.send} />
        )}
      </div>
      <div className="bloco">
        <h2>Tabelas</h2>
        <p className="leve">Somente leitura. O aviso aparece só nas tabelas sem RLS.</p>
        {tables.status === 'ready' ? <Tables {...props} tables={tables.tables} /> : <Message state={tables} send={props.send} />}
      </div>
    </>
  );
}
