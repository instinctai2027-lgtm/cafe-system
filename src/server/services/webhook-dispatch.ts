import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from '@/db';
import { optionalInt } from '@/lib/load-env';

/**
 * Webhook delivery.
 *
 * Two-phase, both durable:
 *
 * 1. Fan out: every due outbox event gets one delivery row per subscribed
 *    endpoint (unique on event+endpoint, so a repeated run cannot duplicate).
 * 2. Deliver: due deliveries are claimed with `FOR UPDATE SKIP LOCKED`, marked
 *    PROCESSING with a lease, and only then is the HTTP call made - outside the
 *    transaction, so a slow endpoint never holds a database lock.
 *
 * A failure writes the error and a backoff onto the delivery row. The order and
 * the outbox event are already committed, so a webhook that never succeeds
 * costs nobody their sale; it costs the endpoint its notification, which is
 * visible in `webhook_deliveries` and retried until the attempt budget is gone.
 */

export interface DispatchOptions {
  readonly limit?: number;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
}

export interface DispatchReport {
  readonly eventsFannedOut: number;
  readonly deliveriesAttempted: number;
  readonly delivered: number;
  readonly retrying: number;
  readonly dead: number;
}

interface ClaimedDelivery {
  [key: string]: unknown;
  id: string;
  tenant_id: string;
  outbox_event_id: string;
  endpoint_id: string;
  attempts: number;
  type: string;
  payload: unknown;
  url: string;
  secret: string;
}

export async function dispatchOutbox(
  db: Database,
  options: DispatchOptions = {},
): Promise<DispatchReport> {
  const limit = options.limit ?? 25;
  const timeoutMs = options.timeoutMs ?? optionalInt('WEBHOOK_TIMEOUT_MS', 5_000);
  const maxAttempts = options.maxAttempts ?? optionalInt('WEBHOOK_MAX_ATTEMPTS', 8);
  const doFetch = options.fetchImpl ?? fetch;

  // 1. Fan out events that are due and have not been fanned out yet.
  const events = (await db.execute(sql`
    select e.id
      from outbox_events e
     where e.status in ('PENDING', 'FAILED')
       and e.next_attempt_at <= now()
     order by e.next_attempt_at
     limit ${limit}
  `)) as unknown as { rows: { id: string }[] };

  for (const event of events.rows) {
    await db.execute(sql`
      insert into webhook_deliveries (tenant_id, outbox_event_id, endpoint_id)
      select e.tenant_id, e.id, w.id
        from outbox_events e
        join webhook_endpoints w
          on w.tenant_id = e.tenant_id
         and w.is_active = true
         and (jsonb_array_length(w.events) = 0 or w.events ? e.type)
       where e.id = ${event.id}
      on conflict (outbox_event_id, endpoint_id) do nothing
    `);

    // An event with no interested endpoint is complete: nothing to deliver.
    await db.execute(sql`
      update outbox_events e
         set status = 'DELIVERED', updated_at = now()
       where e.id = ${event.id}
         and not exists (select 1 from webhook_deliveries d where d.outbox_event_id = e.id)
    `);
  }

  // 2. Claim due deliveries with a lease.
  const claimed = (await db.execute(sql`
    with due as (
      select d.id
        from webhook_deliveries d
       where d.status = 'PENDING'
         and d.next_attempt_at <= now()
         and (d.locked_until is null or d.locked_until < now())
       order by d.next_attempt_at
       limit ${limit}
       for update skip locked
    )
    update webhook_deliveries d
       set status = 'PROCESSING',
           attempts = d.attempts + 1,
           locked_until = now() + interval '60 seconds',
           updated_at = now()
      from due
     where d.id = due.id
    returning d.id, d.tenant_id, d.outbox_event_id, d.endpoint_id, d.attempts,
              (select e.type from outbox_events e where e.id = d.outbox_event_id) as type,
              (select e.payload from outbox_events e where e.id = d.outbox_event_id) as payload,
              (select w.url from webhook_endpoints w where w.id = d.endpoint_id) as url,
              (select w.secret from webhook_endpoints w where w.id = d.endpoint_id) as secret
  `)) as unknown as { rows: ClaimedDelivery[] };

  let delivered = 0;
  let retrying = 0;
  let dead = 0;

  for (const delivery of claimed.rows) {
    const body = JSON.stringify({
      id: delivery.outbox_event_id,
      type: delivery.type,
      createdAt: new Date().toISOString(),
      data: delivery.payload,
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = createHmac('sha256', delivery.secret).update(`${timestamp}.${body}`).digest('hex');

    let ok = false;
    let status: number | null = null;
    let errorMessage: string | null = null;

    try {
      const response = await doFetch(delivery.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'cafe-management-system/0.1 (+webhook)',
          'x-cms-event': delivery.type,
          'x-cms-delivery': delivery.id,
          'x-cms-signature': `t=${timestamp},v1=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      ok = response.ok;
      if (!ok) errorMessage = `Endpoint responded ${response.status}`;
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }

    if (ok) {
      delivered += 1;
      await db.execute(sql`
        update webhook_deliveries
           set status = 'DELIVERED', response_status = ${status}, delivered_at = now(),
               locked_until = null, last_error = null, updated_at = now()
         where id = ${delivery.id}
      `);
      await db.execute(sql`
        update outbox_events e
           set status = 'DELIVERED', updated_at = now()
         where e.id = ${delivery.outbox_event_id}
           and not exists (
             select 1 from webhook_deliveries d
              where d.outbox_event_id = e.id and d.status <> 'DELIVERED'
           )
      `);
    } else if (delivery.attempts >= maxAttempts) {
      dead += 1;
      await db.execute(sql`
        update webhook_deliveries
           set status = 'DEAD', response_status = ${status}, last_error = ${errorMessage},
               locked_until = null, updated_at = now()
         where id = ${delivery.id}
      `);
      await db.execute(sql`
        update outbox_events
           set status = 'DEAD', last_error = ${errorMessage}, updated_at = now()
         where id = ${delivery.outbox_event_id}
           and not exists (
             select 1 from webhook_deliveries d
              where d.outbox_event_id = ${delivery.outbox_event_id} and d.status = 'PENDING'
           )
      `);
    } else {
      retrying += 1;
      const backoffSeconds = Math.min(60 * 2 ** (delivery.attempts - 1), 3_600);
      await db.execute(sql`
        update webhook_deliveries
           set status = 'PENDING', response_status = ${status}, last_error = ${errorMessage},
               next_attempt_at = now() + (${backoffSeconds} * interval '1 second'),
               locked_until = null, updated_at = now()
         where id = ${delivery.id}
      `);
      await db.execute(sql`
        update outbox_events
           set status = 'FAILED', last_error = ${errorMessage},
               next_attempt_at = now() + (${backoffSeconds} * interval '1 second'),
               attempts = attempts + 1, updated_at = now()
         where id = ${delivery.outbox_event_id}
      `);
    }
  }

  return {
    eventsFannedOut: events.rows.length,
    deliveriesAttempted: claimed.rows.length,
    delivered,
    retrying,
    dead,
  };
}
