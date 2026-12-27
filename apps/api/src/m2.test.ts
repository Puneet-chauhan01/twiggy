import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, users } from "@twiggy/database";
import { buildApp } from "./app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "./config/env.js";

loadRootEnvIfNeeded();
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("M2 integration: budget persistence, catalogue, search, ETA", () => {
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
      await connection.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
    await connection.close();
  });

  it("persists eval budget, applies hard diet/allergen filters, hides closed restaurants, and computes fallback ETA", async () => {
    // 1. Create Jain eval user with peanuts allergen & ₹750 budget
    const evalRes = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "jain", allergens: ["peanuts"], city: "Bengaluru", budget: 750 },
    });
    expect(evalRes.statusCode).toBe(201);
    const jainToken: string = evalRes.json().token;
    const jainHeader = { authorization: `Bearer ${jainToken}` };

    const profRes = await app.inject({ method: "GET", url: "/api/profile", headers: jainHeader });
    expect(profRes.statusCode).toBe(200);
    createdUserIds.push(profRes.json().user.id);
    expect(profRes.json().profile.defaultBudgetPaise).toBe(75000);
    expect(profRes.json().profile.defaultBudgetRupees).toBe(750);

    // 2. Search restaurants in Bengaluru (open only by default, Jain-safe, no peanuts)
    const searchRes = await app.inject({
      method: "GET",
      url: "/api/restaurants?city=Bengaluru&maxPriceRupees=500&minRating=3.5&sortBy=eta&pageSize=10",
      headers: jainHeader,
    });
    expect(searchRes.statusCode).toBe(200);
    const searchBody = searchRes.json();
    expect(searchBody.items.length).toBeGreaterThan(0);
    expect(searchBody.appliedConstraints.diet).toBe("jain");
    expect(searchBody.appliedConstraints.defaultBudgetPaise).toBe(75000);
    for (const r of searchBody.items) {
      expect(r.isOpen).toBe(true);
      expect(r.orderable).toBe(true);
      expect(r.eta).not.toBeNull();
      expect(r.eta.isFallbackLocation).toBe(true);
    }

    // 3. Menu for R001 strictly enforces Jain & peanut-free
    const menuRes = await app.inject({
      method: "GET",
      url: "/api/restaurants/R001/menu",
      headers: jainHeader,
    });
    expect(menuRes.statusCode).toBe(200);
    const menuBody = menuRes.json();
    expect(menuBody.restaurant.id).toBe("R001");
    for (const dish of menuBody.dishes) {
      expect(dish.vegType).toBe("veg");
      expect(dish.jainFriendly).toBe(true);
      expect(dish.allergens.map((a: string) => a.toLowerCase())).not.toContain("peanuts");
    }

    // 4. Dish D0001 detail preserves original ID and marks allergenStatus cleanly
    const dishRes = await app.inject({
      method: "GET",
      url: "/api/dishes/D0001",
      headers: jainHeader,
    });
    expect(dishRes.statusCode).toBe(200);
    expect(dishRes.json().dish.id).toBe("D0001");
    expect(["listed", "none_declared"]).toContain(dishRes.json().dish.allergenStatus);

    // 5. Normal signup defaults to ₹500 budget and can update via PUT /api/profile
    const email = `m2-test-${randomUUID()}@twiggy.local`;
    const signupRes = await app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { email, password: "StrongPassword!123", fullName: "M2 User", diet: "eggetarian" },
    });
    expect(signupRes.statusCode).toBe(201);
    createdUserIds.push(signupRes.json().user.id);
    const userHeader = { authorization: `Bearer ${signupRes.json().token}` };

    const defaultProf = await app.inject({
      method: "GET",
      url: "/api/profile",
      headers: userHeader,
    });
    expect(defaultProf.json().profile.defaultBudgetPaise).toBe(50000);

    const updatedProf = await app.inject({
      method: "PUT",
      url: "/api/profile",
      headers: userHeader,
      payload: { defaultBudgetRupees: 1200 },
    });
    expect(updatedProf.statusCode).toBe(200);
    expect(updatedProf.json().profile.defaultBudgetPaise).toBe(120000);
    expect(updatedProf.json().profile.defaultBudgetRupees).toBe(1200);

    // 6. Adding an address switches ETA from fallback to address-based
    const addrRes = await app.inject({
      method: "POST",
      url: "/api/addresses",
      headers: userHeader,
      payload: {
        label: "Office",
        addressLine1: "Indiranagar",
        city: "Bengaluru",
        lat: 12.9784,
        lng: 77.6408,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);

    const r001Res = await app.inject({
      method: "GET",
      url: "/api/restaurants/R001",
      headers: userHeader,
    });
    expect(r001Res.statusCode).toBe(200);
    expect(r001Res.json().restaurant.eta.isFallbackLocation).toBe(false);
  }, 30000);
});
