import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "drizzle-kit";

// Load repository root .env regardless of which directory pnpm executes from
const rootEnvPath = path.resolve(process.cwd(), "../../.env");
const fallbackEnvPath = path.resolve(process.cwd(), ".env");

if (!process.env.DATABASE_URL) {
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  } else if (existsSync(fallbackEnvPath)) {
    process.loadEnvFile(fallbackEnvPath);
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL is not set. Add it to the repository root .env file or export it in your environment."
  );
}

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
