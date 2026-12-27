import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { conversationMessages, conversations, type Database } from "@twiggy/database";
import { conversationStateSchema } from "@twiggy/shared";
import { createRequireAuth } from "../plugins/auth.js";
import { AppError } from "../plugins/error-handler.js";
import { parseWithSchema } from "../utils/validate.js";

const currentQuerySchema = z.object({
  conversationId: z.string().uuid().optional(),
});

const appendMessageSchema = z.object({
  conversationId: z.string().uuid().optional(),
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(20000),
  toolCalls: z.array(z.unknown()).optional(),
});

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

const patchStateSchema = z.union([
  z.object({
    conversationId: z.string().uuid(),
    state: conversationStateSchema,
  }),
  conversationStateSchema,
]);

export async function conversationRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;
  const requireAuth = createRequireAuth(db);

  // Create a fresh conversation scoped to the authenticated user
  app.post("/api/conversations", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const body = parseWithSchema(createConversationSchema, request.body ?? {});

    const [created] = await db
      .insert(conversations)
      .values({
        userId,
        title: body.title ?? "New conversation",
        state: {},
      })
      .returning();

    return reply.status(201).send({ conversation: created, messages: [] });
  });

  // Return the requested (or most recent) conversation owned by the authenticated user
  app.get("/api/conversations/current", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const query = parseWithSchema(currentQuerySchema, request.query ?? {});

    const [conv] = query.conversationId
      ? await db
          .select()
          .from(conversations)
          .where(and(eq(conversations.id, query.conversationId), eq(conversations.userId, userId)))
          .limit(1)
      : await db
          .select()
          .from(conversations)
          .where(eq(conversations.userId, userId))
          .orderBy(desc(conversations.updatedAt))
          .limit(1);

    if (!conv) {
      if (query.conversationId) {
        throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
      return reply.status(200).send({ conversation: null, messages: [] });
    }

    const messages = await db
      .select()
      .from(conversationMessages)
      .where(
        and(eq(conversationMessages.conversationId, conv.id), eq(conversationMessages.userId, userId))
      )
      .orderBy(asc(conversationMessages.createdAt));

    return reply.status(200).send({ conversation: conv, messages });
  });

  // Append a message scoped to the authenticated user
  app.post("/api/conversations/messages", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const body = parseWithSchema(appendMessageSchema, request.body);

    let convId = body.conversationId;
    if (convId) {
      const [owned] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.id, convId), eq(conversations.userId, userId)))
        .limit(1);
      if (!owned) {
        throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
    } else {
      const [existing] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.userId, userId))
        .orderBy(desc(conversations.updatedAt))
        .limit(1);

      if (existing) {
        convId = existing.id;
      } else {
        const [created] = await db
          .insert(conversations)
          .values({
            userId,
            title: body.content.slice(0, 60),
            state: {},
          })
          .returning({ id: conversations.id });
        convId = created!.id;
      }
    }

    const [message] = await db
      .insert(conversationMessages)
      .values({
        conversationId: convId,
        userId,
        role: body.role,
        content: body.content,
        toolCalls: body.toolCalls ?? [],
      })
      .returning();

    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(and(eq(conversations.id, convId), eq(conversations.userId, userId)));

    return reply.status(201).send({ conversationId: convId, message });
  });

  // Persist structured entity-continuity state scoped to the authenticated user
  app.patch("/api/conversations/state", { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.authUser!.id;
    const parsed = parseWithSchema(patchStateSchema, request.body);

    const hasWrapper = "state" in parsed && "conversationId" in parsed;
    const targetConvId = hasWrapper ? parsed.conversationId : undefined;
    const state = hasWrapper ? parsed.state : parsed;

    let convId = targetConvId;
    if (convId) {
      const updated = await db
        .update(conversations)
        .set({ state, updatedAt: new Date() })
        .where(and(eq(conversations.id, convId), eq(conversations.userId, userId)))
        .returning({ id: conversations.id });
      if (updated.length === 0) {
        throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
    } else {
      const [existing] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.userId, userId))
        .orderBy(desc(conversations.updatedAt))
        .limit(1);

      if (!existing) {
        const [created] = await db
          .insert(conversations)
          .values({
            userId,
            title: "New conversation",
            state,
          })
          .returning({ id: conversations.id });
        convId = created!.id;
      } else {
        convId = existing.id;
        await db
          .update(conversations)
          .set({ state, updatedAt: new Date() })
          .where(and(eq(conversations.id, convId), eq(conversations.userId, userId)));
      }
    }

    return reply.status(200).send({ conversationId: convId, state });
  });
}
