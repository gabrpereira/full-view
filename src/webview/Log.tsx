import type { LogState } from '../messages';
import { Message, type Send } from './common';

// Função estável: o React só a chama quando o log abre, e a atualização automática não mexe na rolagem.
const reveal = (element: HTMLElement | null) => {
  const log = element?.parentElement;
  // Rola só o log: scrollIntoView moveria a página junto.
  if (log) log.scrollTop = element.offsetTop - log.offsetTop - log.clientHeight / 2;
};

export function Log({ state, send }: { state: LogState; send: Send }) {
  if (state.status !== 'ready') return <Message state={state} send={send} />;
  const { lines, errorIndex } = state;
  if (errorIndex < 0) return <pre className="log">{lines.join('\n')}</pre>;
  return (
    <pre className="log">
      {lines.slice(0, errorIndex).map((line) => `${line}\n`).join('')}
      <mark ref={reveal}>{lines[errorIndex]}</mark>
      {lines.slice(errorIndex + 1).map((line) => `\n${line}`).join('')}
    </pre>
  );
}
