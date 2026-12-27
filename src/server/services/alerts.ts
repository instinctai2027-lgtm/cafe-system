import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Db } from '@/db';
import { inventoryItems, orders, shifts, webhookDeliveries } from '@/db/schema';
import { assertBranchAccess, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';

/**
 * One place that answers "what needs a person today".
 *
 * Every alert is derived from a record the system already keeps, never typed in by
 * hand: a drawer that did not match, stock that will run out, a refund somebody should
 * look at, a webhook that keeps failing, a backup that did not run. Each one carries
 * what happened, when, how much it matters, and where to look - an alert without a way
 * to see the thing it is about is just noise.
 */
export type AlertSeverity = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Alert {
  readonly id: string;
  readonly severity: AlertSeverity;
  readonly kind: 'CASH' | 'STOCK' | 'REFUND' | 'DELIVERY' | 'BACKUP';
  readonly titleKey: string;
  readonly detail: string;
  readonly href: string;
  readonly at: string | null;
  readonly amountMinor?: number;
}

export async function collectAlerts(
  db: Db,
  params: { actor: SessionActor; branchId: string },
): Promise<Alert[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);

  const since14 = new Date(Date.now() - 14 * 86_400_000);
  const since7 = new Date(Date.now() - 7 * 86_400_000);

  const [varianceRows, lowStockRows, refundRows, deliveryRows] = await Promise.all([
    db
      .select({
        id: shifts.id,
        varianceMinor: shifts.varianceMinor,
        closedAt: shifts.closedAt,
        reason: shifts.varianceReason,
      })
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, tenantId),
          eq(shifts.branchId, params.branchId),
          eq(shifts.status, 'CLOSED'),
          gte(shifts.openedAt, since14),
          sql`${shifts.varianceMinor} is not null and ${shifts.varianceMinor} <> 0`,
        ),
      )
      .orderBy(desc(shifts.closedAt))
      .limit(10),
    db
      .select({
        id: inventoryItems.id,
        name: inventoryItems.name,
        quantityMilli: inventoryItems.quantityMilli,
        threshold: inventoryItems.lowStockThresholdMilli,
        unit: inventoryItems.unit,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.tenantId, tenantId),
          eq(inventoryItems.branchId, params.branchId),
          eq(inventoryItems.isActive, true),
          sql`${inventoryItems.quantityMilli} <= ${inventoryItems.lowStockThresholdMilli}`,
        ),
      )
      .limit(20),
    db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        totalMinor: orders.totalMinor,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, tenantId),
          eq(orders.branchId, params.branchId),
          gte(orders.createdAt, since7),
          sql`${orders.status}::text in ('REFUNDED', 'PARTIALLY_REFUNDED')`,
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(10),
    db
      .select({
        id: webhookDeliveries.id,
        attempts: webhookDeliveries.attempts,
        lastError: webhookDeliveries.lastError,
        createdAt: webhookDeliveries.createdAt,
      })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.tenantId, tenantId),
          sql`${webhookDeliveries.status}::text = 'FAILED'`,
        ),
      )
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(5),
  ]);

  const alerts: Alert[] = [];

  for (const row of varianceRows) {
    const variance = row.varianceMinor ?? 0;
    alerts.push({
      id: `cash-${row.id}`,
      severity: Math.abs(variance) >= 5000 ? 'HIGH' : 'MEDIUM',
      kind: 'CASH',
      titleKey: 'alerts.cashVariance',
      detail: row.reason?.trim() ? row.reason : '',
      href: '/admin/shifts',
      at: row.closedAt ? row.closedAt.toISOString() : null,
      amountMinor: variance,
    });
  }

  for (const row of lowStockRows) {
    alerts.push({
      id: `stock-${row.id}`,
      severity: row.quantityMilli === 0 ? 'HIGH' : 'MEDIUM',
      kind: 'STOCK',
      titleKey: 'alerts.lowStock',
      detail: `${row.name} · ${(row.quantityMilli / 1000).toFixed(2)} / ${(row.threshold / 1000).toFixed(2)} ${row.unit}`,
      href: '/admin/inventory',
      at: null,
    });
  }

  for (const row of refundRows) {
    alerts.push({
      id: `refund-${row.id}`,
      severity: 'LOW',
      kind: 'REFUND',
      titleKey: 'alerts.refund',
      detail: `#${row.orderNumber}`,
      href: `/admin/orders?order=${row.id}`,
      at: row.createdAt.toISOString(),
      amountMinor: row.totalMinor,
    });
  }

  for (const row of deliveryRows) {
    alerts.push({
      id: `delivery-${row.id}`,
      severity: 'MEDIUM',
      kind: 'DELIVERY',
      titleKey: 'alerts.delivery',
      detail: `${row.attempts}× ${row.lastError ?? ''}`.trim(),
      href: '/admin/messaging',
      at: row.createdAt.toISOString(),
    });
  }

  // The backup runs outside the app, so its last run is recorded on disk next to the
  // copies themselves. Nothing here invents a success it cannot see.
  const backupDir = resolve(process.cwd(), process.env.BACKUP_DIR ?? 'backups');
  const stampFile = resolve(backupDir, 'last-run.json');
  if (!existsSync(stampFile)) {
    alerts.push({
      id: 'backup-none',
      severity: 'HIGH',
      kind: 'BACKUP',
      titleKey: 'alerts.backupNever',
      detail: backupDir,
      href: '/admin/alerts',
      at: null,
    });
  } else {
    try {
      const record = JSON.parse(readFileSync(stampFile, 'utf8')) as { at?: string; ok?: boolean };
      const at = record.at ? new Date(record.at) : null;
      const ageHours = at ? (Date.now() - at.getTime()) / 3_600_000 : Infinity;
      if (!record.ok) {
        alerts.push({
          id: 'backup-failed',
          severity: 'HIGH',
          kind: 'BACKUP',
          titleKey: 'alerts.backupFailed',
          detail: record.at ?? '',
          href: '/admin/alerts',
          at: record.at ?? null,
        });
      } else if (ageHours > 36) {
        alerts.push({
          id: 'backup-stale',
          severity: 'HIGH',
          kind: 'BACKUP',
          titleKey: 'alerts.backupStale',
          detail: `${Math.floor(ageHours)}h`,
          href: '/admin/alerts',
          at: record.at ?? null,
        });
      }
    } catch {
      alerts.push({
        id: 'backup-unreadable',
        severity: 'MEDIUM',
        kind: 'BACKUP',
        titleKey: 'alerts.backupUnreadable',
        detail: stampFile,
        href: '/admin/alerts',
        at: null,
      });
    }
  }

  const order: Record<AlertSeverity, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
}
