import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, users } from "@twiggy/database";
import { buildApp } from "./app-factory.js";
import { loadEnv, loadRootEnvIfNeeded } from "./config/env.js";

loadRootEnvIfNeeded();
const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("M1 integration: auth, profile, addresses, eval token", () => {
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

  it("completes signup, login, profile, addresses, eval token, isolation, and logout", async () => {
    const email = `m1-test-${randomUUID()}@twiggy.local`;
    const password = "StrongPassword!123";

    // 1. Signup
    const signupRes = await app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: {
        email,
        password,
        fullName: "Test User",
        diet: "veg",
        city: "Bengaluru",
        allergens: ["peanuts"],
      },
    });
    expect(signupRes.statusCode).toBe(201);
    const signupBody = signupRes.json();
    expect(signupBody.token).toMatch(/^twg_/);
    createdUserIds.push(signupBody.user.id);

    // Duplicate email rejected
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { email, password, fullName: "Dup User" },
    });
    expect(dupRes.statusCode).toBe(409);

    // 2. Login
    const badLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password: "wrong" },
    });
    expect(badLogin.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password },
    });
    expect(loginRes.statusCode).toBe(200);
    const token: string = loginRes.json().token;
    const authHeader = { authorization: `Bearer ${token}` };

    // 3. /api/auth/me requires valid bearer token
    const noAuth = await app.inject({ method: "GET", url: "/api/auth/me" });
    expect(noAuth.statusCode).toBe(401);

    const meRes = await app.inject({ method: "GET", url: "/api/auth/me", headers: authHeader });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.email).toBe(email);

    // 4. Profile read & update
    const getProf = await app.inject({ method: "GET", url: "/api/profile", headers: authHeader });
    expect(getProf.statusCode).toBe(200);
    expect(getProf.json().profile.diet).toBe("veg");
    expect(getProf.json().allergens).toEqual(["peanuts"]);

    const putProf = await app.inject({
      method: "PUT",
      url: "/api/profile",
      headers: authHeader,
      payload: { diet: "jain", defaultCity: "Mumbai", allergens: ["dairy", "nuts"] },
    });
    expect(putProf.statusCode).toBe(200);
    expect(putProf.json().profile.diet).toBe("jain");
    expect(putProf.json().allergens.sort()).toEqual(["dairy", "nuts"]);

    // 5. Addresses CRUD
    const createAddr = await app.inject({
      method: "POST",
      url: "/api/addresses",
      headers: authHeader,
      payload: {
        label: "Home",
        addressLine1: "123 MG Road",
        city: "Mumbai",
        lat: 19.076,
        lng: 72.8777,
        isDefault: true,
      },
    });
    expect(createAddr.statusCode).toBe(201);
    const addressId: string = createAddr.json().address.id;

    // 6. Eval token creates a fresh isolated user
    const evalRes = await app.inject({
      method: "POST",
      url: "/api/eval/token",
      payload: { diet: "eggetarian", allergens: ["shellfish"], city: "Delhi", budget: 500 },
    });
    expect(evalRes.statusCode).toBe(201);
    const evalToken: string = evalRes.json().token;
    expect(evalToken).toMatch(/^twg_/);

    const evalProf = await app.inject({
      method: "GET",
      url: "/api/profile",
      headers: { authorization: `Bearer ${evalToken}` },
    });
    expect(evalProf.statusCode).toBe(200);
    createdUserIds.push(evalProf.json().user.id);
    expect(evalProf.json().profile.diet).toBe("eggetarian");
    expect(evalProf.json().allergens).toEqual(["shellfish"]);

    // 7. Per-user isolation: eval user cannot delete first user's address
    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/addresses/${addressId}`,
      headers: { authorization: `Bearer ${evalToken}` },
    });
    expect(crossDelete.statusCode).toBe(404);

    // First user can delete own address
    const ownDelete = await app.inject({
      method: "DELETE",
      url: `/api/addresses/${addressId}`,
      headers: authHeader,
    });
    expect(ownDelete.statusCode).toBe(200);

    // 8. Logout revokes token
    const logoutRes = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: authHeader,
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: authHeader,
    });
    expect(afterLogout.statusCode).toBe(401);
  }, 30000);
});
