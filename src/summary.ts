import { lstat, readFile } from 'node:fs/promises';
import { type Change, type Repository, Status } from './git-api';

const MAX_BYTES = 1_000_000;
const MAX_NAMES = 3;

const CODE = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|enum|def|func|fn)\s+([\w$]+)/,
  // Só no começo da linha: dentro de uma função, seria só uma variável local.
  /^(?:export\s+)?(?:const|let|var|type)\s+([\w$]+)/,
  /<title>([^<]+)<\/title>/i,
];
const BY_EXTENSION: Record<string, RegExp[]> = {
  md: [/^#{1,6}\s+(.+)/],
  json: [/^\s*"([^"]+)"\s*:/],
  sql: [/^\s*((?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:table|view|function|policy|trigger|type|(?:unique\s+)?index)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:"[^"]+"|[\w.]+))/i],
};

/** Só nomes, nunca o conteúdo da linha: ele poderia ter um segredo. */
function namesIn(path: string, lines: string[]) {
  const patterns = BY_EXTENSION[/\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? ''] ?? CODE;
  const names = new Set<string>();
  for (const line of lines) {
    const name = patterns.map((pattern) => pattern.exec(line)?.[1].trim()).find(Boolean);
    if (name) names.add(name.length > 60 ? `${name.slice(0, 60)}…` : name);
  }
  const all = [...names];
  const more = all.length - MAX_NAMES;
  return all.length ? ` · ${all.slice(0, MAX_NAMES).join(', ')}${more > 0 ? ` e mais ${more}` : ''}` : '';
}

const countLines = (n: number) => `${n} ${n === 1 ? 'linha' : 'linhas'}`;

export function summarizeNew(path: string, text: string): string | undefined {
  if (text.includes('\0')) return undefined;
  const lines = text.split(/\r?\n/);
  if (!lines.at(-1)) lines.pop();
  return lines.length ? `Arquivo novo, ${countLines(lines.length)}${namesIn(path, lines)}` : 'Arquivo novo, vazio';
}

export function summarizeDiff(path: string, diff: string): string | undefined {
  const changed: string[] = [];
  const contexts: string[] = [];
  let added = 0;
  let removed = 0;
  let inHunk = false;
  for (const line of diff.split(/\r?\n/)) {
    const context = /^@@ .*? @@ ?(.*)/.exec(line)?.[1];
    if (context !== undefined) {
      inHunk = true;
      contexts.push(context);
    } else if (inHunk && /^[+-]/.test(line)) {
      if (line[0] === '+') added++;
      else removed++;
      changed.push(line.slice(1));
    }
  }
  if (!added && !removed) return undefined;
  const count = [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ');
  return `${count} ${added + removed === 1 ? 'linha' : 'linhas'}${namesIn(path, [...changed, ...contexts])}`;
}

/** Resumo de uma alteração sem commit, ou undefined quando não dá para resumir. */
export async function summarize(repository: Repository, { uri, status }: Change, staged: boolean): Promise<string | undefined> {
  try {
    if (status === Status.UNTRACKED) {
      const info = await lstat(uri.fsPath);
      return info.isFile() && info.size <= MAX_BYTES ? summarizeNew(uri.path, await readFile(uri.fsPath, 'utf8')) : undefined;
    }
    // Apesar do nome na API, diffWithHEAD compara com o que está staged, como o diff que o clique abre.
    const diff = await (staged ? repository.diffIndexWithHEAD(uri.fsPath) : repository.diffWithHEAD(uri.fsPath));
    return summarizeDiff(uri.path, diff);
  } catch {
    return undefined;
  }
}
