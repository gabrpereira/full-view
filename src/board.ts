import { groupChanges } from './areas';
import type { Blocks, Branch, CodeState, Deploy, GitFile, MigrationFile } from './messages';

export type Cor = 'ok' | 'aviso' | 'erro' | 'leve';
export type Logo = 'github' | 'vercel' | 'supabase';

/** null: não há nenhum. desconhecido: a consulta falhou ou não está configurada. sem-vercel: não há o que esperar da Vercel. */
type Consulta = 'pronto' | 'sem-vercel' | 'erro' | 'build' | 'carregando' | 'desconhecido' | null;

export type MigrationDoItem = MigrationFile & { aplicada: boolean | 'carregando' | 'desconhecida' };

export type Item = {
  id: string;
  titulo: string;
  quando: string;
  data: number;
  arquivos: string[];
  migrations: MigrationDoItem[];
  /** Alterações sem commit. */
  solta?: boolean;
  provavel?: string;
  alteracoes?: GitFile[];
  /** Daqui para baixo, só em branches. */
  branch?: string;
  principal?: string;
  enviar?: number;
  mesclada?: boolean;
  /** antigo: o último preview é de um commit anterior. */
  preview?: Consulta | 'antigo' | 'cancelado';
  producao?: Consulta;
  /** Deploy que falhou, para abrir o log. */
  falha?: string;
};

export const FASES = [
  ['Sem commit', 'Ainda sem branch, só no seu computador'],
  ['Na branch', 'Commitada, mas algo falta'],
  ['Pronta', 'Tudo certo, falta publicar'],
  ['No ar', 'Publicada em produção'],
] as const;

export const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export const pendentes = ({ migrations }: Item) => migrations.filter(({ aplicada }) => aplicada === false).length;
export const temBanco = ({ migrations }: Item) => migrations.length > 0;
const bancoConferido = ({ migrations }: Item) => migrations.every(({ aplicada }) => aplicada === true);

export const semVercel = (i: Item) => (i.mesclada ? i.producao : i.preview) === 'sem-vercel';

export function fase(i: Item): 0 | 1 | 2 | 3 {
  if (i.solta) return 0;
  if (!bancoConferido(i) || i.enviar) return 1;
  if (i.mesclada) {
    if (i.producao === 'pronto' || i.producao === 'sem-vercel') return 3;
    // Já passou pelo preview: só falta a publicação terminar.
    return i.producao === 'build' || i.producao === null ? 2 : 1;
  }
  return i.preview === 'pronto' || i.preview === 'sem-vercel' ? 2 : 1;
}

export function tipo(i: Item) {
  const front = i.arquivos.some((arquivo) => !arquivo.includes('supabase/migrations/'));
  return temBanco(i) ? (front ? 'Front + Banco' : 'Banco') : 'Front';
}

function faltaBanco(i: Item): [Cor, string] | undefined {
  if (pendentes(i)) return ['aviso', pendentes(i) === 1 ? 'Falta: aplicar a migration' : 'Falta: aplicar as migrations'];
  if (bancoConferido(i)) return undefined;
  return i.migrations.some(({ aplicada }) => aplicada === 'carregando')
    ? ['leve', 'Aguarde: conferindo o banco']
    : ['aviso', 'Banco não conferido'];
}

export function falta(i: Item, local?: string): [Cor, string] {
  if (i.solta) {
    if (!i.provavel) return ['leve', 'Você decide a branch no commit'];
    return i.provavel === local ? ['leve', 'Falta: commit'] : ['aviso', `Falta: commit em ${i.provavel}`];
  }
  const consulta = i.mesclada ? i.producao : i.preview;
  if (consulta === 'erro') return ['erro', 'Falta: corrigir o build'];
  if (i.enviar) return ['aviso', 'Falta: push'];
  if (!i.mesclada && i.preview === 'build') return ['leve', 'Aguarde: preview em build'];
  const banco = faltaBanco(i);
  if (banco) return banco;
  if (consulta === 'carregando') return ['leve', 'Aguarde: conferindo a Vercel'];
  if (i.mesclada) {
    if (i.producao === 'pronto') return ['ok', `No ar ${i.quando}`];
    if (i.producao === 'sem-vercel') return ['ok', `Na ${i.principal} ${i.quando}`];
    if (i.producao === 'build') return ['leve', 'Aguarde: publicando'];
    return i.producao === null ? ['aviso', 'Falta: publicar em produção'] : ['aviso', 'Produção não conferida'];
  }
  switch (i.preview) {
    case 'pronto':
    case 'sem-vercel':
      return ['leve', `Falta: merge na ${i.principal}`];
    case 'antigo':
      return ['leve', 'Aguarde: preview do último commit'];
    case 'cancelado':
      return ['aviso', 'Falta: refazer o preview'];
    case null:
      return ['aviso', 'Falta: preview na Vercel'];
    default:
      return ['aviso', 'Preview não conferido'];
  }
}

