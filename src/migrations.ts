import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fail, toState } from './http';
import type { Migration, MigrationFile, MigrationsState } from './messages';
import { getMigrations, type Target } from './supabase';

export const migrationPath = (folder: string, file: string) => join(folder, 'supabase', 'migrations', file);

/** Mesmo padrão do Supabase CLI, que ignora os outros arquivos. */
export function parseMigration(file: string): MigrationFile | undefined {
  const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file) ?? [];
  return version ? { version, name, file } : undefined;
}

export async function localMigrations(folder: string) {
  let files: string[];
  try {
    files = await readdir(migrationPath(folder, ''));
  } catch (reason) {
    if ((reason as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw fail('Não foi possível ler a pasta supabase/migrations.');
  }
  return files.flatMap((file) => parseMigration(file) ?? []);
}

const ORDER = { pending: 0, remote: 1, applied: 2 };

export async function loadMigrations(target: Target, folder: string): Promise<MigrationsState> {
  try {
    const [local, { data: remote }] = await Promise.all([localMigrations(folder), getMigrations(target)]);
    const applied = new Set(remote.map(({ version }) => version));
    const inFolder = new Set(local.map(({ version }) => version));
    const migrations: Migration[] = [
      ...local.map((item) => ({ ...item, situation: applied.has(item.version) ? ('applied' as const) : ('pending' as const) })),
      ...remote
        .filter(({ version }) => !inFolder.has(version))
        .map(({ version, name }) => ({ version, name: name ?? '', situation: 'remote' as const })),
    ];
    if (!migrations.length) return { status: 'empty', message: 'Nenhuma migration na pasta nem no banco.' };
    migrations.sort(
      (a, b) =>
        ORDER[a.situation] - ORDER[b.situation] || b.version.localeCompare(a.version, undefined, { numeric: true }),
    );
    return { status: 'ready', migrations };
  } catch (reason) {
    return toState(reason);
  }
}
