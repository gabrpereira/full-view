import type { BlockId, Blocks, BlockState, LogState, TableState, ToExtension } from '../messages';

export type Tab = 'quadro' | 'deploys' | 'banco';

/** Tudo o que a tela mostra. Vive só na memória da webview. */
export type View = {
  blocks: Partial<Blocks>;
  tab?: Tab;
  /** Id do item aberto no detalhe. */
  detail?: string;
  /** Blocos que ainda não responderam ao "Atualizar tudo". */
  refreshing?: BlockId[];
  log?: { id: string; state: LogState };
  schema?: string;
  search?: string;
  table?: { schema: string; name: string; page: number; state: TableState };
};
export type Send = (message: ToExtension) => void;
export type Update = (patch: Partial<View>) => void;
export type Props = { view: View; send: Send; update: Update };

export const LOADING: BlockState = { status: 'loading' };

const STATUS: Record<BlockState['status'], [label: string, color: string]> = {
  loading: ['Carregando…', 'leve'],
  empty: ['Vazio', 'leve'],
  error: ['Erro', 'erro'],
  unconfigured: ['Não configurado', 'aviso'],
  unavailable: ['Indisponível', 'aviso'],
};

export function Message({ state, send }: { state: BlockState; send: Send }) {
  const [label, color] = STATUS[state.status];
  return (
    <div className="mensagem">
      <div role="status">
        <p className={color}>{label}</p>
        {state.status !== 'loading' && <p>{state.message}</p>}
      </div>
      {state.status !== 'loading' && state.reconfigure && (
        <button type="button" className="bt" onClick={() => send({ type: 'configure' })}>
          {state.status === 'unconfigured' ? 'Configurar' : 'Reconfigurar'}
        </button>
      )}
    </div>
  );
}