const PRODUCAO: Record<string, [Cor, string]> = {
  pronto: ['ok', 'Em produção'],
  build: ['leve', 'Publicando'],
  erro: ['erro', 'Publicação falhou'],
  carregando: ['leve', 'Conferindo produção'],
  desconhecido: ['aviso', 'Produção não conferida'],
};
const PREVIEW: Record<string, [Cor, string]> = {
  pronto: ['ok', 'Preview pronto'],
  erro: ['erro', 'Build falhou'],
  build: ['leve', 'Preview em build'],
  antigo: ['leve', 'Preview de um commit anterior'],
  cancelado: ['aviso', 'Preview cancelado'],
  carregando: ['leve', 'Conferindo preview'],
  desconhecido: ['aviso', 'Preview não conferido'],
};

function sinalBanco(i: Item): [Logo, Cor, string] {
  const n = pendentes(i);
  if (n) return ['supabase', 'aviso', contar(n, 'migration pendente', 'migrations pendentes')];
  if (bancoConferido(i)) return ['supabase', 'ok', i.migrations.length === 1 ? 'Migration aplicada' : 'Migrations aplicadas'];
  const [cor, texto] = faltaBanco(i)!;
  return ['supabase', cor, texto.replace('Aguarde: conferindo', 'Conferindo')];
}

export function sinais(i: Item): [Logo, Cor, string][] {
  if (i.solta) {
    const lista: [Logo, Cor, string][] = [['github', 'leve', contar(i.arquivos.length, 'arquivo alterado', 'arquivos alterados')]];
    if (temBanco(i)) lista.push(['supabase', 'aviso', `Traz ${contar(i.migrations.length, 'migration', 'migrations')}`]);
    return lista;
  }
  const lista: [Logo, Cor, string][] = [
    i.enviar
      ? ['github', 'aviso', contar(i.enviar, 'commit a enviar', 'commits a enviar')]
      : ['github', 'ok', i.mesclada ? `Na ${i.principal}` : 'Enviada'],
  ];
  if (!semVercel(i)) {
    if (i.mesclada) lista.push(['vercel', ...(PRODUCAO[i.producao ?? ''] ?? (['aviso', 'Fora da produção'] as const))]);
    else lista.push(['vercel', ...(PREVIEW[i.preview ?? ''] ?? (['leve', i.enviar ? 'Aguardando push' : 'Sem preview recente'] as const))]);
  }
  if (temBanco(i)) lista.push(sinalBanco(i));
  return lista;
}

const relative = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });

export function haQuanto(data: number, agora = Date.now()) {
  const minutos = Math.max(0, Math.floor((agora - data) / 60_000));
  if (minutos < 1) return 'agora';
  if (minutos < 60) return relative.format(-minutos, 'minute');
  if (minutos < 24 * 60) return relative.format(-Math.floor(minutos / 60), 'hour');
  const dias = Math.floor(minutos / (24 * 60));
  return dias < 60 ? relative.format(-dias, 'day') : relative.format(-Math.floor(dias / 30), 'month');
}

type Ready = Extract<CodeState, { status: 'ready' }>;

const EM_BUILD = ['BUILDING', 'INITIALIZING', 'QUEUED'];
export const estadoDoDeploy = (state: string) =>
  state === 'READY' ? 'pronto' : state === 'ERROR' ? 'erro' : EM_BUILD.includes(state) ? 'build' : 'cancelado';

const maisNovo = (deploys: Deploy[]) =>
  deploys.reduce<Deploy | undefined>((a, b) => (a && a.createdAt >= b.createdAt ? a : b), undefined);

/** Produção atual e, se houver, uma publicação mais nova que ainda não entrou no ar. */
export function producaoAtual(deploys: Deploy[]) {
  const atual = deploys.find(({ currentProduction }) => currentProduction);
  const ultima = maisNovo(deploys.filter(({ target }) => target === 'production'));
  return { atual, nova: ultima && ultima.createdAt > (atual?.createdAt ?? 0) ? ultima : undefined };
}

/** Último preview de cada branch que ainda não entrou na main. Erros vêm primeiro. */
export function previews(deploys: Deploy[], code?: CodeState): Deploy[] {
  const git = code?.status === 'ready' && code.linked && code.main ? code : undefined;
  const abertas = new Set(git?.branches.filter(({ merged }) => !merged).map(({ name }) => name));
  const porBranch = new Map<string | undefined, Deploy>();
  for (const deploy of deploys) {
    const { branch, target, createdAt } = deploy;
    if (target === 'production' || (git && !(branch && abertas.has(branch)))) continue;
    if (createdAt > (porBranch.get(branch)?.createdAt ?? -1)) porBranch.set(branch, deploy);
  }
  return [...porBranch.values()].sort(
    (a, b) => Number(b.state === 'ERROR') - Number(a.state === 'ERROR') || b.createdAt - a.createdAt,
  );
}

