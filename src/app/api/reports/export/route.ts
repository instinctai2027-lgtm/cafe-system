import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { branchReport } from '@/server/services/reports';
import { route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CsvCell = string | number | null;

function csv(rows: CsvCell[][]): string {
  const escape = (cell: CsvCell) => {
    const text = cell === null ? '' : String(cell);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => row.map(escape).join(',')).join('\r\n') + '\r\n';
}

/**
 * Report export.
 *
 * CSV, because the manager's next stop is a spreadsheet. Amounts are exported in
 * minor units as integers: a decimal would be a rounding bug waiting to happen,
 * and the column name says so.
 */
export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branch') ?? '';
  const days = Number.parseInt(url.searchParams.get('days') ?? '14', 10);
  const table = url.searchParams.get('table') ?? 'daily';

  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const report = await branchReport(db, { actor, branchId, days: Number.isFinite(days) ? days : 14 });

  let rows: CsvCell[][];
  if (table === 'products') {
    rows = [['product', 'quantity', 'gross_minor'], ...report.productMix.map((row) => [row.name, row.quantity, row.grossMinor])];
  } else if (table === 'payments') {
    rows = [['method', 'amount_minor'], ...report.paymentMix.map((row) => [row.method, row.amountMinor])];
  } else if (table === 'stock') {
    rows = [
      ['item', 'unit', 'consumed_milli', 'wastage_milli'],
      ...report.stockUsage.map((row) => [row.name, row.unit, row.consumedMilli, row.wastageMilli]),
    ];
  } else if (table === 'shifts') {
    rows = [
      ['shift_id', 'opened_at', 'closed_at', 'expected_cash_minor', 'counted_cash_minor', 'variance_minor'],
      ...report.shifts.map((row) => [row.id, row.openedAt, row.closedAt, row.expectedCashMinor, row.countedCashMinor, row.varianceMinor]),
    ];
  } else {
    rows = [['day', 'orders', 'gross_minor'], ...report.daily.map((row) => [row.day, row.orders, row.grossMinor])];
  }

  return new Response(csv(rows), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="report-${table}-${report.days}d.csv"`,
      'cache-control': 'no-store',
    },
  });
});
