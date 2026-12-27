import { describe, expect, it } from "vitest";
import { healthResponseSchema, apiErrorSchema } from "@twiggy/shared";
import { buildApp } from "./app-factory.js";
import { loadEnv } from "./config/env.js";

describe("Twiggy API", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    PORT: "4000",
    HOST: "127.0.0.1",
    LOG_LEVEL: "silent",
    CORS_ORIGIN: "http://localhost:3000",
  });

  it("GET /health returns 200 with valid health payload", async () => {
    const app = await buildApp(env);
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    const parsed = healthResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(body.service).toBe("twiggy-api");

    await app.close();
  });

  it("returns structured 404 JSON for unknown routes", async () => {
    const app = await buildApp(env);
    const response = await app.inject({
      method: "GET",
      url: "/does-not-exist",
    });

    expect(response.statusCode).toBe(404);
    const parsed = apiErrorSchema.safeParse(response.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("NOT_FOUND");
    }

    await app.close();
  });
});
