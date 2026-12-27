import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  apiTokens,
  userAllergens,
  userProfiles,
  users,
  type Database,
} from "@twiggy/database";
import { evalTokenRequestSchema } from "@twiggy/shared";
import { AppError } from "../plugins/error-handler.js";
import { generateApiToken, hashPassword } from "../utils/crypto.js";
import { parseWithSchema } from "../utils/validate.js";

const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Required evaluation contract endpoint:
 * POST /api/eval/token creates a fresh isolated user with the requested profile
 * and returns `{ token }` usable as a bearer token for API and MCP requests.
 */
export async function evalRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;

  app.post("/api/eval/token", async (request, reply) => {
    const body = parseWithSchema(evalTokenRequestSchema, request.body);

    const uniqueSuffix = randomUUID();
    const email = `eval-${uniqueSuffix}@twiggy.local`;
    const passwordHash = hashPassword(randomUUID());
    const { token, tokenHash } = generateApiToken();
    const expiresAt = new Date(Date.now() + EVAL_TOKEN_TTL_MS);

    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email,
          passwordHash,
          fullName: `Eval User (${body.diet})`,
        })
        .returning({ id: users.id });

      if (!user) {
        throw new AppError(500, "EVAL_USER_CREATE_FAILED", "Failed to create evaluation user");
      }

      const defaultBudgetPaise =
        body.budget !== undefined ? Math.round(body.budget * 100) : 50000;

      await tx.insert(userProfiles).values({
        userId: user.id,
        diet: body.diet,
        defaultCity: body.city ?? null,
        defaultBudgetPaise,
      });

      const uniqueAllergens = [...new Set((body.allergens ?? []).map((a) => a.toLowerCase()))];
      if (uniqueAllergens.length > 0) {
        await tx.insert(userAllergens).values(
          uniqueAllergens.map((allergen) => ({
            userId: user.id,
            allergen,
          }))
        );
      }

      await tx.insert(apiTokens).values({
        userId: user.id,
        name: "eval-token",
        tokenHash,
        expiresAt,
      });
    });

    return reply.status(201).send({
      token,
    });
  });
}
