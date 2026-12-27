import { describe, expect, it } from "vitest";
import {
  canCancelOrder,
  canTransitionOrderStatus,
  getNextLifecycleStatus,
  isTerminalOrderStatus,
} from "./order-lifecycle.js";

describe("order lifecycle rules", () => {
  it("allows the exact required forward progression", () => {
    expect(canTransitionOrderStatus("placed", "accepted")).toBe(true);
    expect(canTransitionOrderStatus("accepted", "preparing")).toBe(true);
    expect(canTransitionOrderStatus("preparing", "out_for_delivery")).toBe(true);
    expect(canTransitionOrderStatus("out_for_delivery", "delivered")).toBe(true);

    expect(getNextLifecycleStatus("placed")).toBe("accepted");
    expect(getNextLifecycleStatus("accepted")).toBe("preparing");
    expect(getNextLifecycleStatus("preparing")).toBe("out_for_delivery");
    expect(getNextLifecycleStatus("out_for_delivery")).toBe("delivered");
    expect(getNextLifecycleStatus("delivered")).toBeNull();
    expect(getNextLifecycleStatus("cancelled")).toBeNull();
  });

  it("rejects skipped or backward transitions and terminal advances", () => {
    expect(canTransitionOrderStatus("placed", "preparing")).toBe(false);
    expect(canTransitionOrderStatus("preparing", "accepted")).toBe(false);
    expect(canTransitionOrderStatus("delivered", "accepted")).toBe(false);
    expect(canTransitionOrderStatus("cancelled", "accepted")).toBe(false);
  });

  it("enforces cancellation rules", () => {
    expect(canCancelOrder("placed")).toBe(true);
    expect(canCancelOrder("accepted")).toBe(true);
    expect(canCancelOrder("preparing")).toBe(false);
    expect(canCancelOrder("out_for_delivery")).toBe(false);
    expect(canCancelOrder("delivered")).toBe(false);
    expect(canCancelOrder("cancelled")).toBe(false);
  });

  it("identifies terminal states", () => {
    expect(isTerminalOrderStatus("delivered")).toBe(true);
    expect(isTerminalOrderStatus("cancelled")).toBe(true);
    expect(isTerminalOrderStatus("placed")).toBe(false);
    expect(isTerminalOrderStatus("accepted")).toBe(false);
  });
});
