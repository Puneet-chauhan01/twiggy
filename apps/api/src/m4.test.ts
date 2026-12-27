import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, dishes, orders, restaurants, users } from "@twiggy/database";
import { buildApp } from "./app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "./config/env.js";

loadRootEnvIfNeeded();
const databaseUrl = process.env.DATABASE_URL;

async function mcpPost(
  baseUrl: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  // Streamable HTTP may return SSE (`data: {...}`) or plain JSON
  const dataLine = text
    .split("\n")
    .find((line) => line.startsWith("data: "));
  const jsonStr = dataLine ? dataLine.slice(6) : text;
  return {
    status: res.status,
    body: jsonStr ? (JSON.parse(jsonStr) as Record<string, unknown>) : {},
  };
}

describe.skipIf(!databaseUrl)("M4 integration: remote Streamable HTTP MCP server at /mcp", () => {
  const createdUserIds: string[] = [];
  let connection: ReturnType<typeof createDatabase>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let baseUrl: string;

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
    await app.listen({ port: 0, host: "127.0.0.1" });
    const addr = app.server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await connection.db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await connection.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
    await connection.close();
  });

  it("enforces bearer auth, exposes all 8 tools, runs full order flow, and isolates users", async () => {
    // 1. Missing bearer token rejected
    const unauthRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauthRes.status).toBe(401);

    // 2. Create two isolated users
    const eval1 = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 2000 },
    });
    const token1: string = eval1.json().token;
    const p1 = await app.inject({
      method: "GET",
      url: "/api/profile",
      headers: { authorization: `Bearer ${token1}` },
    });
    createdUserIds.push(p1.json().user.id);

    const eval2 = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 2000 },
    });
    const token2: string = eval2.json().token;
    const p2 = await app.inject({
      method: "GET",
      url: "/api/profile",
      headers: { authorization: `Bearer ${token2}` },
    });
    createdUserIds.push(p2.json().user.id);

    // 3. List all 8 required tools
    const listRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(listRes.status).toBe(200);
    const toolsResult = (listRes.body.result as {
      tools: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
    }).tools;
    const tools = toolsResult.map((t) => t.name);
    expect(tools.sort()).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);

    const previewTool = toolsResult.find((t) => t.name === "preview_order");
    const placeTool = toolsResult.find((t) => t.name === "place_order");
    expect(previewTool?.inputSchema?.properties?.addressId).toBeUndefined();
    expect(placeTool?.inputSchema?.properties?.addressId).toBeUndefined();

    // 4. Find an open restaurant and a dish
    const [openRest] = await connection.db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.isOpen, true))
      .limit(1);
    const [dish] = await connection.db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.restaurantId, openRest!.id))
      .limit(1);

    // 5. search_restaurants
    const searchRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_restaurants", arguments: { city: "Bengaluru", pageSize: 5 } },
    });
    expect(searchRes.status).toBe(200);

    // 6. get_menu
    const menuRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_menu", arguments: { restaurantId: openRest!.id } },
    });
    expect(menuRes.status).toBe(200);

    // 7. add_to_cart + view_cart
    const addRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "add_to_cart", arguments: { dishId: dish!.id, quantity: 1 } },
    });
    expect(addRes.status).toBe(200);

    // User 2 must see an empty cart (strict isolation)
    const cart2Res = await mcpPost(baseUrl, token2, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "view_cart", arguments: {} },
    });
    const cart2Text = ((cart2Res.body.result as { content: { text: string }[] }).content[0]!).text;
    expect(JSON.parse(cart2Text).cart).toBeNull();

    // 8. preview_order -> place_order -> track_order -> cancel_order
    const previewRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "preview_order", arguments: {} },
    });
    const previewText = ((previewRes.body.result as { content: { text: string }[] }).content[0]!).text;
    const confirmationId: string = JSON.parse(previewText).confirmationId;
    expect(confirmationId).toMatch(/^cfm_/);

    const placeRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "place_order", arguments: { confirmationId } },
    });
    const placeText = ((placeRes.body.result as { content: { text: string }[] }).content[0]!).text;
    const orderId: string = JSON.parse(placeText).order.id;
    expect(JSON.parse(placeText).order.status).toBe("placed");

    // Cross-user track_order must return error
    const crossTrack = await mcpPost(baseUrl, token2, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "track_order", arguments: { orderId } },
    });
    expect((crossTrack.body.result as { isError?: boolean }).isError).toBe(true);

    // Owner cancels order
    const cancelRes = await mcpPost(baseUrl, token1, {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "cancel_order", arguments: { orderId, reason: "MCP test" } },
    });
    const cancelText = ((cancelRes.body.result as { content: { text: string }[] }).content[0]!).text;
    expect(JSON.parse(cancelText).order.status).toBe("cancelled");
  }, 120000);
});
