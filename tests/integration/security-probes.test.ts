import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SEED } from "@/db/seed-data";
import { orderIdFromStatusToken, orderStatusToken } from "@/lib/order-token";
import { createStaffOrder } from "@/server/services/create-order";
import { searchCustomers } from "@/server/services/customers";
import { setPersonRole } from "@/server/services/users-admin";
import { createWebsiteOrderSchema } from "@/server/validation/orders";
import { AppError } from "@/server/errors";
import { actorFor, closeDb, db, seed } from "../helpers/db";

/**
 * The attacks a shop actually sees.
 *
 * Every one of these is cheap to try and expensive to miss: an identifier swapped
 * in a URL, a price sent from the browser, a quoted string in a search box, a
 * field added to a body, a role raised from a console. The services are exercised
 * directly, because that is the layer every route goes through.
 */
let orderId = "";
let orderNumber = 0;

beforeAll(async () => {
  await seed();
  const waiter = await actorFor("waiter.maadi@demo.local");
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: "idem-security-0001",
    input: {
      branchId: SEED.branchMaadi,
      source: "WAITER",
      serviceType: "TAKEAWAY",
      status: "SUBMITTED",
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    },
  });
  orderId = created.order.id;
  orderNumber = created.order.orderNumber;
});
afterAll(async () => {
  await closeDb();
});

describe("the status token on the receipt", () => {
  it("opens the order it was made for", () => {
    expect(orderIdFromStatusToken(orderStatusToken(orderId))).toBe(orderId);
  });

  it("refuses a token with the order id swapped in", () => {
    const token = orderStatusToken(orderId);
    const [id, signature] = token.split(".");
    const forged = `${id.slice(0, -4)}beef.${signature}`;
    expect(orderIdFromStatusToken(forged)).toBeNull();
    expect(orderIdFromStatusToken(`${forged}`)).not.toBe(id);
  });

  it("refuses a token whose signature was edited", () => {
    const token = orderStatusToken(orderId);
    expect(orderIdFromStatusToken(`${token}x`)).toBeNull();
    expect(orderIdFromStatusToken("not-a-token")).toBeNull();
  });
});

describe("prices come from the menu, not from the client", () => {
  it("refuses a body that carries a total of its own", () => {
    const parsed = createWebsiteOrderSchema.safeParse({
      branchId: SEED.branchMaadi,
      serviceType: "TAKEAWAY",
      totalMinor: 1,
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a body that carries a status or a price per line", () => {
    const withStatus = createWebsiteOrderSchema.safeParse({
      branchId: SEED.branchMaadi,
      serviceType: "TAKEAWAY",
      status: "PAID",
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    });
    expect(withStatus.success).toBe(false);

    const withPrice = createWebsiteOrderSchema.safeParse({
      branchId: SEED.branchMaadi,
      serviceType: "TAKEAWAY",
      items: [
        {
          productId: SEED.products.water,
          quantity: 1,
          modifierIds: [],
          unitPriceMinor: 1,
        },
      ],
    });
    expect(withPrice.success).toBe(false);
  });
});

describe("search fields", () => {
  it("treats a quoted string as text, not as SQL", async () => {
    const cashier = await actorFor("cashier.maadi@demo.local");
    const rows = await searchCustomers(db(), {
      actor: cashier,
      query: "' OR 1=1 --",
    });
    expect(rows).toHaveLength(0);
  });

  it("does not run a stacked statement", async () => {
    const cashier = await actorFor("cashier.maadi@demo.local");
    await expect(
      searchCustomers(db(), {
        actor: cashier,
        query: "x'; drop table customers; --",
      }),
    ).resolves.toEqual([]);
  });
});

describe("raising your own role", () => {
  it("refuses a cashier promoting themselves to owner", async () => {
    const cashier = await actorFor("cashier.maadi@demo.local");
    await expect(
      setPersonRole(db(), {
        actor: cashier,
        userId: cashier.userId,
        roleCode: "OWNER",
        branchId: SEED.branchMaadi,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("refuses a manager minting a platform administrator", async () => {
    const manager = await actorFor("manager.maadi@demo.local");
    await expect(
      setPersonRole(db(), {
        actor: manager,
        userId: manager.userId,
        roleCode: "SUPER_ADMIN",
        branchId: null,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("another tenant", () => {
  it("cannot search its customers through this tenant", async () => {
    const cashier = await actorFor("cashier.maadi@demo.local");
    const foreign = {
      ...cashier,
      tenantId: "00000000-0000-4000-8000-999999999999",
    };
    const rows = await searchCustomers(db(), { actor: foreign, query: "0" });
    expect(rows).toHaveLength(0);
  });
});

describe("the order number is not a way in", () => {
  it("refuses a status token built from the order number", () => {
    expect(orderIdFromStatusToken(String(orderNumber))).toBeNull();
  });
});

describe("guessing a login code", () => {
  it("stops after a handful of wrong codes, and says so", async () => {
    const { requestOtp, verifyOtp } =
      await import("@/server/services/customer-auth");
    const tenantId = "00000000-0000-4000-8000-000000000001";
    const phone = "01001234567";
    await requestOtp(
      db(),
      { tenantId, phone, ip: "127.0.0.1" },
      {
        generateCode: () => "111111",
        deliver: async () => undefined,
      },
    );

    const outcomes: string[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        await verifyOtp(db(), {
          tenantId,
          phone,
          code: "000000",
          ip: "127.0.0.1",
          userAgent: "probe",
        });
        outcomes.push("accepted");
      } catch (error) {
        outcomes.push((error as AppError).code);
      }
    }
    // The first few are wrong-code answers; after that the door is shut, and a
    // right code cannot be tried at all.
    expect(
      outcomes.filter((outcome) => outcome === "RATE_LIMITED").length,
    ).toBeGreaterThan(0);
    expect(outcomes).not.toContain("accepted");
  });
});
