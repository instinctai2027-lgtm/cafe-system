import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@/server/errors";
import {
  ERROR_KEY_BY_CODE,
  errorMessage,
  messageForCode,
} from "@/lib/ui/error-message";
import { ar, en, translate } from "@/lib/i18n/dictionary";

/**
 * The API answers in codes; every screen answers in the reader's language.
 *
 * This test is the guard that keeps the two in step: a new code cannot reach a
 * screen and print nothing, and it cannot reach an Arabic screen and print
 * English, because every code has to have a sentence in both dictionaries.
 */

describe("error messages", () => {
  it("has a sentence for every server code, in both languages", () => {
    for (const code of ERROR_CODES) {
      const key = ERROR_KEY_BY_CODE[code];
      expect(key, `no dictionary key for ${code}`).toBeTruthy();
      expect(en[key!], `missing English for ${code}`).toBeTruthy();
      expect(ar[key!], `missing Arabic for ${code}`).toBeTruthy();
    }
  });

  it("falls back to the screen default for a code it does not know", () => {
    const t = (key: Parameters<typeof translate>[1]) => translate("ar", key);
    expect(messageForCode("SOMETHING_NEW", t, "error.unknown")).toBe(
      translate("ar", "error.unknown"),
    );
    expect(messageForCode(undefined, t, "error.unknown")).toBe(
      translate("ar", "error.unknown"),
    );
  });

  it("reads the code off a thrown object, including one the outbox shaped", () => {
    const t = (key: Parameters<typeof translate>[1]) => translate("ar", key);
    expect(errorMessage({ code: "BRANCH_FORBIDDEN" }, t, "error.unknown")).toBe(
      translate("ar", "error.branchForbidden"),
    );
    expect(errorMessage(new Error("boom"), t, "error.unknown")).toBe(
      translate("ar", "error.unknown"),
    );
    expect(errorMessage(null, t, "error.unknown")).toBe(
      translate("ar", "error.unknown"),
    );
  });

  it("prints the server's own sentence when it has a better one than the code", () => {
    const t = (key: Parameters<typeof translate>[1]) => translate("ar", key);
    // A conflict is a dozen different things; "someone else changed this record"
    // was wrong for a cashier calling the manager twice on one till.
    const call = {
      code: "CONFLICT",
      message:
        "You already have an open call the manager has not picked up yet.",
      messageAr: "لديك نداء مفتوح بالفعل، ولم يستلمه المدير بعد.",
    };
    expect(errorMessage(call, t, "error.unknown")).toBe(call.messageAr);
    // Still the code's sentence when the server did not send one.
    expect(errorMessage({ code: "CONFLICT" }, t, "error.unknown")).toBe(
      translate("ar", "error.conflict"),
    );
    // An empty string is not a sentence.
    expect(
      errorMessage({ code: "CONFLICT", messageAr: "  " }, t, "error.unknown"),
    ).toBe(translate("ar", "error.conflict"));
  });

  it("lets a screen rename a code that means something narrower there", () => {
    const t = (key: Parameters<typeof translate>[1]) => translate("ar", key);
    expect(
      errorMessage({ code: "INVALID_CREDENTIALS" }, t, "error.unknown", {
        INVALID_CREDENTIALS: "account.wrongCurrent",
      }),
    ).toBe(translate("ar", "account.wrongCurrent"));
  });
});

describe("customer cart messages", () => {
  it("turns an out-of-stock refusal into the customer sentence, in both languages", () => {
    const arT = (key: Parameters<typeof translate>[1]) => translate("ar", key);
    const enT = (key: Parameters<typeof translate>[1]) => translate("en", key);

    expect(
      errorMessage({ code: "INSUFFICIENT_STOCK" }, arT, "error.unknown", {
        INSUFFICIENT_STOCK: "c.outOfStock",
      }),
    ).toBe(translate("ar", "c.outOfStock"));
    expect(
      errorMessage({ code: "INSUFFICIENT_STOCK" }, enT, "error.unknown", {
        INSUFFICIENT_STOCK: "c.outOfStock",
      }),
    ).toBe(translate("en", "c.outOfStock"));
    // and it never falls through to the English sentence the API carries
    expect(
      errorMessage({ code: "INSUFFICIENT_STOCK" }, arT, "error.unknown", {
        INSUFFICIENT_STOCK: "c.outOfStock",
      }),
    ).not.toContain("stock");
  });
});
