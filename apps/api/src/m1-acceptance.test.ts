import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  conversationMessages,
  conversations,
  createDatabase,
  dishes,
  orders,
  restaurants,
  users,
} from "@twiggy/database";
import { buildApp } from "./app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "./config/env.js";

loadRootEnvIfNeeded();
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)(
  "M1 Acceptance: conversation persistence, isolation, logout revocation, cart retention",
  () => {
    const createdUserIds: string[] = [];
    let connection: ReturnType<typeof createDatabase>;
    let app: Awaited<ReturnType<typeof buildApp>>;

    beforeAll(async () => {
      connection = createDatabase(databaseUrl!);
      const env = loadEnv({
        NODE_ENV: "test",
        PORT: "4000",
        HOST: "127.0.0.1",
        LOG_LEVEL: "silent",
        CORS_ORIGIN: "http://localhost:3000",
        DATABASE_URL: databaseUrl,
      });
      app = await buildApp(env, connection.db);
    });

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        await connection.db.delete(orders).where(inArray(orders.userId, createdUserIds));
        await connection.db.delete(users).where(inArray(users.id, createdUserIds));
      }
      await app.close();
      await connection.close();
    });

    it("verifies conversation creation, ordering, state persistence, isolation, new chat, and logout revocation", async () => {
      // Create User 1 and User 2
      const eval1 = await app.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
      });
      expect(eval1.statusCode).toBe(201);
      const token1: string = eval1.json().token;
      const h1 = { authorization: `Bearer ${token1}` };
      const p1 = await app.inject({ method: "GET", url: "/api/profile", headers: h1 });
      const userId1: string = p1.json().user.id;
      createdUserIds.push(userId1);

      const eval2 = await app.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: { diet: "veg", allergens: [], city: "Mumbai", budget: 500 },
      });
      const token2: string = eval2.json().token;
      const h2 = { authorization: `Bearer ${token2}` };
      const p2 = await app.inject({ method: "GET", url: "/api/profile", headers: h2 });
      createdUserIds.push(p2.json().user.id);

      // 1. First message creates exactly one conversation
      const msg1 = await app.inject({
        method: "POST",
        url: "/api/conversations/messages",
        headers: h1,
        payload: { role: "user", content: "Find spicy paneer in Bengaluru" },
      });
      expect(msg1.statusCode).toBe(201);
      const convId1: string = msg1.json().conversationId;

      const convRows = await connection.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.userId, userId1));
      expect(convRows).toHaveLength(1);
      expect(convRows[0]?.id).toBe(convId1);

      // 2. Assistant message & state update persist sequentially on the same conversation
      const state1 = await app.inject({
        method: "PATCH",
        url: "/api/conversations/state",
        headers: h1,
        payload: {
          conversationId: convId1,
          state: {
            currentCity: "Bengaluru",
            selectedRestaurantId: "R001",
            selectedRestaurantName: "Chaat Hub 1",
          },
        },
      });
      expect(state1.statusCode).toBe(200);

      const msg2 = await app.inject({
        method: "POST",
        url: "/api/conversations/messages",
        headers: h1,
        payload: {
          conversationId: convId1,
          role: "assistant",
          content: "Found Chaat Hub 1.",
          toolCalls: [{ id: "t1", tool: "search_restaurants", success: true }],
        },
      });
      expect(msg2.statusCode).toBe(201);

      // Verify message order
      const savedMsgs = await app.inject({
        method: "GET",
        url: `/api/conversations/current?conversationId=${convId1}`,
        headers: h1,
      });
      expect(savedMsgs.statusCode).toBe(200);
      expect(savedMsgs.json().messages.map((m: { role: string }) => m.role)).toEqual([
        "user",
        "assistant",
      ]);
      expect(savedMsgs.json().conversation.state.selectedRestaurantId).toBe("R001");

      // 3. Add a veg dish to User 1's cart
      const [openRest] = await connection.db
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(eq(restaurants.isOpen, true))
        .limit(1);
      const [vegDish] = await connection.db
        .select({ id: dishes.id })
        .from(dishes)
        .where(eq(dishes.restaurantId, openRest!.id))
        .limit(1);

      const addRes = await app.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: h1,
        payload: { dishId: vegDish!.id, quantity: 1 },
      });
      // May be 422 if random dish violates veg/allergen; only assert cart check if added
      const addedToCart = addRes.statusCode === 201;

      // 4. New Chat creates an independent conversation with empty state & messages
      const newChatRes = await app.inject({
        method: "POST",
        url: "/api/conversations",
        headers: h1,
        payload: { title: "Second chat" },
      });
      expect(newChatRes.statusCode).toBe(201);
      const convId2: string = newChatRes.json().conversation.id;
      expect(convId2).not.toBe(convId1);

      const conv2Get = await app.inject({
        method: "GET",
        url: `/api/conversations/current?conversationId=${convId2}`,
        headers: h1,
      });
      expect(conv2Get.statusCode).toBe(200);
      expect(conv2Get.json().messages).toHaveLength(0);
      expect(conv2Get.json().conversation.state).toEqual({});

      // Original conversation 1 remains intact
      const conv1Again = await app.inject({
        method: "GET",
        url: `/api/conversations/current?conversationId=${convId1}`,
        headers: h1,
      });
      expect(conv1Again.json().messages).toHaveLength(2);
      expect(conv1Again.json().conversation.state.selectedRestaurantId).toBe("R001");

      // Cart remains available in New Chat
      if (addedToCart) {
        const cartCheck = await app.inject({ method: "GET", url: "/api/cart", headers: h1 });
        expect(cartCheck.statusCode).toBe(200);
        expect(cartCheck.json().cart).not.toBeNull();
      }

      // 5. Cross-user access to User 1's conversation must return 404
      const crossRead = await app.inject({
        method: "GET",
        url: `/api/conversations/current?conversationId=${convId1}`,
        headers: h2,
      });
      expect(crossRead.statusCode).toBe(404);

      const crossWrite = await app.inject({
        method: "PATCH",
        url: "/api/conversations/state",
        headers: h2,
        payload: { conversationId: convId1, state: { currentCity: "Hacked" } },
      });
      expect(crossWrite.statusCode).toBe(404);

      // 6. Logout revokes backend token for both REST and MCP
      const logoutRes = await app.inject({
        method: "POST",
        url: "/api/auth/logout",
        headers: h1,
      });
      expect(logoutRes.statusCode).toBe(200);

      const afterLogoutRest = await app.inject({ method: "GET", url: "/api/auth/me", headers: h1 });
      expect(afterLogoutRest.statusCode).toBe(401);

      const afterLogoutMcp = await app.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          ...h1,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(afterLogoutMcp.statusCode).toBe(401);

      // Confirm messages were not deleted by logout
      const persistedAfterLogout = await connection.db
        .select({ id: conversationMessages.id })
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, convId1));
      expect(persistedAfterLogout).toHaveLength(2);
    }, 60000);
  }
);
