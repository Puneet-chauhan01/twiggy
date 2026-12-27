import { createDatabase } from "@twiggy/database";
import Fastify from "fastify";
import { createFastifyOptions, registerApplication } from "./app-factory.js";
import { loadEnv } from "./config/env.js";

async function start() {
  const env = loadEnv();
  const dbConnection = env.DATABASE_URL ? createDatabase(env.DATABASE_URL) : undefined;
  const app = Fastify(createFastifyOptions(env));
  await registerApplication(app, env, dbConnection?.db);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down Twiggy API server...");
    try {
      await app.close();
      if (dbConnection) {
        await dbConnection.close();
      }
      app.log.info("Server closed cleanly.");
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: env.PORT, host: env.HOST });
}

start().catch((err) => {
  console.error("Failed to start Twiggy API server:", err);
  process.exit(1);
});
