import type { OrderStatus } from "@twiggy/shared";

/**
 * Required order lifecycle:
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 * Cancellation is permitted from PLACED or ACCEPTED only.
 * DELIVERED and CANCELLED are terminal states.
 */
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

const NEXT_LIFECYCLE_STATE: Partial<Record<OrderStatus, OrderStatus>> = {
  placed: "accepted",
  accepted: "preparing",
  preparing: "out_for_delivery",
  out_for_delivery: "delivered",
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function canCancelOrder(status: OrderStatus): boolean {
  return canTransitionOrderStatus(status, "cancelled");
}

export function getNextLifecycleStatus(status: OrderStatus): OrderStatus | null {
  return NEXT_LIFECYCLE_STATE[status] ?? null;
}

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === "delivered" || status === "cancelled";
}
