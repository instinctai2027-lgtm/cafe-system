import type { ZodTypeAny, output } from 'zod';
import { ZodError } from 'zod';
import { AppError, errors, isAppError } from '@/server/errors';
import { isTransientDbError } from '@/db/retry';
import { idempotencyKeySchema } from '@/server/validation/orders';

/**
 * HTTP plumbing shared by every route handler.
 *
 * Handlers are plain `Request -> Response` functions with no framework state, so
 * the same code path can be exercised by a test without booting Next.
 */

export type ApiResponse<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: string;
        readonly message: string;
        readonly details: readonly unknown[];
        readonly retryable: boolean;
      };
    };

export function jsonOk<T>(data: T, init: ResponseInit = {}): Response {
  return Response.json({ ok: true, data } satisfies ApiResponse<T>, {
    status: 200,
    ...init,
    headers: { 'cache-control': 'no-store', ...(init.headers ?? {}) },
  });
}

export function jsonError(error: unknown): Response {
  const appError = toAppError(error);
  return Response.json(
    {
      ok: false,
      error: {
        code: appError.code,
        message: appError.message,
        details: appError.details,
        retryable: appError.retryable,
      },
    } satisfies ApiResponse<never>,
    { status: appError.status, headers: { 'cache-control': 'no-store' } },
  );
}

export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  // A dead connection anywhere in the request - including the session lookup,
  // which runs before any service-level retry - still has to reach the client as
  // a retryable 503 rather than a generic 500.
  if (isTransientDbError(error)) return errors.databaseUnavailable(error);
  if (error instanceof ZodError) {
    return new AppError('VALIDATION_ERROR', 'The request body is not valid.', {
      details: error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  console.error('Unhandled API error', error);
  return new AppError('INTERNAL', 'Something went wrong. The request was not completed.', {
    cause: error,
  });
}

export async function readJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new AppError('VALIDATION_ERROR', 'Send the body as application/json.', {
      details: [{ field: 'content-type', message: 'Unsupported media type' }],
    });
  }
  try {
    return await request.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', 'The request body is not valid JSON.');
  }
}

/**
 * Parses with the schema's *output* type, so a field with `.default()` is
 * non-optional for callers and services never have to re-check it.
 */
export function parseBody<S extends ZodTypeAny>(schema: S, data: unknown): output<S> {
  return schema.parse(data) as output<S>;
}

export function requireIdempotencyKey(request: Request, body?: unknown): string {
  const header = request.headers.get('idempotency-key');
  const fromBody =
    body && typeof body === 'object' && 'idempotencyKey' in body
      ? String((body as Record<string, unknown>).idempotencyKey ?? '')
      : '';
  const raw = header?.trim() || fromBody;
  if (!raw) {
    throw new AppError('VALIDATION_ERROR', 'An Idempotency-Key header is required.', {
      details: [{ field: 'Idempotency-Key', message: 'Missing idempotency key' }],
    });
  }
  return idempotencyKeySchema.parse(raw);
}

export function clientMeta(request: Request): { ip: string | null; userAgent: string | null } {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? (forwarded.split(',')[0]?.trim() ?? null) : request.headers.get('x-real-ip');
  return { ip, userAgent: request.headers.get('user-agent') };
}

/** Wraps a handler so every thrown error becomes the same JSON error shape. */
/**
 * Cross-site request guard.
 *
 * The session cookie is SameSite=Lax, which already stops a cross-site form post
 * from carrying it. This is the second lock: a mutating request that arrives with
 * an Origin header naming a different host is refused before the handler runs.
 * Requests without an Origin header (curl, a native app, a service worker) are
 * allowed, because rejecting them would break the documented API for no gain.
 */
export function assertSameOrigin(request: Request): void {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
  const origin = request.headers.get('origin');
  if (!origin) return;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new AppError('FORBIDDEN', 'That request came from an origin this server does not recognise.');
  }
  const targetHost = request.headers.get('host') ?? new URL(request.url).host;
  if (originHost !== targetHost) {
    throw new AppError('FORBIDDEN', 'That request came from another site.');
  }
}

export function route<T extends unknown[]>(
  handler: (...args: T) => Promise<Response>,
): (...args: T) => Promise<Response> {
  return async (...args: T) => {
    try {
      const first = args[0];
      if (first instanceof Request) assertSameOrigin(first);
      return await handler(...args);
    } catch (error) {
      await noteServerFailure(args[0], error);
      return jsonError(error);
    }
  };
}

/**
 * Records a 5xx so the health check has a real error rate to measure.
 *
 * Best effort by design: if the database is the problem, this cannot record
 * anything either, and it must never replace the response the caller deserves.
 */
async function noteServerFailure(first: unknown, error: unknown): Promise<void> {
  try {
    if (!(first instanceof Request)) return;
    const appError = toAppError(error);
    if (appError.status < 500) return;
    const { getDb } = await import('@/db');
    const { recordErrorEvent } = await import('@/server/services/health');
    await recordErrorEvent(getDb(), {
      path: new URL(first.url).pathname,
      status: appError.status,
      code: appError.code,
    });
  } catch {
    // Nothing to do: the failure that brought us here is the one that matters.
  }
}
