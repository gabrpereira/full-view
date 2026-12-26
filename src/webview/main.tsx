import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { fase, montarItens } from '../board';
import type { ToWebview } from '../messages';
import { App } from './App';
import type { Send, View } from './common';

declare function acquireVsCodeApi(): { postMessage: Send };

const vscode = acquireVsCodeApi();
const send: Send = (message) => vscode.postMessage(message);
const root = createRoot(document.getElementById('root')!);
let view: View = { blocks: {} };

const render = () => root.render(<App view={view} send={send} update={update} />);

function update(patch: Partial<View>) {
  view = { ...view, ...patch };
  render();
}

const phases = () => new Map(montarItens(view.blocks).map((item) => [item.id, fase(item)]));

function updateBlocks(patch: Partial<View>) {
  const before = phases();
  view = { ...view, ...patch };
  // Anima só quando algum cartão muda de coluna: a transição bloqueia cliques enquanto dura.
  const moved = [...phases()].some(([id, phase]) => before.has(id) && before.get(id) !== phase);
  if (moved && !view.detail && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(() => flushSync(render));
  } else render();
}

window.addEventListener('message', ({ data }: MessageEvent<ToWebview>) => {
  switch (data.type) {
    case 'block': {
      const refreshing = view.refreshing?.filter((id) => id !== data.id);
      updateBlocks({
        refreshing,
        blocks: { ...view.blocks, [data.id]: data.state },
        // Sem a lista, a tabela aberta pode ser de outro projeto.
        ...(data.id === 'tables' && data.state.status !== 'ready' && { table: undefined }),
      });
      if (refreshing?.length === 0) setTimeout(() => update({ refreshing: undefined }), 1500);
      return;
    }
    case 'log':
      // A pessoa pode ter fechado este log ou aberto outro antes da resposta.
      if (view.log?.id === data.id) update({ log: { id: data.id, state: data.state } });
      return;
    case 'table': {
      const { schema, name, page, state } = data;
      const { table } = view;
      if (table?.schema === schema && table.name === name && table.page === page) update({ table: { ...table, state } });
    }
  }
});
update({});
send({ type: 'ready' });
