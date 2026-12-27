/**
 * Postgres error inspection.
 *
 * Drizzle wraps driver errors, so the useful fields (`code`, `constraint`) sit
 * somewhere down the `cause` chain. Walking it once here keeps the services
 * readable and keeps string matching on messages out of business logic.
 */

export interface PgErrorInfo {
  readonly code?: string;
  readonly constraint?: string;
  readonly detail?: string;
  readonly message?: string;
}

export function findPostgresError(error: unknown): PgErrorInfo | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (typeof current === 'object') {
      const candidate = current as Record<string, unknown>;
      const code = typeof candidate.code === 'string' ? candidate.code : undefined;
      if (code) {
        return {
          code,
          constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
          detail: typeof candidate.detail === 'string' ? candidate.detail : undefined,
          message: typeof candidate.message === 'string' ? candidate.message : undefined,
        };
      }
      current = candidate.cause;
      continue;
    }
    break;
  }
  return null;
}

export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const info = findPostgresError(error);
  if (!info || info.code !== '23505') return false;
  if (!constraint) return true;
  return info.constraint === constraint;
}

export function isCheckViolation(error: unknown, constraint?: string): boolean {
  const info = findPostgresError(error);
  if (!info || info.code !== '23514') return false;
  if (!constraint) return true;
  return info.constraint === constraint;
}
