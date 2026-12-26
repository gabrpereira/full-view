import { type Cor, contar, falta, fase, FASES, type Item, pendentes, semVercel, sinais, temBanco, tipo } from '../board';
import { Message, type Props, type Send, type View } from './common';
import { LogoIcon, Marca } from './icons';
import { Log } from './Log';

const NO_AR = 5;
/** Arquivos com resumo no cartão; o detalhe mostra todos. */
const RESUMOS = 3;

/** Nome válido em CSS e único, para o cartão deslizar de uma coluna para a outra. */
const transitionName = (id: string) => `c-${id.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0)}_`)}`;

function Card({ item, local, open }: { item: Item; local?: string; open(): void }) {
  const [cor, texto] = falta(item, local);
  const aberta = !item.solta && item.branch === local;
  const classes = ['cartao', item.solta && 'solta', aberta && 'aberta', item.falha && 'com-erro'];
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(' ')}
      style={{ viewTransitionName: transitionName(item.id) }}
      onClick={open}
    >
      <span className="linha1">
        <span className="tipo">{tipo(item)}</span>
        {aberta ? <span className="aqui">Branch aberta</span> : <span>{item.quando}</span>}
      </span>
      <h3>{item.titulo}</h3>
      {!item.solta ? (
        <code className="leve">{item.branch}</code>
      ) : item.provavel ? (
        <span className="leve">
          Provável: <code>{item.provavel}</code>
        </span>
      ) : (
        <span className="leve">{item.titulo === 'Compartilhado' ? 'Usado por várias páginas' : 'Sem branch provável'}</span>
      )}
      {item.alteracoes?.some(({ resumo }) => resumo) && (
        <ul className="resumos">
          {item.alteracoes.slice(0, RESUMOS).map(({ uri, path, staged, resumo }) => (
            <li key={`${uri}${staged}`}>
              <code>{path.split('/').pop()}</code>
              {resumo && <span className="leve">{resumo}</span>}
            </li>
          ))}
          {item.alteracoes.length > RESUMOS && <li className="leve">e mais {item.alteracoes.length - RESUMOS}</li>}
        </ul>
      )}
      <ul className="sinais">
        {sinais(item).map(([logo, cor, texto]) => (
          <li key={logo}>
            <LogoIcon name={logo} />
            <span className={cor}>{texto}</span>
          </li>
        ))}
      </ul>
      <p className={`falta ${cor}`}>{texto}</p>
    </button>
  );
}

export function Board({ items, view, send, update }: Props & { items: Item[] }) {
  const { code } = view.blocks;
  if (code?.status !== 'ready') return <Message state={code ?? { status: 'loading' }} send={send} />;
  const { all, older } = code;

  function open(item: Item) {
    update({ detail: item.id, ...(item.falha && { log: { id: item.falha, state: { status: 'loading' } } }) });
    if (item.falha) send({ type: 'openLog', id: item.falha });
  }

  const columns = FASES.map((_, n) => items.filter((item) => fase(item) === n));
  const hidden = older + Math.max(0, columns[3].length - NO_AR);
  return (
    <>
      <div className="quadro">
        {!code.main && (
          <Message
            state={{ status: 'unavailable', message: 'Não há uma branch main ou master para comparar, então as outras branches não aparecem.' }}
            send={send}
          />
        )}
        {FASES.map(([nome, descricao], n) => {
          const list = n === 3 && !all ? columns[n].slice(0, NO_AR) : columns[n];
          return (
            <div key={nome} className="fase">
              <header>
                <h2>
                  {nome}
                  <span>{list.length}</span>
                </h2>
                <p className="leve">{descricao}</p>
              </header>
              {list.map((item) => (
                <Card key={item.id} item={item} local={code.branch} open={() => open(item)} />
              ))}
              {!list.length && <p className="vazia">Nada nesta fase.</p>}
            </div>
          );
        })}
      </div>
      {(all || hidden > 0) && (
        <button type="button" className="bt todas" onClick={() => send({ type: 'showBranches', all: !all })}>
          {all ? 'Ver só as recentes' : `Ver todas as branches (mais ${hidden})`}
        </button>
      )}
    </>
  );
}

const feito = (value: unknown): Cor => (value ? 'ok' : 'leve');

const PREVIEW: Record<string, string> = {
  pronto: 'Pronto para testar',
  erro: 'O build falhou',
  build: 'Em build',
  antigo: 'O último preview é de um commit anterior',
  cancelado: 'Cancelado',
  carregando: 'Conferindo na Vercel',
  desconhecido: 'Não foi possível conferir na Vercel',
};
const PRODUCAO: Record<string, string> = {
  pronto: 'No ar',
  build: 'Publicando',
  erro: 'A publicação falhou',
  carregando: 'Conferindo na Vercel',
  desconhecido: 'Não foi possível conferir. Se o deploy é novo, faça um fetch no Git',
};

const situacao = (aplicada: boolean | string) =>
  aplicada === true ? 'aplicada' : aplicada === false ? 'pendente' : aplicada === 'carregando' ? 'em conferência' : 'não conferida';

function passos(i: Item): [Cor, string, string][] {
  const preview = i.preview ?? '';
  const enviado = !i.solta && !i.enviar;
  return [
    ['ok', 'Código alterado', contar(i.arquivos.length, 'arquivo', 'arquivos')],
    [feito(!i.solta), 'Commit', !i.solta ? `Na branch ${i.branch}` : i.provavel ? `Branch provável: ${i.provavel}` : 'Branch a definir'],
    [feito(enviado), 'Push', enviado ? 'Enviado para o GitHub' : 'Ainda não enviado'],
    // Depois do merge, o que vale é a produção.
    ...(i.mesclada || semVercel(i)
      ? []
      : [
          [preview === 'erro' ? 'erro' : feito(preview === 'pronto'), 'Preview', PREVIEW[preview] ?? (enviado ? 'Nenhum preview recente desta branch' : 'Começa depois do push')] as [Cor, string, string],
        ]),
    ...(temBanco(i)
      ? [
          [
            i.migrations.every(({ aplicada }) => aplicada === true) ? 'ok' : pendentes(i) ? 'aviso' : 'leve',
            'Banco',
            i.migrations.map(({ name, aplicada }) => `${name} ${situacao(aplicada)}`).join(', '),
          ] as [Cor, string, string],
        ]
      : []),
    [feito(i.mesclada), `Merge na ${i.principal ?? 'main'}`, i.mesclada ? 'Feito' : 'Ainda não'],
    ...(semVercel(i)
      ? []
      : [[i.producao === 'erro' ? 'erro' : feito(i.producao === 'pronto'), 'Produção', PRODUCAO[i.producao ?? ''] ?? 'Ainda não'] as [Cor, string, string]]),
  ];
}

function Files({ item, view, send }: { item: Item; view: View; send: Send }) {
  const { migrations } = view.blocks;
  if (item.alteracoes) {
    return (
      <ul className="arquivos">
        {item.alteracoes.map(({ uri, path, label, staged, resumo }) => (
          <li key={`${uri}${staged}`}>
            <button type="button" className="link" onClick={() => send({ type: 'openChange', uri, staged })}>
              <code>{path}</code>
            </button>
            <span className="leve">{staged ? `${label}, staged` : label}</span>
            {resumo && <span className="leve resumo-arquivo">{resumo}</span>}
          </li>
        ))}
      </ul>
    );
  }
  // Só abre o .sql que existe na pasta: o de outra branch não está no disco.
  const inFolder = new Set(migrations?.status === 'ready' ? migrations.migrations.map(({ file }) => file) : []);
  return (
    <ul className="arquivos">
      {item.arquivos.map((path) => {
        const file = item.migrations.find((migration) => path.endsWith(`supabase/migrations/${migration.file}`))?.file;
        return (
          <li key={path}>
            {file && inFolder.has(file) ? (
              <button type="button" className="link" onClick={() => send({ type: 'openMigration', file })}>
                <code>{path}</code>
              </button>
            ) : (
              <code>{path}</code>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const showModal = (dialog: HTMLDialogElement | null) => {
  if (dialog && !dialog.open) dialog.showModal();
};

export function Detail({ item, view, send, update }: Props & { item: Item }) {
  const { code } = view.blocks;
  const [cor, texto] = falta(item, code?.status === 'ready' ? code.branch : undefined);
  const { log } = view;
  return (
    <dialog
      ref={showModal}
      aria-labelledby="d-titulo"
      onClose={() => update({ detail: undefined })}
      onClick={(event) => {
        // O clique no próprio dialog, e não em algo dentro dele, é no fundo escuro ou na borda.
        const { left } = event.currentTarget.getBoundingClientRect();
        if (event.target === event.currentTarget && event.clientX < left) event.currentTarget.close();
      }}
    >
      <div className="cab">
        <div>
          <p className="leve">{tipo(item)}</p>
          <h2 id="d-titulo">{item.titulo}</h2>
          <p className={cor}>{texto}</p>
        </div>
        <button type="button" className="bt" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
          Fechar
        </button>
      </div>
      <h3>Ciclo completo</h3>
      <ol className="passos">
        {passos(item).map(([cor, titulo, descricao]) => (
          <li key={titulo}>
            <Marca cor={cor} size={18} />
            <span>
              <b>{titulo}</b>
              <br />
              <span className="leve">{descricao}</span>
            </span>
          </li>
        ))}
      </ol>
      {item.falha && log?.id === item.falha && (
        <>
          <h3>Log do build</h3>
          <Log state={log.state} send={send} />
        </>
      )}
      <h3>Arquivos</h3>
      <Files item={item} view={view} send={send} />
    </dialog>
  );
}
