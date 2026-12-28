import type { ZodTypeAny, output } from "zod";
import { ZodError } from "zod";
import { AppError, errors, isAppError } from "@/server/errors";
import { isTransientDbError } from "@/db/retry";
import { idempotencyKeySchema } from "@/server/validation/orders";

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
        readonly messageAr?: string;
        readonly details: readonly unknown[];
        readonly retryable: boolean;
      };
    };

export function jsonOk<T>(data: T, init: ResponseInit = {}): Response {
  return Response.json({ ok: true, data } satisfies ApiResponse<T>, {
    status: 200,
    ...init,
    headers: { "cache-control": "no-store", ...(init.headers ?? {}) },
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
        messageAr: appError.messageAr,
        retryable: appError.retryable,
      },
    } satisfies ApiResponse<never>,
    { status: appError.status, headers: { "cache-control": "no-store" } },
  );
}

/** The innermost error that carries a SQLSTATE. */
function unwrapDatabaseError(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}

/**
 * Turns a database rule into an answer the screen can show.
 *
 * A check constraint or a duplicate key is the last line of defence, not a bug in
 * the request: the person typing deserves to be told which rule they hit, in the
 * language of the screen, instead of a 500 with a stack trace in the log. The
 * codes are PostgreSQL's SQLSTATE class 23 (integrity constraint violation).
 */
function databaseViolation(error: unknown): AppError | null {
  // Drizzle wraps the driver's error, so the SQLSTATE sits on the cause chain
  // rather than on the error the route sees.
  const source = unwrapDatabaseError(error);
  const code = (source as { code?: unknown }).code;
  const constraint = (source as { constraint?: unknown }).constraint;
  const name = typeof constraint === "string" ? constraint : null;
  const details = name ? [{ field: name, message: name }] : [];
  if (code === "23505")
    return new AppError("CONFLICT", "That already exists.", { details });
  if (code === "23503") {
    return new AppError(
      "VALIDATION_ERROR",
      "Something this entry refers to does not exist.",
      { details },
    );
  }
  if (
    code === "23514" ||
    code === "23502" ||
    code === "22P02" ||
    code === "22003"
  ) {
    return new AppError(
      "VALIDATION_ERROR",
      "One of these values is not allowed here.",
      { details },
    );
  }
  return null;
}

export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  // A dead connection anywhere in the request - including the session lookup,
  // which runs before any service-level retry - still has to reach the client as
  // a retryable 503 rather than a generic 500.
  if (isTransientDbError(error)) return errors.databaseUnavailable(error);
  if (error instanceof ZodError) {
    return new AppError("VALIDATION_ERROR", "The request body is not valid.", {
      details: error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
  }
  const violation = databaseViolation(error);
  if (violation) return violation;
  console.error("Unhandled API error", error);
  return new AppError(
    "INTERNAL",
    "Something went wrong. The request was not completed.",
    {
      cause: error,
    },
  );
}

/**
 * The largest body any route in this app accepts.
 *
 * The biggest legitimate payload is an offline outbox batch from a waiter's
 * phone; 256 KB is several times that. Anything larger is refused before it is
 * parsed, so a large body cannot be turned into memory and CPU on a function
 * that also serves the kitchen.
 */
export const MAX_BODY_BYTES = 256 * 1024;

export async function readJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Send the body as application/json.",
      {
        details: [{ field: "content-type", message: "Unsupported media type" }],
      },
    );
  }

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new AppError("VALIDATION_ERROR", "The request body is too large.", {
      details: [
        { field: "content-length", message: `Limit ${MAX_BODY_BYTES} bytes` },
      ],
    });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    // A chunked body carries no content-length, so the real size is checked too.
    throw new AppError("VALIDATION_ERROR", "The request body is too large.", {
      details: [{ field: "body", message: `Limit ${MAX_BODY_BYTES} bytes` }],
    });
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError(
      "VALIDATION_ERROR",
      "The request body is not valid JSON.",
    );
  }
}

/**
 * Parses with the schema's *output* type, so a field with `.default()` is
 * non-optional for callers and services never have to re-check it.
 */
export function parseBody<S extends ZodTypeAny>(
  schema: S,
  data: unknown,
): output<S> {
  return schema.parse(data) as output<S>;
}

export function requireIdempotencyKey(
  request: Request,
  body?: unknown,
): string {
  const header = request.headers.get("idempotency-key");
  const fromBody =
    body && typeof body === "object" && "idempotencyKey" in body
      ? String((body as Record<string, unknown>).idempotencyKey ?? "")
      : "";
  const raw = header?.trim() || fromBody;
  if (!raw) {
    throw new AppError(
      "VALIDATION_ERROR",
      "An Idempotency-Key header is required.",
      {
        details: [
          { field: "Idempotency-Key", message: "Missing idempotency key" },
        ],
      },
    );
  }
  return idempotencyKeySchema.parse(raw);
}

/**
 * The client's address, as far as it can be trusted.
 *
 * `x-forwarded-for` is a list any client can start: the first entry is a claim,
 * not a fact, so taking it let a caller rotate the header and walk past any
 * per-IP limit. Order of trust:
 *   1. `x-vercel-forwarded-for` - written by the platform, overwritten on every
 *      request, so the client cannot forge it. This is the one production uses.
 *   2. `x-real-ip` - set by most reverse proxies.
 *   3. The LAST entry of `x-forwarded-for` - the hop appended by the proxy in
 *      front of us, which is the closest to the truth a bare list can offer.
 * Behind no proxy at all every header is absent and the IP is null, which the
 * rate limiter treats as its own shared bucket rather than as unlimited.
 */
export function clientIp(request: Request): string | null {
  const platform = request.headers.get("x-vercel-forwarded-for");
  if (platform) {
    const first = platform.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp?.trim()) return realIp.trim();

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded
      .split(",")
      .map((hop) => hop.trim())
      .filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }

  return null;
}

export function clientMeta(request: Request): {
  ip: string | null;
  userAgent: string | null;
} {
  return {
    ip: clientIp(request),
    userAgent: request.headers.get("user-agent"),
  };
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
  if (
    request.method === "GET" ||
    request.method === "HEAD" ||
    request.method === "OPTIONS"
  )
    return;
  const origin = request.headers.get("origin");
  if (!origin) return;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new AppError(
      "FORBIDDEN",
      "That request came from an origin this server does not recognise.",
    );
  }
  const targetHost = request.headers.get("host") ?? new URL(request.url).host;
  if (originHost !== targetHost) {
    throw new AppError("FORBIDDEN", "That request came from another site.");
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
async function noteServerFailure(
  first: unknown,
  error: unknown,
): Promise<void> {
  try {
    if (!(first instanceof Request)) return;
    const appError = toAppError(error);
    if (appError.status < 500) return;
    const { getDb } = await import("@/db");
    const { recordErrorEvent } = await import("@/server/services/health");
    await recordErrorEvent(getDb(), {
      path: new URL(first.url).pathname,
      status: appError.status,
      code: appError.code,
    });
  } catch {
    // Nothing to do: the failure that brought us here is the one that matters.
  }
}
