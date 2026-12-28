/**
 * One error type for the whole domain layer.
 *
 * Every failure that a caller is expected to handle carries a stable machine
 * code, an HTTP status, a human message and - importantly for the offline
 * outbox - a `retryable` flag that says whether repeating the same request
 * later could succeed unchanged.
 */

/** Every code the domain layer can answer with, as a value as well as a type. */
export const ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "CONFLICT",
  "SECTION_NOT_EMPTY",
  "SECTION_EXISTS",
  "TABLE_BUSY",
  "TABLE_HAS_OPEN_ORDER",
  "IDEMPOTENCY_KEY_REUSED",
  "INVALID_TRANSITION",
  "VERSION_CONFLICT",
  "PRODUCT_UNAVAILABLE",
  "MODIFIER_INVALID",
  "INSUFFICIENT_STOCK",
  "PRICE_CHANGED",
  "ORDER_NOT_PAYABLE",
  "PAYMENT_EXCEEDS_BALANCE",
  "SHIFT_ALREADY_OPEN",
  "SHIFT_NOT_OPEN",
  "SHIFT_CLOSED",
  "MANAGER_APPROVAL_REQUIRED",
  "CUSTOMER_REQUIRED",
  "CUSTOMER_EXISTS",
  "CUSTOMER_PHONE_INVALID",
  "CUSTOMER_NAME_INVALID",
  "CUSTOMER_NAME_REQUIRED",
  "INVALID_CREDENTIALS",
  "TABLE_TOKEN_INVALID",
  "TENANT_FORBIDDEN",
  "BRANCH_FORBIDDEN",
  "RATE_LIMITED",
  "OTP_DELIVERY_FAILED",
  "DATABASE_UNAVAILABLE",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  CONFLICT: 409,
  SECTION_NOT_EMPTY: 409,
  SECTION_EXISTS: 409,
  TABLE_BUSY: 409,
  TABLE_HAS_OPEN_ORDER: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  INVALID_TRANSITION: 409,
  VERSION_CONFLICT: 409,
  PRODUCT_UNAVAILABLE: 409,
  MODIFIER_INVALID: 422,
  INSUFFICIENT_STOCK: 409,
  PRICE_CHANGED: 409,
  ORDER_NOT_PAYABLE: 409,
  PAYMENT_EXCEEDS_BALANCE: 409,
  SHIFT_ALREADY_OPEN: 409,
  SHIFT_NOT_OPEN: 409,
  SHIFT_CLOSED: 409,
  MANAGER_APPROVAL_REQUIRED: 403,
  CUSTOMER_REQUIRED: 422,
  CUSTOMER_EXISTS: 409,
  CUSTOMER_PHONE_INVALID: 422,
  CUSTOMER_NAME_INVALID: 422,
  CUSTOMER_NAME_REQUIRED: 422,
  INVALID_CREDENTIALS: 401,
  TABLE_TOKEN_INVALID: 404,
  TENANT_FORBIDDEN: 403,
  BRANCH_FORBIDDEN: 403,
  RATE_LIMITED: 429,
  OTP_DELIVERY_FAILED: 503,
  DATABASE_UNAVAILABLE: 503,
  INTERNAL: 500,
};

/**
 * Whether the identical request could succeed if repeated later.
 *
 * Used by the offline outbox to decide between retrying with backoff and
 * surfacing the problem to the waiter. Note that "insufficient stock" and
 * "product unavailable" are deliberately NOT retryable: retrying cannot help
 * until a human changes the menu or the stock, so the UI must ask the waiter.
 */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "CONFLICT",
  "VERSION_CONFLICT",
  "RATE_LIMITED",
  "OTP_DELIVERY_FAILED",
  "DATABASE_UNAVAILABLE",
  "INTERNAL",
]);

export interface ErrorDetail {
  readonly field?: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: readonly ErrorDetail[];
  readonly retryable: boolean;
  /**
   * The same sentence in Arabic, when the server can say it better than the
   * screen's generic line for the code. A conflict is "that table number is
   * taken" or "you already have a shift open" - one generic sentence for all of
   * them tells the cashier something that is not true.
   */
  readonly messageAr?: string;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      details?: readonly ErrorDetail[];
      retryable?: boolean;
      cause?: unknown;
      messageAr?: string;
    } = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "AppError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = options.details ?? [];
    this.retryable = options.retryable ?? RETRYABLE.has(code);
    this.messageAr = options.messageAr;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      details: this.details,
      retryable: this.retryable,
    };
  }
}