function consultar(branch: Branch, code: Ready, deploy: Blocks['deploy'] | undefined): Pick<Item, 'preview' | 'producao' | 'falha'> {
  const campo = branch.merged ? 'producao' : 'preview';
  if (!code.linked) return { [campo]: 'desconhecido' };
  if (!deploy || deploy.status === 'loading') return { [campo]: 'carregando' };
  if ('semVercel' in deploy && deploy.semVercel) return { [campo]: 'sem-vercel' };
  if (deploy.status !== 'ready' && deploy.status !== 'empty') return { [campo]: 'desconhecido' };
  const deploys = deploy.status === 'ready' ? deploy.deploys : [];

  if (branch.merged) {
    const { atual, nova } = producaoAtual(deploys);
    if (atual && !code.unpublished) return { producao: 'desconhecido' };
    if (atual && !code.unpublished!.includes(branch.tip)) return { producao: 'pronto' };
    const estado = nova && estadoDoDeploy(nova.state);
    if (estado === 'erro') return { producao: estado, falha: nova!.id };
    return { producao: estado === 'build' ? estado : null };
  }
  // O preview existente é de antes dos commits que faltam enviar.
  if (branch.toPush) return { preview: null };
  const ultimo = maisNovo(deploys.filter((item) => item.branch === branch.name && item.target !== 'production'));
  if (!ultimo) return { preview: null };
  if (ultimo.sha && ultimo.sha !== branch.tip) return { preview: 'antigo' };
  const estado = estadoDoDeploy(ultimo.state);
  return { preview: estado, falha: estado === 'erro' ? ultimo.id : undefined };
}

/** Junta o que veio do Git, da Vercel e do Supabase em um item por alteração. */
export function montarItens({ code, deploy, migrations }: Partial<Blocks>, agora = Date.now()): Item[] {
  if (code?.status !== 'ready') return [];
  const conferido = code.linked && (migrations?.status === 'ready' || migrations?.status === 'empty');
  const aplicadas = new Set(
    migrations?.status === 'ready'
      ? migrations.migrations.filter(({ situation }) => situation !== 'pending').map(({ version }) => version)
      : [],
  );
  const conferir = (arquivos: MigrationFile[]): MigrationDoItem[] =>
    arquivos.map((arquivo) => ({
      ...arquivo,
      aplicada: conferido
        ? aplicadas.has(arquivo.version)
        : code.linked && (!migrations || migrations.status === 'loading')
          ? 'carregando'
          : 'desconhecida',
    }));

  const soltas = groupChanges(code.changes, code).map(({ id, area, provavel, files }): Item => ({
    id: `solta:${id}`,
    solta: true,
    titulo: area ?? provavel ?? 'Compartilhado',
    provavel,
    quando: 'agora',
    data: agora,
    // O mesmo arquivo pode ter uma parte staged e outra não.
    arquivos: [...new Set(files.map(({ path }) => path))],
    alteracoes: files,
    migrations: conferir([...new Map(files.flatMap(({ migration }) => (migration ? [[migration.file, migration]] : []))).values()]),
  }));
  const branches = code.branches.map((branch): Item => ({
    id: `branch:${branch.name}`,
    titulo: branch.title,
    branch: branch.name,
    principal: code.main,
    quando: haQuanto(branch.date, agora),
    data: branch.date,
    enviar: branch.toPush,
    mesclada: branch.merged,
    arquivos: branch.files,
    migrations: conferir(branch.migrations),
    ...consultar(branch, code, deploy),
  }));
  return [...soltas, ...branches.sort((a, b) => b.data - a.data)];
}

export type Pendente = { version: string; name: string; file?: string; de: string };

/** Migrations da pasta e das branches que o banco ainda não tem, sem repetir. */
export function migrationsPendentes(itens: Item[], migrations: Blocks['migrations'] | undefined): Pendente[] {
  const lista = new Map<string, Pendente>();
  for (const item of itens) {
    for (const { version, name, aplicada } of item.migrations) {
      if (aplicada !== false || lista.has(version)) continue;
      lista.set(version, { version, name, de: `Vem de ${item.branch ?? `${item.titulo} (sem commit)`}` });
    }
  }
  if (migrations?.status === 'ready') {
    for (const { version, name, situation, file } of migrations.migrations) {
      if (situation === 'pending') lista.set(version, { version, name, file, de: lista.get(version)?.de ?? 'Está na pasta' });
    }
  }
  return [...lista.values()].sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}
