import { describe, expect, it } from "vitest";
import { apiErrorSchema, healthResponseSchema } from "./index.js";

describe("@twiggy/shared schemas", () => {
  it("validates a valid health response", () => {
    const result = healthResponseSchema.safeParse({
      status: "ok",
      service: "twiggy-api",
      environment: "test",
      timestamp: new Date().toISOString(),
      uptimeSeconds: 12.5,
    });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid health status", () => {
    const result = healthResponseSchema.safeParse({
      status: "down",
      service: "twiggy-api",
      environment: "test",
      timestamp: new Date().toISOString(),
      uptimeSeconds: 1,
    });
    expect(result.success).toBe(false);
  });

  it("validates a standard API error response", () => {
    const result = apiErrorSchema.safeParse({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request payload",
        requestId: "req-123",
      },
    });
    expect(result.success).toBe(true);
  });
});
