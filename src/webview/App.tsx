import { type KeyboardEvent, type ReactNode } from 'react';
import { type Cor, contar, type Logo, migrationsPendentes, montarItens, previews, producaoAtual } from '../board';
import type { BlockState, CodeState } from '../messages';
import { Board, Detail } from './Board';
import { LOADING, type Props, type Tab } from './common';
import { Database } from './Database';
import { Deploys } from './Deploy';
import { LogoIcon, Marca } from './icons';

const TABS: [Tab, string][] = [
  ['quadro', 'Alterações'],
  ['deploys', 'Deploys'],
  ['banco', 'Banco'],
];

function Where({ code }: { code: CodeState }) {
  if (code.status !== 'ready') return null;
  const { branch, main, head } = code;
  if (!branch) {
    return (
      <>
        <Marca cor="aviso" />
        <span className="aviso">Você não está em nenhuma branch. Um commit feito aqui pode se perder.</span>
        {head && <code className="leve">{head}</code>}
      </>
    );
  }
  if (branch === main) {
    return (
      <>
        <Marca cor="aviso" />
        <span className="aviso">
          Você está na <code>{main}</code>. O push vai direto para produção.
        </span>
      </>
    );
  }
  return (
    <>
      <span className="leve">Você está em</span> <code>{branch}</code>
    </>
  );
}

type Line = [titulo: string, cor: Cor, detalhe: string];

function fromState(servico: string, state: BlockState): Line {
  if (state.status === 'loading') return [servico, 'leve', 'Carregando…'];
  return [servico, state.status === 'error' ? 'erro' : state.semVercel ? 'leve' : 'aviso', state.message];
}

function summary({ blocks }: Props['view'], items: ReturnType<typeof montarItens>): [Tab, Logo, Line][] {
  const { code = LOADING, deploy = LOADING, project = LOADING, migrations = LOADING } = blocks;
  const soltas = items.filter(({ solta }) => solta).length;
  const git: Line =
    code.status === 'ready'
      ? [soltas ? `${contar(soltas, 'alteração', 'alterações')} sem commit` : 'Nada sem commit', 'leve', 'Ver em que fase está cada uma']
      : fromState('Git', code);

  let vercel: Line;
  if (deploy.status === 'ready') {
    const { atual, nova } = producaoAtual(deploy.deploys);
    const erros = previews(deploy.deploys, code).filter(({ state }) => state === 'ERROR').length;
    vercel = [
      atual ? 'Site no ar' : 'Nada em produção',
      nova?.state === 'ERROR' || erros ? 'erro' : 'ok',
      nova?.state === 'ERROR' ? 'A última publicação falhou' : erros ? `${contar(erros, 'preview', 'previews')} com erro` : 'Nenhum erro de build',
    ];
  } else vercel = fromState('Vercel', deploy);

  let supabase: Line;
  if (project.status === 'ready' && project.kind !== 'active') {
    supabase = [`Banco: ${project.label}`, project.kind === 'problem' ? 'erro' : 'aviso', 'O banco não foi consultado'];
  } else if (migrations.status === 'ready' || migrations.status === 'empty') {
    const n = migrationsPendentes(items, migrations).length;
    supabase = [
      project.status === 'ready' ? `Banco ${project.label.toLowerCase()}` : 'Banco',
      n ? 'aviso' : 'ok',
      n ? contar(n, 'migration pendente', 'migrations pendentes') : 'Nenhuma migration pendente',
    ];
  } else supabase = fromState('Supabase', migrations);

  return [
    ['quadro', 'github', git],
    ['deploys', 'vercel', vercel],
    ['banco', 'supabase', supabase],
  ];
}

export function App(props: Props) {
  const { view, send, update } = props;
  const { tab = 'quadro', refreshing, detail } = view;
  const { code = LOADING } = view.blocks;
  const items = montarItens(view.blocks);
  const opened = items.find(({ id }) => id === detail);

  function goTo(next: Tab) {
    update({ tab: next });
    document.getElementById(`t-${next}`)?.focus();
  }
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const index = TABS.findIndex(([id]) => id === tab);
    goTo(TABS[(index + step + TABS.length) % TABS.length][0]);
  }

  const panels: Record<Tab, () => ReactNode> = {
    quadro: () => <Board {...props} items={items} />,
    deploys: () => <Deploys {...props} />,
    banco: () => <Database {...props} items={items} />,
  };
  const repositories = code.status === 'ready' ? code.repositories : [];
  const root = code.status === 'ready' ? code.root : undefined;
  return (
    <main className="app">
      <div className="topo">
        <h1>{repositories.find((item) => item.root === root)?.name ?? 'Full View'}</h1>
        {repositories.length > 1 && (
          <select aria-label="Repositório" value={root} onChange={(event) => send({ type: 'selectRepository', root: event.target.value })}>
            {repositories.map((item) => (
              <option key={item.root} value={item.root}>
                {item.name}
              </option>
            ))}
          </select>
        )}
        <div className="onde" aria-live="polite">
          <Where code={code} />
        </div>
        <button
          type="button"
          className="bt"
          onClick={() => {
            update({ refreshing: ['code', 'deploy', 'project', 'migrations', 'tables'] });
            send({ type: 'refreshAll' });
          }}
        >
          {!refreshing ? 'Atualizar tudo' : refreshing.length ? 'Atualizando…' : 'Atualizado agora'}
        </button>
      </div>
      <div className="resumo">
        {summary(view, items).map(([id, logo, [titulo, cor, detalhe]]) => (
          <button key={id} type="button" onClick={() => goTo(id)}>
            <LogoIcon name={logo} size={20} />
            <span>
              <b>{titulo}</b>
              <span className={cor}>{detalhe}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="abas" role="tablist" aria-label="Visões do projeto" onKeyDown={onKeyDown}>
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`t-${id}`}
            aria-controls={`p-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => update({ tab: id })}
          >
            {label}
          </button>
        ))}
      </div>
      {TABS.map(([id]) => (
        <section key={id} id={`p-${id}`} role="tabpanel" aria-labelledby={`t-${id}`} hidden={tab !== id}>
          {tab === id && panels[id]()}
        </section>
      ))}
      {opened && <Detail {...props} item={opened} />}
    </main>
  );
}
