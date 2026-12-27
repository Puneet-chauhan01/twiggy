import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
  apiTokens,
  userAllergens,
  userProfiles,
  users,
  type Database,
} from "@twiggy/database";
import { loginRequestSchema, signupRequestSchema } from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { AppError } from "../plugins/error-handler.js";
import { generateApiToken, hashPassword, verifyPassword } from "../utils/crypto.js";
import { parseWithSchema } from "../utils/validate.js";

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export async function authRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;
  const requireAuth = createRequireAuth(db);

  app.post("/api/auth/signup", async (request, reply) => {
    const body = parseWithSchema(signupRequestSchema, request.body);

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, body.email))
      .limit(1);

    if (existing.length > 0) {
      throw new AppError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists");
    }

    const passwordHash = hashPassword(body.password);
    const { token, tokenHash } = generateApiToken();
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    const createdUser = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: body.email,
          passwordHash,
          fullName: body.fullName,
        })
        .returning({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
        });

      if (!user) {
        throw new AppError(500, "USER_CREATE_FAILED", "Failed to create user account");
      }

      await tx.insert(userProfiles).values({
        userId: user.id,
        diet: body.diet ?? "veg",
        defaultCity: body.city ?? null,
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
        name: "default-session",
        tokenHash,
        expiresAt,
      });

      return user;
    });

    return reply.status(201).send({
      user: createdUser,
      token,
      expiresAt: expiresAt.toISOString(),
    });
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = parseWithSchema(loginRequestSchema, request.body);

    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(users.email, body.email))
      .limit(1);

    const user = rows[0];
    if (!user || !user.isActive || !verifyPassword(body.password, user.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const { token, tokenHash } = generateApiToken();
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    await db.insert(apiTokens).values({
      userId: user.id,
      name: "login-session",
      tokenHash,
      expiresAt,
    });

    return reply.status(200).send({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
      },
      token,
      expiresAt: expiresAt.toISOString(),
    });
  });

  app.post("/api/auth/logout", { preHandler: requireAuth }, async (request, reply) => {
    const authUser = request.authUser!;
    await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(eq(apiTokens.id, authUser.tokenId));

    return reply.status(200).send({ ok: true });
  });

  app.get("/api/auth/me", { preHandler: requireAuth }, async (request, reply) => {
    const authUser = request.authUser!;
    return reply.status(200).send({
      user: {
        id: authUser.id,
        email: authUser.email,
        fullName: authUser.fullName,
      },
    });
  });
}
