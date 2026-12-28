import type { MessageKey } from "../i18n/dictionary";

/**
 * Turns a server error code into a sentence in the reader's language.
 *
 * The API answers in English on purpose: the same codes go to logs, scripts and
 * the offline outbox. A screen, though, is read by a cashier or a waiter in
 * Arabic, and an English sentence in the middle of an Arabic screen is a bug.
 * Every screen that shows a server message goes through here, so a failure
 * always reads the same way wherever it appears.
 *
 * A screen may pass `overrides` for a code that means something narrower in its
 * own context - the change-password screen turns INVALID_CREDENTIALS into "the
 * current password is not correct" instead of "email or password is wrong".
 */

type Translate = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

export const ERROR_KEY_BY_CODE: Readonly<Record<string, MessageKey>> = {
  UNAUTHENTICATED: "error.unauthenticated",
  FORBIDDEN: "error.forbidden",
  BRANCH_FORBIDDEN: "error.branchForbidden",
  TENANT_FORBIDDEN: "error.tenantForbidden",
  MANAGER_APPROVAL_REQUIRED: "error.managerApproval",
  CUSTOMER_REQUIRED: "error.customerRequired",
  CUSTOMER_EXISTS: "error.customerExists",
  CUSTOMER_PHONE_INVALID: "error.customerPhoneInvalid",
  CUSTOMER_NAME_INVALID: "error.customerNameInvalid",
  CUSTOMER_NAME_REQUIRED: "error.customerNameRequired",
  CONFLICT: "error.conflict",
  SECTION_NOT_EMPTY: "error.sectionNotEmpty",
  SECTION_EXISTS: "error.sectionExists",
  TABLE_BUSY: "error.tableBusy",
  TABLE_HAS_OPEN_ORDER: "error.tableHasOpenOrder",
  VERSION_CONFLICT: "error.versionConflict",
  VALIDATION_ERROR: "error.validation",
  NOT_FOUND: "error.notFound",
  DATABASE_UNAVAILABLE: "error.database",
  RATE_LIMITED: "error.rateLimited",
  OTP_DELIVERY_FAILED: "error.otpDeliveryFailed",
  INVALID_CREDENTIALS: "error.credentials",
  PRODUCT_UNAVAILABLE: "error.productUnavailable",
  INSUFFICIENT_STOCK: "error.insufficientStock",
  PRICE_CHANGED: "error.priceChanged",
  ORDER_NOT_PAYABLE: "error.orderNotPayable",
  PAYMENT_EXCEEDS_BALANCE: "error.paymentExceedsBalance",
  SHIFT_ALREADY_OPEN: "error.shiftAlreadyOpen",
  SHIFT_NOT_OPEN: "error.shiftNotOpen",
  SHIFT_CLOSED: "error.shiftClosed",
  INVALID_TRANSITION: "error.invalidTransition",
  MODIFIER_INVALID: "error.modifierInvalid",
  IDEMPOTENCY_KEY_REUSED: "error.idempotencyReused",
  TABLE_TOKEN_INVALID: "error.tableTokenInvalid",
  INTERNAL: "error.internal",
  NETWORK: "error.network",
};

/** The stable code on anything thrown by the API layer or shaped like it. */
export function codeOf(error: unknown): string | null {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return null;
}

export function messageForCode(
  code: string | null | undefined,
  t: Translate,
  fallbackKey: MessageKey,
  overrides: Readonly<Record<string, MessageKey>> = {},
): string {
  if (!code) return t(fallbackKey);
  const key = overrides[code] ?? ERROR_KEY_BY_CODE[code];
  return key ? t(key) : t(fallbackKey);
}

export function errorMessage(
  error: unknown,
  t: Translate,
  fallbackKey: MessageKey,
  overrides: Readonly<Record<string, MessageKey>> = {},
): string {
  // The server's own Arabic sentence wins: it names the actual rule ("you already
  // have a shift open") where the code's sentence is generic.
  const arabic = (error as { messageAr?: unknown } | null)?.messageAr;
  const sentence =
    typeof arabic === "string" && arabic.trim().length > 0
      ? arabic
      : messageForCode(codeOf(error), t, fallbackKey, overrides);
  // A generic "something you entered is wrong" is useless at a counter. When the
  // server says which field failed, say it too, in the reader's language.
  const fields = fieldNamesOf(error);
  if (fields.length === 0) return sentence;
  return `${sentence} (${fields.join("، ")})`;
}

/** The field names a validation failure names, when the API supplied them. */
export function fieldNamesOf(error: unknown): string[] {
  if (!error || typeof error !== "object") return [];
  const details = (error as { details?: unknown }).details;
  if (!Array.isArray(details)) return [];
  return details
    .map((detail) =>
      detail && typeof detail === "object"
        ? (detail as { field?: unknown }).field
        : null,
    )
    .filter(
      (field): field is string => typeof field === "string" && field.length > 0,
    )
    .slice(0, 3);
}
