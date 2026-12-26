import { type Cor, estadoDoDeploy, haQuanto, previews, producaoAtual } from '../board';
import type { Deploy } from '../messages';
import { toTitle } from '../title';
import { LOADING, Message, type Props } from './common';
import { Marca } from './icons';
import { Log } from './Log';

const PREVIEW: Record<string, [Cor, string]> = {
  pronto: ['ok', 'Pronto'],
  erro: ['erro', 'Falhou'],
  build: ['leve', 'Em build'],
  cancelado: ['aviso', 'Cancelado'],
};
const PRODUCAO: Record<string, [Cor, string]> = {
  ...PREVIEW,
  // Pronto e mais novo, mas fora do ar: houve um rollback ou a promoção é manual.
  pronto: ['aviso', 'Fora do ar'],
  build: ['leve', 'Publicando'],
};

function DeployItem({ deploy, estado: [cor, texto], view, send, update }: Props & { deploy: Deploy; estado: [Cor, string] }) {
  const { id, state, branch, commit, sha, createdAt } = deploy;
  const log = view.log?.id === id ? view.log.state : undefined;
  function toggle() {
    if (log) return update({ log: undefined });
    update({ log: { id, state: LOADING } });
    send({ type: 'openLog', id });
  }
  return (
    <li>
      <span className={`estado ${cor}`}>
        <Marca cor={cor} /> {texto}
      </span>
      <span className="cresce">
        {commit ? toTitle(commit) : (branch ?? id)}
        <br />
        <code className="leve">{[branch, sha?.slice(0, 7)].filter(Boolean).join(' · ')}</code>
      </span>
      <span className="leve">{haQuanto(createdAt)}</span>
      {state === 'ERROR' && (
        <details className="log-deploy" open={!!log}>
          <summary
            onClick={(event) => {
              // Quem abre e fecha é o estado da tela, que também busca o log.
              event.preventDefault();
              toggle();
            }}
          >
            Ver log do build
          </summary>
          {log && <Log state={log} send={send} />}
        </details>
      )}
    </li>
  );
}

export function Deploys(props: Props) {
  const { deploy = LOADING, code } = props.view.blocks;
  if (deploy.status !== 'ready') return <Message state={deploy} send={props.send} />;
  const { atual, nova } = producaoAtual(deploy.deploys);
  const lista = previews(deploy.deploys, code);
  return (
    <>
      <div className="bloco">
        <h2>No ar agora</h2>
        <p className="leve">A versão que as pessoas usam.</p>
        <ul className="lista">
          {nova && <DeployItem {...props} deploy={nova} estado={PRODUCAO[estadoDoDeploy(nova.state)]} />}
          {atual ? <DeployItem {...props} deploy={atual} estado={['ok', 'Em produção']} /> : <li>Nada em produção ainda.</li>}
        </ul>
      </div>
      <div className="bloco">
        <h2>Previews</h2>
        <p className="leve">Uma cópia de teste por branch. Erros vêm primeiro.</p>
        <ul className="lista">
          {lista.map((item) => (
            <DeployItem key={item.id} {...props} deploy={item} estado={PREVIEW[estadoDoDeploy(item.state)]} />
          ))}
          {!lista.length && <li>Nenhum preview de branch em andamento.</li>}
        </ul>
      </div>
    </>
  );
}
