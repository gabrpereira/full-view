import type { Branch, GitFile } from './messages';

/** Áreas comuns: nome na tela e as palavras, sem acento, que as identificam em pastas, arquivos e branches. */
const KNOWN: [label: string, ...words: string[]][] = [
  ['Finanças', 'financas', 'financeiro', 'finance', 'finances', 'financial'],
  ['Saúde', 'saude', 'treino', 'treinos', 'health', 'workout', 'workouts'],
  ['Hábitos', 'habitos', 'habito', 'habits', 'habit'],
  ['Tarefas', 'tarefas', 'tarefa', 'tasks', 'task'],
  ['Estudos', 'estudos', 'cadernos', 'studies', 'study'],
  ['Agenda', 'agenda', 'calendario', 'calendar'],
  ['Configurações', 'configuracoes', 'configuracao', 'settings'],
  ['Painel', 'painel', 'dashboard'],
  ['Assistente', 'assistente', 'assistant'],
  ['Login', 'login', 'signup', 'cadastro'],
  ['Usuários', 'usuarios', 'usuario', 'users', 'user'],
  ['Relatórios', 'relatorios', 'relatorio', 'reports', 'report'],
];
const LABELS = new Map(KNOWN.flatMap(([label, ...words]) => words.map((word) => [word, label] as const)));

/** Pastas em que o próximo nome é o de uma página ou funcionalidade. */
const PAGES = new Set(['pages', 'views', 'screens', 'features', 'modules', 'routes', 'app']);
/** Pastas de apoio: só contam quando o nome traz uma área conhecida. */
const SUPPORT = new Set(['components', 'hooks', 'lib', 'services', 'stores', 'api', 'utils']);
const GENERIC = new Set(['page', 'layout', 'index', 'route', 'loading', 'error', 'app', 'not', 'ui', 'common', 'shared']);

const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Nome da área do arquivo, ou undefined quando o caminho não deixa claro. */
export function areaOf(path: string): string | undefined {
  const parts = path.split('/');
  const start = parts.findIndex((part) => PAGES.has(part) || SUPPORT.has(part));
  // Só a raiz do código: "docs/pages" ou "supabase/functions/x/lib" não dizem de que área é.
  if (start < 0 || parts.slice(0, start).includes('supabase')) return undefined;
  const inside = parts.slice(start + 1).map((part) => part.replace(/\.\w+$/, ''));
  for (const word of inside.flatMap(words)) if (LABELS.has(word)) return LABELS.get(word);
  if (!PAGES.has(parts[start])) return undefined;
  // Pastas entre parênteses ou colchetes são grupos e parâmetros de rota.
  const name = words(inside.find((part) => !/^[([]/.test(part)) ?? '').filter((word) => word !== 'page' && word !== 'screen');
  return name.length && !GENERIC.has(name[0]) ? capitalize(name.join(' ')) : undefined;
}

const matchesName = (branch: string, area: string) => {
  const inBranch = words(branch);
  const inArea = words(area);
  return inBranch.some((word) => LABELS.get(word) === area) || inArea.every((word) => inBranch.includes(word));
};

const only = (names: string[]) => (names.length === 1 ? names[0] : undefined);

export type Group = { id: string; area?: string; provavel?: string; files: GitFile[] };

/** Agrupa as alterações sem commit. Só aponta uma branch quando há uma única candidata. */
export function groupChanges(
  changes: GitFile[],
  { branch: current, main, branches, branchNames }: { branch?: string; main?: string; branches: Branch[]; branchNames: string[] },
): Group[] {
  const open = branches.filter(({ name, merged }) => !merged && name !== main);
  const names = branchNames.filter((name) => name !== main);
  const areas = new Map(open.map(({ name, files }) => [name, new Set(files.map(areaOf))]));

  function likelyBranch(path: string, area: string | undefined) {
    const touched = open.filter(({ files }) => files.includes(path)).map(({ name }) => name);
    // Estar na branch da área vale mais que outra branch ter mexido nela.
    if (current && current !== main && (touched.includes(current) || (area && matchesName(current, area)))) return current;
    const named = area ? names.filter((name) => matchesName(name, area)) : [];
    return (
      only(named) ||
      only(touched) ||
      // Com empate no nome, ter mexido na área é pista fraca demais para desempatar.
      (area && !named.length && only(open.filter(({ name }) => areas.get(name)!.has(area)).map(({ name }) => name))) ||
      undefined
    );
  }

  const groups = new Map<string, Group>();
  function add(file: GitFile, area?: string, provavel?: string) {
    const id = provavel ? `branch:${provavel}` : area ? `area:${area}` : 'comum';
    const group = groups.get(id) ?? { id, area, provavel, files: [] };
    group.area ??= area;
    group.files.push(file);
    groups.set(id, group);
  }

  const migrations: GitFile[] = [];
  for (const file of changes) {
    const area = areaOf(file.path);
    const provavel = likelyBranch(file.path, area);
    if (file.migration && !provavel) migrations.push(file);
    else add(file, area, provavel);
  }
  // O nome da migration não diz a área: ela acompanha as outras alterações só se todas forem de um mesmo grupo.
  const target = only([...groups.keys()].filter((id) => id !== 'comum'));
  for (const file of migrations) {
    const group = target ? groups.get(target) : undefined;
    add(file, group?.area, group?.provavel);
  }
  return [...groups.values()].sort((a, b) => Number(a.id === 'comum') - Number(b.id === 'comum'));
}
