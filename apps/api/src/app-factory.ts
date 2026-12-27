import cors from "@fastify/cors";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { Database } from "@twiggy/database";
import type { Env } from "./config/env.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import { addressRoutes } from "./routes/addresses.js";
import { authRoutes } from "./routes/auth.js";
import { catalogueRoutes } from "./routes/catalogue.js";
import { commerceRoutes } from "./routes/commerce.js";
import { conversationRoutes } from "./routes/conversations.js";
import { evalRoutes } from "./routes/eval.js";
import { healthRoutes } from "./routes/health.js";
import { mcpRoutes } from "./routes/mcp.js";
import { profileRoutes } from "./routes/profile.js";

export function createFastifyOptions(env: Env) {
  return {
    logger: {
      level: env.LOG_LEVEL,
    },
  };
}

export async function registerApplication(
  app: FastifyInstance,
  env: Env,
  db?: Database
): Promise<void> {
  const allowedOrigins = env.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    credentials: true,
  });

  registerErrorHandler(app);

  await app.register(healthRoutes, { env });

  if (db) {
    await app.register(authRoutes, { db });
    await app.register(profileRoutes, { db });
    await app.register(addressRoutes, { db });
    await app.register(evalRoutes, { db });
    await app.register(catalogueRoutes, { db });
    await app.register(commerceRoutes, { db });
    await app.register(conversationRoutes, { db });
    await app.register(mcpRoutes, { db });
  }
}

export async function buildApp(env: Env, db?: Database) {
  const app = Fastify(createFastifyOptions(env));
  await registerApplication(app, env, db);
  return app;
}
