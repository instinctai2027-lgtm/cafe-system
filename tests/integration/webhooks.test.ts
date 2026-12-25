import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { webhookEndpoints } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';
import { getOrderForActor } from '@/server/services/orders-read';
import { actorFor, closeDb, db, seed } from '../helpers/db';

const SECRET = 'whsec_test_secret';
let server: Server;
let url: string;
let failFirst = true;
const received: { body: string; signature: string | null; event: string | null }[] = [];

beforeAll(async () => {
  await seed();

  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      if (failFirst) {
        response.statusCode = 500;
        response.end('nope');
        return;
      }
      received.push({
        body,
        signature: (request.headers['x-cms-signature'] as string | undefined) ?? null,
        event: (request.headers['x-cms-event'] as string | undefined) ?? null,
      });
      response.statusCode = 204;
      response.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  url = `http://127.0.0.1:${address.port}/hook`;

  await db().insert(webhookEndpoints).values({
    tenantId: SEED.org,
    url,
    secret: SECRET,
    events: ['order.created'],
    isActive: true,
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeDb();
});

describe('webhook delivery', () => {
  it('keeps the committed order when the endpoint fails, then delivers on retry', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor,
      idempotencyKey: 'idem-webhook-0001',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
      },
    });

    const first = await dispatchOutbox(db(), { fetchImpl: fetch, maxAttempts: 8 });
    expect(first.deliveriesAttempted).toBeGreaterThanOrEqual(1);
    expect(first.retrying).toBeGreaterThanOrEqual(1);
    expect(first.delivered).toBe(0);

    const deliveryRows = (await db().execute(sql`
      select status, attempts, last_error from webhook_deliveries
       where outbox_event_id in (select id from outbox_events where payload->>'orderId' = ${created.order.id})
    `)) as unknown as { rows: { status: string; attempts: number; last_error: string | null }[] };
    expect(deliveryRows.rows[0]?.status).toBe('PENDING');
    expect(deliveryRows.rows[0]?.attempts).toBe(1);
    expect(deliveryRows.rows[0]?.last_error).toContain('500');

    // The order is committed and readable: a webhook failure never rolls it back.
    const stillThere = await getOrderForActor(db(), { actor, orderId: created.order.id });
    expect(stillThere.id).toBe(created.order.id);

    failFirst = false;
    await db().execute(sql`update webhook_deliveries set next_attempt_at = now()`);
    await db().execute(sql`update outbox_events set next_attempt_at = now()`);

    const second = await dispatchOutbox(db(), { fetchImpl: fetch, maxAttempts: 8 });
    expect(second.delivered).toBeGreaterThanOrEqual(1);

    expect(received.length).toBeGreaterThanOrEqual(1);
    const payload = received[0]!;
    expect(payload.event).toBe('order.created');
    const parsed = JSON.parse(payload.body) as { type: string; data: { orderId: string } };
    expect(parsed.type).toBe('order.created');
    expect(parsed.data.orderId).toBe(created.order.id);

    const [timestampPart, signaturePart] = (payload.signature ?? '').split(',');
    const timestamp = (timestampPart ?? '').replace('t=', '');
    const expected = createHmac('sha256', SECRET).update(`${timestamp}.${payload.body}`).digest('hex');
    expect(signaturePart).toBe(`v1=${expected}`);

    const deliveredRows = (await db().execute(sql`
      select status from webhook_deliveries
       where outbox_event_id in (select id from outbox_events where payload->>'orderId' = ${created.order.id})
    `)) as unknown as { rows: { status: string }[] };
    expect(deliveredRows.rows[0]?.status).toBe('DELIVERED');
  });
});
