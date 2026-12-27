import { describe, expect, it } from "vitest";
import { orderStatusEnum } from "./enums.js";

describe("orderStatusEnum", () => {
  it("contains the exact required lifecycle states plus cancelled", () => {
    expect(orderStatusEnum.enumValues).toEqual([
      "placed",
      "accepted",
      "preparing",
      "out_for_delivery",
      "delivered",
      "cancelled",
    ]);
  });

  it("does not contain stale confirmed state", () => {
    expect(orderStatusEnum.enumValues).not.toContain("confirmed");
  });
});
