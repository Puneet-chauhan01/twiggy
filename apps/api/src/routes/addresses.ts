import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { userAddresses, type Database } from "@twiggy/database";
import { createAddressRequestSchema } from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { AppError } from "../plugins/error-handler.js";
import { parseWithSchema } from "../utils/validate.js";

const idParamSchema = z.object({
  id: z.string().uuid(),
});

export async function addressRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;
  const requireAuth = createRequireAuth(db);

  app.get("/api/addresses", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const addresses = await db
      .select()
      .from(userAddresses)
      .where(eq(userAddresses.userId, userId));

    return reply.status(200).send({ addresses });
  });

  app.post("/api/addresses", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const body = parseWithSchema(createAddressRequestSchema, request.body);

    const created = await db.transaction(async (tx) => {
      if (body.isDefault) {
        await tx
          .update(userAddresses)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(userAddresses.userId, userId));
      }

      const [address] = await tx
        .insert(userAddresses)
        .values({
          userId,
          label: body.label,
          addressLine1: body.addressLine1,
          addressLine2: body.addressLine2 ?? null,
          city: body.city,
          postalCode: body.postalCode ?? null,
          lat: body.lat,
          lng: body.lng,
          isDefault: body.isDefault,
        })
        .returning();

      return address;
    });

    return reply.status(201).send({ address: created });
  });

  app.delete("/api/addresses/:id", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const { id } = parseWithSchema(idParamSchema, request.params);

    const deleted = await db
      .delete(userAddresses)
      .where(and(eq(userAddresses.id, id), eq(userAddresses.userId, userId)))
      .returning({ id: userAddresses.id });

    if (deleted.length === 0) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    }

    return reply.status(200).send({ ok: true, id });
  });
}
