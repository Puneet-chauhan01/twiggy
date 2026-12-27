import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { userAddresses, userAllergens, userProfiles, type Database } from "@twiggy/database";
import { updateProfileRequestSchema } from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { parseWithSchema } from "../utils/validate.js";

export async function profileRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;
  const requireAuth = createRequireAuth(db);

  app.get("/api/profile", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;

    const [profile] = await db
      .select({
        diet: userProfiles.diet,
        defaultCity: userProfiles.defaultCity,
        maxSpiceLevel: userProfiles.maxSpiceLevel,
        defaultBudgetPaise: userProfiles.defaultBudgetPaise,
        updatedAt: userProfiles.updatedAt,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .limit(1);

    const allergens = await db
      .select({ allergen: userAllergens.allergen })
      .from(userAllergens)
      .where(eq(userAllergens.userId, userId));

    const addresses = await db
      .select()
      .from(userAddresses)
      .where(eq(userAddresses.userId, userId));

    const budgetPaise = profile?.defaultBudgetPaise ?? 50000;

    return reply.status(200).send({
      user: {
        id: request.authUser!.id,
        email: request.authUser!.email,
        fullName: request.authUser!.fullName,
      },
      profile: {
        diet: profile?.diet ?? "veg",
        defaultCity: profile?.defaultCity ?? null,
        maxSpiceLevel: profile?.maxSpiceLevel ?? null,
        defaultBudgetPaise: budgetPaise,
        defaultBudgetRupees: Number((budgetPaise / 100).toFixed(2)),
        updatedAt: profile?.updatedAt ?? null,
      },
      allergens: allergens.map((a) => a.allergen),
      addresses,
    });
  });

  app.put("/api/profile", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const body = parseWithSchema(updateProfileRequestSchema, request.body);

    await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: userProfiles.id })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .limit(1);

      const budgetPaiseUpdate =
        body.defaultBudgetRupees !== undefined
          ? Math.round(body.defaultBudgetRupees * 100)
          : undefined;

      if (existing.length === 0) {
        await tx.insert(userProfiles).values({
          userId,
          diet: body.diet ?? "veg",
          defaultCity: body.defaultCity ?? null,
          maxSpiceLevel: body.maxSpiceLevel ?? null,
          defaultBudgetPaise: budgetPaiseUpdate ?? 50000,
        });
      } else if (
        body.diet !== undefined ||
        body.defaultCity !== undefined ||
        body.maxSpiceLevel !== undefined ||
        budgetPaiseUpdate !== undefined
      ) {
        await tx
          .update(userProfiles)
          .set({
            ...(body.diet !== undefined ? { diet: body.diet } : {}),
            ...(body.defaultCity !== undefined ? { defaultCity: body.defaultCity } : {}),
            ...(body.maxSpiceLevel !== undefined ? { maxSpiceLevel: body.maxSpiceLevel } : {}),
            ...(budgetPaiseUpdate !== undefined ? { defaultBudgetPaise: budgetPaiseUpdate } : {}),
            updatedAt: new Date(),
          })
          .where(eq(userProfiles.userId, userId));
      }

      if (body.allergens !== undefined) {
        await tx.delete(userAllergens).where(eq(userAllergens.userId, userId));
        const uniqueAllergens = [...new Set(body.allergens.map((a) => a.toLowerCase()))];
        if (uniqueAllergens.length > 0) {
          await tx.insert(userAllergens).values(
            uniqueAllergens.map((allergen) => ({
              userId,
              allergen,
            }))
          );
        }
      }
    });

    const [profile] = await db
      .select({
        diet: userProfiles.diet,
        defaultCity: userProfiles.defaultCity,
        maxSpiceLevel: userProfiles.maxSpiceLevel,
        defaultBudgetPaise: userProfiles.defaultBudgetPaise,
        updatedAt: userProfiles.updatedAt,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .limit(1);

    const allergens = await db
      .select({ allergen: userAllergens.allergen })
      .from(userAllergens)
      .where(eq(userAllergens.userId, userId));

    const budgetPaise = profile?.defaultBudgetPaise ?? 50000;

    return reply.status(200).send({
      profile: {
        diet: profile?.diet ?? "veg",
        defaultCity: profile?.defaultCity ?? null,
        maxSpiceLevel: profile?.maxSpiceLevel ?? null,
        defaultBudgetPaise: budgetPaise,
        defaultBudgetRupees: Number((budgetPaise / 100).toFixed(2)),
        updatedAt: profile?.updatedAt ?? null,
      },
      allergens: allergens.map((a) => a.allergen),
    });
  });
}
