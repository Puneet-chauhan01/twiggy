import { and, eq, inArray } from "drizzle-orm";
import { orderEvents, orders, type Database } from "@twiggy/database";
import { getNextLifecycleStatus } from "../domain/order-lifecycle.js";

/**
 * Lightweight, idempotent order-status simulator.
 * Advances eligible non-terminal orders by one step in the required lifecycle:
 * placed -> accepted -> preparing -> out_for_delivery -> delivered.
 * Safe to invoke repeatedly or concurrently thanks to conditional WHERE status = current.
 */
export class OrderSimulatorService {
  constructor(private readonly db: Database) {}

  async advanceEligibleOrders(options?: { orderIds?: string[]; limit?: number }) {
    const activeStatuses = ["placed", "accepted", "preparing", "out_for_delivery"] as const;
    const conditions = [inArray(orders.status, [...activeStatuses])];
    if (options?.orderIds && options.orderIds.length > 0) {
      conditions.push(inArray(orders.id, options.orderIds));
    }

    const candidates = await this.db
      .select({ id: orders.id, status: orders.status })
      .from(orders)
      .where(and(...conditions))
      .limit(options?.limit ?? 100);

    let advancedCount = 0;

    for (const order of candidates) {
      const nextStatus = getNextLifecycleStatus(order.status);
      if (!nextStatus) continue;

      const updated = await this.db.transaction(async (tx) => {
        const rows = await tx
          .update(orders)
          .set({ status: nextStatus, updatedAt: new Date() })
          .where(and(eq(orders.id, order.id), eq(orders.status, order.status)))
          .returning({ id: orders.id });

        if (rows.length === 0) {
          return false;
        }

        await tx.insert(orderEvents).values({
          orderId: order.id,
          fromStatus: order.status,
          toStatus: nextStatus,
          note: "Advanced by order simulator",
        });

        return true;
      });

      if (updated) {
        advancedCount += 1;
      }
    }

    return {
      scannedCount: candidates.length,
      advancedCount,
    };
  }
}
