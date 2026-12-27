import type { FastifyInstance } from "fastify";
import { healthResponseSchema, type HealthResponse } from "@twiggy/shared";
import type { Env } from "../config/env.js";

export async function healthRoutes(app: FastifyInstance, options: { env: Env }) {
  app.get("/health", async (_request, reply) => {
    const payload: HealthResponse = {
      status: "ok",
      service: "twiggy-api",
      environment: options.env.NODE_ENV,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Number(process.uptime().toFixed(2)),
    };

    const validated = healthResponseSchema.parse(payload);
    return reply.status(200).send(validated);
  });
}
