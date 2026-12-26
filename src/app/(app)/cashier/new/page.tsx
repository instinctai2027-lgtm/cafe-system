import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * The till is one screen now: the menu is on the cashier page itself, so there is
 * no separate "new order" step to land on.
 */
export default async function CashierNewOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const branch = (await searchParams).branch;
  redirect(branch ? `/cashier?branch=${branch}` : '/cashier');
}