export const errors = {
  unauthenticated: (message = "Sign in to continue.") =>
    new AppError("UNAUTHENTICATED", message),
  forbidden: (
    message = "You do not have permission to do that.",
    details?: ErrorDetail[],
  ) => new AppError("FORBIDDEN", message, { details }),
  notFound: (message = "Not found.") => new AppError("NOT_FOUND", message),
  validation: (message: string, details?: ErrorDetail[]) =>
    new AppError("VALIDATION_ERROR", message, { details }),
  conflict: (message: string, details?: ErrorDetail[], messageAr?: string) =>
    new AppError("CONFLICT", message, { details, messageAr }),
  /** A menu section that still holds items: the screen says how many. */
  sectionNotEmpty: (message: string, details?: ErrorDetail[]) =>
    new AppError("SECTION_NOT_EMPTY", message, { details }),
  /** Two sections with the same name in one cafe. */
  sectionExists: (message: string) => new AppError("SECTION_EXISTS", message),
  /** Somebody is sitting at this table right now. */
  tableBusy: (message: string) => new AppError("TABLE_BUSY", message),
  /** An order on this table has not been paid or cancelled yet. */
  tableHasOpenOrder: (message: string, details?: ErrorDetail[]) =>
    new AppError("TABLE_HAS_OPEN_ORDER", message, { details }),
  databaseUnavailable: (cause?: unknown) =>
    new AppError(
      "DATABASE_UNAVAILABLE",
      "The database did not answer in time. Try again in a moment.",
      {
        cause,
        retryable: true,
      },
    ),
  idempotencyReuse: (
    message = "This idempotency key was already used with a different request body.",
  ) => new AppError("IDEMPOTENCY_KEY_REUSED", message),
  invalidTransition: (message: string, details?: ErrorDetail[]) =>
    new AppError("INVALID_TRANSITION", message, { details }),
  versionConflict: (
    message = "This record changed while you were working on it. Reload and try again.",
  ) => new AppError("VERSION_CONFLICT", message),
  productUnavailable: (message: string, details?: ErrorDetail[]) =>
    new AppError("PRODUCT_UNAVAILABLE", message, { details }),
  modifierInvalid: (message: string, details?: ErrorDetail[]) =>
    new AppError("MODIFIER_INVALID", message, { details }),
  insufficientStock: (message: string, details?: ErrorDetail[]) =>
    new AppError("INSUFFICIENT_STOCK", message, { details }),
  priceChanged: (message: string, details?: ErrorDetail[]) =>
    new AppError("PRICE_CHANGED", message, { details }),
  orderNotPayable: (message: string) =>
    new AppError("ORDER_NOT_PAYABLE", message),
  paymentExceedsBalance: (message: string, details?: ErrorDetail[]) =>
    new AppError("PAYMENT_EXCEEDS_BALANCE", message, { details }),
  managerApprovalRequired: (
    message = "A manager PIN is required for this action.",
    details?: ErrorDetail[],
  ) => new AppError("MANAGER_APPROVAL_REQUIRED", message, { details }),
  customerRequired: (
    message = "Link a customer to this order before it can be taken.",
    details?: ErrorDetail[],
  ) => new AppError("CUSTOMER_REQUIRED", message, { details }),
  customerExists: (
    message = "This number already has an account.",
    details?: ErrorDetail[],
  ) => new AppError("CUSTOMER_EXISTS", message, { details }),
  customerPhoneInvalid: (
    message = "Enter an Egyptian mobile number.",
    details?: ErrorDetail[],
  ) => new AppError("CUSTOMER_PHONE_INVALID", message, { details }),
  customerNameInvalid: (
    message = "Enter the customer name.",
    details?: ErrorDetail[],
  ) => new AppError("CUSTOMER_NAME_INVALID", message, { details }),
  /**
   * A phone with no account yet: the name is asked for before anything is
   * created, so no customer is ever stored as "customer 1234".
   */
  customerNameRequired: (
    message = "What is your name?",
    details?: ErrorDetail[],
  ) => new AppError("CUSTOMER_NAME_REQUIRED", message, { details }),
  invalidCredentials: (message = "Email or password is incorrect.") =>
    new AppError("INVALID_CREDENTIALS", message),
  tenantForbidden: (
    message = "This resource belongs to another organization.",
  ) => new AppError("TENANT_FORBIDDEN", message),
  branchForbidden: (message = "You are not assigned to this branch.") =>
    new AppError("BRANCH_FORBIDDEN", message),
  rateLimited: (message = "Too many requests. Wait a moment and try again.") =>
    new AppError("RATE_LIMITED", message, { retryable: true }),
  otpDeliveryFailed: (message = "The verification code could not be sent.") =>
    new AppError("OTP_DELIVERY_FAILED", message, { retryable: true }),
  internal: (
    message = "Something went wrong. The request was not completed.",
    cause?: unknown,
  ) => new AppError("INTERNAL", message, { cause }),
};

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
