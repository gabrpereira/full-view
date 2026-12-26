const TIPO_DO_COMMIT = /^(feat|fix|chore|docs|style|refactor|perf|test|build|ci|revert)(\([^)]*\))?!?:\s+/i;

/** Título legível a partir do commit: sem o prefixo "feat(x):" e com inicial maiúscula. */
export function toTitle(message: string) {
  const subject = message.split('\n')[0].replace(TIPO_DO_COMMIT, '');
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}
