import { cookies } from 'next/headers';
import { and, eq, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches, displayState, managerCalls, orderItems, orders } from '@/db/schema';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { resolveBranchByKioskToken, resolveDisplayByToken } from '@/server/services/table-context';
import { requireActorFromRequest } from '@/server/auth/actor';
import { hasPermission } from '@/server/auth/permissions';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A live signal that a branch's orders changed.
 *
 * Server-sent events, one branch per stream, and the payload is deliberately
 * tiny: a change counter, never an order. Whoever receives it re-reads the page
 * through the normal, permission-checked route, so the stream cannot become a
 * side door to order data.
 *
 * Two kinds of caller: a signed-in member of staff with `order:read` on the
 * branch, or a device holding that branch's kiosk token (the pickup screen and
 * the customer display). The stream closes after 25 seconds and the browser
 * reconnects, which keeps a serverless function inside its limit and gives the
 * client a fresh read each time.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branch') ?? '';
  const kioskToken = url.searchParams.get('kiosk') ?? '';
  const displayToken = url.searchParams.get('display') ?? '';
  const db = getDb();

  // A customer display watches its own cashier only: the stream carries that one
  // pointer, so one counter's activity never wakes the other counter's screen.
  let displayUserId: string | null = null;
  // A customer on their own page watches their own orders and nothing else.
  let customerId: string | null = null;
  if (displayToken) {
    const screen = await resolveDisplayByToken(db, displayToken).catch(() => null);
    if (!screen || screen.branchId !== branchId) throw errors.forbidden('This screen is not linked to that branch.');
    displayUserId = screen.userId;
  } else if (kioskToken) {
    const branch = await resolveBranchByKioskToken(db, kioskToken).catch(() => null);
    if (!branch || branch.id !== branchId) throw errors.forbidden('This device is not linked to that branch.');
  } else {
    // The customer's own page holds a customer session, not a staff one: it gets
    // a stream of that customer's orders at the branch, never the counter's.
    const customerToken = (await cookies()).get(CUSTOMER_COOKIE)?.value;
    const session = customerToken ? await resolveCustomerSession(db, customerToken).catch(() => null) : null;
    if (session) {
      const branch = (
        await db
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.id, branchId), eq(branches.tenantId, session.tenantId)))
          .limit(1)
      )[0];
      if (!branch) throw errors.forbidden('You cannot watch this branch.');
      customerId = session.customerId;
    } else {
      const actor = await requireActorFromRequest(db, request);
      if (!hasPermission(actor, 'order:read', branchId)) throw errors.forbidden('You cannot watch this branch.');
    }
  }

  const staffStream = !displayToken && !kioskToken && !customerId;
  const encoder = new TextEncoder();
  const started = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let last = '';
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const fingerprint = async (): Promise<string> => {
        // The station's item clock is part of the signal: a kitchen that starts a
        // ticket changes no order row, so an order-only fingerprint stayed silent
        // and the boards had to poll to notice their own work.
        const rows = await db
          .select({
            count: sql<number>`count(*)::int`,
            newest: sql<string>`coalesce(max(${orders.updatedAt})::text, '')`,
            items: sql<string>`coalesce((select max(${orderItems.updatedAt})::text from ${orderItems} where ${orderItems.orderId} = ${orders.id}), '')`,
          })
          .from(orders)
          .where(
            customerId
              ? and(eq(orders.branchId, branchId), eq(orders.customerId, customerId))
              : and(eq(orders.branchId, branchId)),
          );
        // The display pointer is part of the signal: publishing the order the till
        // is on, and clearing it when that order is done, are both changes the
        // customer screen has to see immediately.
        const displayRows = await db
          .select({ orderId: displayState.orderId, updatedAt: displayState.updatedAt, draft: displayState.draft })
          .from(displayState)
          .where(
            displayUserId
              ? and(eq(displayState.branchId, branchId), eq(displayState.userId, displayUserId))
              : eq(displayState.branchId, branchId),
          )
          .limit(1);
        const display = displayRows[0];
        const draftSize = Array.isArray((display?.draft as { items?: unknown[] } | null)?.items)
          ? ((display?.draft as { items: unknown[] }).items.length)
          : 0;
        // An open manager call is a person standing at the counter waiting, so it
        // belongs in the same signal: the manager's header reacts to the stream
        // instead of waiting for its safety-net poll.
        // Only a staff stream carries this; a customer display has no business
        // being woken because a cashier called the manager.
        const openCalls = staffStream
          ? ((
              await db
                .select({ count: sql<number>`count(*)::int` })
                .from(managerCalls)
                .where(and(eq(managerCalls.branchId, branchId), eq(managerCalls.status, 'OPEN')))
            )[0]?.count ?? 0)
          : 0;
        return `${rows[0]?.count ?? 0}:${rows[0]?.newest ?? ''}:${rows[0]?.items ?? ''}:${display?.orderId ?? ''}:${display?.updatedAt?.toISOString() ?? ''}:${draftSize}:${openCalls}`;
      };

      try {
        last = await fingerprint();
        send('ready', { branchId });

        while (Date.now() - started < 25_000) {
          // A till that adds an item should show it on the customer screen within
          // a blink, so the change signal is read often; the query is one indexed
          // count plus one row.
          await new Promise((resolve) => setTimeout(resolve, 400));
          const next = await fingerprint();
          if (next !== last) {
            last = next;
            send('orders', { changedAt: new Date().toISOString() });
          } else {
            controller.enqueue(encoder.encode(': keep-alive\n\n'));
          }
        }
        send('close', { reason: 'reconnect' });
      } catch {
        // A failed read ends the stream; the client reconnects and tries again.
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
    },
  });
}
