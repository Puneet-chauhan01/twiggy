import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@twiggy/database";
import { menuQuerySchema, restaurantSearchQuerySchema } from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { CatalogueRepository } from "../repositories/catalogue.repository.js";
import { CatalogueService } from "../services/catalogue.service.js";
import { parseWithSchema } from "../utils/validate.js";

const idParamSchema = z.object({
  id: z.string().trim().min(1).max(32),
});

export async function catalogueRoutes(app: FastifyInstance, options: { db: Database }) {
  const requireAuth = createRequireAuth(options.db);
  const service = new CatalogueService(new CatalogueRepository(options.db));

  app.get("/api/restaurants", { preHandler: requireAuth }, async (request, reply) => {
    const query = parseWithSchema(restaurantSearchQuerySchema, request.query);
    const result = await service.searchRestaurants(request.authUser!.id, query);
    return reply.status(200).send(result);
  });

  app.get("/api/restaurants/:id", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = parseWithSchema(idParamSchema, request.params);
    const result = await service.getRestaurantById(request.authUser!.id, id);
    return reply.status(200).send(result);
  });

  app.get("/api/restaurants/:id/menu", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = parseWithSchema(idParamSchema, request.params);
    const query = parseWithSchema(menuQuerySchema, request.query);
    const result = await service.getMenu(request.authUser!.id, id, query);
    return reply.status(200).send(result);
  });

  app.get("/api/dishes/:id", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = parseWithSchema(idParamSchema, request.params);
    const result = await service.getDishById(request.authUser!.id, id);
    return reply.status(200).send(result);
  });
}
