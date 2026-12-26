/**
 * The wire contract between the tablet outbox and the server.
 *
 * These types are shared by the browser outbox and the server route handlers so
 * the retry classification cannot drift between the two sides.
 */

export type OrderSubmissionPayload = {
  readonly branchId: string;
  readonly tableId?: string | null;
  readonly source: 'WAITER' | 'QR' | 'KIOSK' | 'POS' | 'WEBSITE';
  readonly serviceType: 'DINE_IN' | 'TAKEAWAY';
  readonly items: readonly {
    readonly productId: string;
    readonly quantity: number;
    readonly modifierIds: readonly string[];
    readonly notes?: string | null;
  }[];
  readonly notes?: string | null;
  readonly customerName?: string | null;
  /** What the tablet believed the total was, so the server can flag price drift. */
  readonly expectedTotalMinor?: number | null;
};

export type OutboxEntryStatus = 'pending' | 'sending' | 'needs_review' | 'failed' | 'sent';

export interface OutboxEntry<TPayload = unknown> {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly endpoint: string;
  readonly payload: TPayload;
  status: OutboxEntryStatus;
  attempts: number;
  nextAttemptAt: number;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  readonly createdAt: number;
  updatedAt: number;
}

export interface OutboxStorage {
  put(entry: OutboxEntry): Promise<void>;
  get(id: string): Promise<OutboxEntry | undefined>;
  listAll(): Promise<OutboxEntry[]>;
  listReady(now: number, limit: number): Promise<OutboxEntry[]>;
  update(id: string, patch: Partial<OutboxEntry>): Promise<void>;
  delete(id: string): Promise<void>;
}

export type SendOutcome =
  | { readonly ok: true; readonly status: number; readonly body?: unknown }
  | {
      readonly ok: false;
      readonly status?: number;
      readonly errorCode?: string;
      readonly errorMessage?: string;
      /** The request never reached the server (offline, DNS, timeout). */
      readonly networkFailure?: boolean;
    };

export interface FlushReport {
  sent: number;
  retrying: number;
  needsReview: number;
  failed: number;
}
