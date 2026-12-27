import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, dishes, orders, restaurants, users } from "@twiggy/database";
import { buildApp } from "./app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "./config/env.js";
import { OrderSimulatorService } from "./services/order-simulator.service.js";

loadRootEnvIfNeeded();
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("M3 integration: cart, checkout, approvals, orders, simulator", () => {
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

  it("enforces cart rules, confirmation binding, budget/high-value approvals, atomic ordering, isolation, and simulator", async () => {
    // Pick two open restaurants and a closed restaurant from the seeded DB
    const openRestaurants = await connection.db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.isOpen, true))
      .limit(2);
    const closedRestaurants = await connection.db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.isOpen, false))
      .limit(1);

    const openR1 = openRestaurants[0]!.id;
    const openR2 = openRestaurants[1]!.id;

    const [r1VegDish] = await connection.db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, openR1))
      .limit(1);
    const [r2Dish] = await connection.db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, openR2))
      .limit(1);

    expect(r1VegDish).toBeDefined();
    expect(r2Dish).toBeDefined();

    // Create user 1 (nonveg, ₹500 budget) & user 2 for isolation testing
    const eval1 = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 },
    });
    const token1: string = eval1.json().token;
    const h1 = { authorization: `Bearer ${token1}` };
    const p1 = await app.inject({ method: "GET", url: "/api/profile", headers: h1 });
    createdUserIds.push(p1.json().user.id);

    const eval2 = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 },
    });
    const token2: string = eval2.json().token;
    const h2 = { authorization: `Bearer ${token2}` };
    const p2 = await app.inject({ method: "GET", url: "/api/profile", headers: h2 });
    createdUserIds.push(p2.json().user.id);

    // Closed restaurant rejection (if seeded data has one)
    if (closedRestaurants[0]) {
      const [closedDish] = await connection.db
        .select()
        .from(dishes)
        .where(eq(dishes.restaurantId, closedRestaurants[0].id))
        .limit(1);
      if (closedDish) {
        const closedRes = await app.inject({
          method: "POST",
          url: "/api/cart/items",
          headers: h1,
          payload: { dishId: closedDish.id, quantity: 1 },
        });
        expect(closedRes.statusCode).toBe(409);
        expect(closedRes.json().error.code).toBe("RESTAURANT_CLOSED");
      }
    }

    // 1. Add item to cart
    const addRes = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: h1,
      payload: { dishId: r1VegDish!.id, quantity: 1 },
    });
    expect(addRes.statusCode).toBe(201);
    const cartItemId: string = addRes.json().cart.items[0].id;

    // 2. Cross-restaurant rejection
    const crossRestRes = await app.inject({
      method: "POST",
      url: "/api/cart/items",
      headers: h1,
      payload: { dishId: r2Dish!.id, quantity: 1 },
    });
    expect(crossRestRes.statusCode).toBe(409);
    expect(crossRestRes.json().error.code).toBe("DIFFERENT_RESTAURANT");

    // 3. Preview checkout & invalidate by changing cart
    const preview1 = await app.inject({
      method: "POST",
      url: "/api/checkout/preview",
      headers: h1,
      payload: {},
    });
    expect(preview1.statusCode).toBe(201);
    const staleConfirmationId: string = preview1.json().confirmationId;

    // Mutate cart quantity so staleConfirmationId becomes invalid
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/cart/items/${cartItemId}`,
      headers: h1,
      payload: { quantity: 10 },
    });
    expect(patchRes.statusCode).toBe(200);

    const stalePlace = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: h1,
      payload: { confirmationId: staleConfirmationId },
    });
    expect(stalePlace.statusCode).toBe(409);
    expect(stalePlace.json().error.code).toBe("CART_CHANGED");

    // 4. Preview high-value order (> ₹2,000 if quantity 10 exceeds ₹2,000)
    const preview2 = await app.inject({
      method: "POST",
      url: "/api/checkout/preview",
      headers: h1,
      payload: {},
    });
    expect(preview2.statusCode).toBe(201);
    const confirmId: string = preview2.json().confirmationId;
    const approvalRequired: boolean = preview2.json().approvalRequired;

    if (approvalRequired) {
      // Placing without approval must fail
      const unapprovedPlace = await app.inject({
        method: "POST",
        url: "/api/orders",
        headers: h1,
        payload: { confirmationId: confirmId },
      });
      expect(unapprovedPlace.statusCode).toBe(422);
      expect(unapprovedPlace.json().error.code).toBe("APPROVAL_REQUIRED");

      // Approve explicitly
      const approveRes = await app.inject({
        method: "POST",
        url: "/api/checkout/approve",
        headers: h1,
        payload: {
          confirmationId: confirmId,
          acknowledgeOverBudget: preview2.json().requiresBudgetAck,
          acknowledgeHighValue: preview2.json().requiresHighValueApproval,
        },
      });
      expect(approveRes.statusCode).toBe(200);
    }

    // 5. Concurrent order placement with same confirmation: only ONE succeeds
    const [placeA, placeB] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/orders",
        headers: h1,
        payload: { confirmationId: confirmId },
      }),
      app.inject({
        method: "POST",
        url: "/api/orders",
        headers: h1,
        payload: { confirmationId: confirmId },
      }),
    ]);

    const statuses = [placeA.statusCode, placeB.statusCode].sort();
    expect(statuses).toEqual([201, 409]);

    const successRes = placeA.statusCode === 201 ? placeA : placeB;
    const orderId: string = successRes.json().order.id;
    expect(successRes.json().order.status).toBe("placed");

    // Cart should now be closed/empty
    const cartAfterOrder = await app.inject({ method: "GET", url: "/api/cart", headers: h1 });
    expect(cartAfterOrder.json().cart).toBeNull();

    // 6. Cross-user order access rejection
    const crossOrder = await app.inject({
      method: "GET",
      url: `/api/orders/${orderId}`,
      headers: h2,
    });
    expect(crossOrder.statusCode).toBe(404);

    // 7. Simulator advances placed -> accepted -> preparing -> out_for_delivery -> delivered
    const simulator = new OrderSimulatorService(connection.db);
    await simulator.advanceEligibleOrders({ orderIds: [orderId] });
    const afterAccept = await app.inject({
      method: "GET",
      url: `/api/orders/${orderId}`,
      headers: h1,
    });
    expect(afterAccept.json().order.status).toBe("accepted");

    await simulator.advanceEligibleOrders({ orderIds: [orderId] });
    const afterPrep = await app.inject({
      method: "GET",
      url: `/api/orders/${orderId}`,
      headers: h1,
    });
    expect(afterPrep.json().order.status).toBe("preparing");

    // Cancellation in `preparing` must be rejected
    const cancelDenied = await app.inject({
      method: "POST",
      url: `/api/orders/${orderId}/cancel`,
      headers: h1,
      payload: { reason: "changed mind" },
    });
    expect(cancelDenied.statusCode).toBe(409);

    // Advance to out_for_delivery -> delivered
    await simulator.advanceEligibleOrders({ orderIds: [orderId] });
    await simulator.advanceEligibleOrders({ orderIds: [orderId] });
    const delivered = await app.inject({
      method: "GET",
      url: `/api/orders/${orderId}`,
      headers: h1,
    });
    expect(delivered.json().order.status).toBe("delivered");
    expect(delivered.json().order.events.length).toBe(5);
  }, 120000);
});
