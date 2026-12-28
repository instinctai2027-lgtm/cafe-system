'use client';

import { useEffect, useState } from 'react';

import { apiFetch } from '@/lib/ui/api';
import { OrderAlerts } from '@/components/order-alerts';

/**
 * The floor's alert: the orders that are ready to be carried out.
 *
 * The waiter screen is a composer, not a board, so it has no list of orders to
 * watch. It asks for the ready ones on its own and lets the shared alert speak
 * when a new one appears - the same chime, the same once-only rule, and the same
 * "tap to turn on" the first time.
 */
export function ReadyOrdersAlert({ branchId }: { branchId: string }) {
  const [orders, setOrders] = useState<{ id: string; orderNumber: number; status: string }[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await apiFetch<{ orders: { id: string; orderNumber: number; status: string }[] }>(
          `/api/orders?branchId=${branchId}&status=READY&limit=20`,
        );
        if (!cancelled) setOrders(data.orders);
      } catch {
        // A failed read leaves the last list in place; the next tick tries again.
      }
    }

    void load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) void load();
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [branchId]);

  return <OrderAlerts branchId={branchId} screen="floor" orders={orders} announce={['READY']} />;
}
