import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@twiggy/database";
import {
  addCartItemRequestSchema,
  cancelOrderRequestSchema,
  checkoutApproveRequestSchema,
  checkoutPreviewRequestSchema,
  placeOrderRequestSchema,
  updateCartItemRequestSchema,
} from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { CommerceService } from "../services/commerce.service.js";
import { parseWithSchema } from "../utils/validate.js";

const uuidParamSchema = z.object({
  itemId: z.string().uuid().optional(),
  id: z.string().uuid().optional(),
});

export async function commerceRoutes(app: FastifyInstance, options: { db: Database }) {
  const requireAuth = createRequireAuth(options.db);
  const service = new CommerceService(options.db);

  // Cart endpoints
  app.get("/api/cart", { preHandler: requireAuth }, async (request, reply) => {
    const result = await service.getCart(request.authUser!.id);
    return reply.status(200).send(result);
  });

  app.post("/api/cart/items", { preHandler: requireAuth }, async (request, reply) => {
    const body = parseWithSchema(addCartItemRequestSchema, request.body);
    const result = await service.addItem(request.authUser!.id, body);
    return reply.status(201).send(result);
  });

  app.patch("/api/cart/items/:itemId", { preHandler: requireAuth }, async (request, reply) => {
    const { itemId } = parseWithSchema(uuidParamSchema, request.params);
    const body = parseWithSchema(updateCartItemRequestSchema, request.body);
    const result = await service.updateItemQuantity(request.authUser!.id, itemId!, body.quantity);
    return reply.status(200).send(result);
  });

  app.delete("/api/cart/items/:itemId", { preHandler: requireAuth }, async (request, reply) => {
    const { itemId } = parseWithSchema(uuidParamSchema, request.params);
    const result = await service.removeItem(request.authUser!.id, itemId!);
    return reply.status(200).send(result);
  });

  app.delete("/api/cart", { preHandler: requireAuth }, async (request, reply) => {
    const result = await service.clearCart(request.authUser!.id);
    return reply.status(200).send(result);
  });

  // Checkout endpoints
  app.post("/api/checkout/preview", { preHandler: requireAuth }, async (request, reply) => {
    const body = parseWithSchema(checkoutPreviewRequestSchema, request.body ?? {});
    const result = await service.previewCheckout(request.authUser!.id, body);
    return reply.status(201).send(result);
  });

  app.post("/api/checkout/approve", { preHandler: requireAuth }, async (request, reply) => {
    const body = parseWithSchema(checkoutApproveRequestSchema, request.body);
    const result = await service.approveCheckout(request.authUser!.id, body);
    return reply.status(200).send(result);
  });

  // Order endpoints
  app.post("/api/orders", { preHandler: requireAuth }, async (request, reply) => {
    const body = parseWithSchema(placeOrderRequestSchema, request.body);
    const result = await service.placeOrder(request.authUser!.id, body);
    return reply.status(201).send(result);
  });

  app.get("/api/orders", { preHandler: requireAuth }, async (request, reply) => {
    const result = await service.listOrders(request.authUser!.id);
    return reply.status(200).send(result);
  });

  app.get("/api/orders/:id", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = parseWithSchema(uuidParamSchema, request.params);
    const result = await service.getOrderById(request.authUser!.id, id!);
    return reply.status(200).send(result);
  });

  app.post("/api/orders/:id/cancel", { preHandler: requireAuth }, async (request, reply) => {
    const { id } = parseWithSchema(uuidParamSchema, request.params);
    const body = parseWithSchema(cancelOrderRequestSchema, request.body ?? {});
    const result = await service.cancelOrder(request.authUser!.id, id!, body.reason);
    return reply.status(200).send(result);
  });
}
