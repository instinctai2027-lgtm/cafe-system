/**
 * Tiny fetch wrapper for the client components.
 *
 * The server always answers with `{ ok, data }` or `{ ok, error }`, so the UI
 * has one error shape to render and can tell a retryable failure from one that
 * needs a human (price changed, product 86'd, not enough stock).
 */

export interface ApiErrorBody {
  code: string;
  message: string;
  /** The server's own sentence in Arabic, when it has a better one than the code. */
  messageAr?: string;
  details: { field?: string; message?: string }[];
  retryable: boolean;
}

export class ApiError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details: ApiErrorBody["details"];
  readonly messageAr?: string;
  readonly status: number;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code;
    this.retryable = body.retryable;
    this.details = body.details ?? [];
    this.messageAr = body.messageAr;
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
    credentials: "same-origin",
  });

  const payload = (await response.json().catch(() => null)) as
    { ok: true; data: T } | { ok: false; error: ApiErrorBody } | null;

  if (!payload) {
    throw new ApiError(response.status, {
      code: "NETWORK",
      message: "The server did not return a readable response.",
      details: [],
      retryable: true,
    });
  }
  if (!payload.ok) {
    throw new ApiError(response.status, payload.error);
  }
  return payload.data;
}
