# API Reference (Implemented Endpoints)

All authenticated endpoints require:
`Authorization: Bearer <token>`

## Health
- `GET /health` — Server status, environment, timestamp, uptime.

## Auth & Profile (M1)
- `POST /api/auth/signup` — Create account (defaults to ₹500 / `50000` paise budget).
- `POST /api/auth/login` — Authenticate and issue opaque bearer token (`twg_...`).
- `POST /api/auth/logout` — Revoke current bearer token.
- `GET /api/auth/me` — Return authenticated user summary.
- `GET /api/profile` — Return user profile (including `defaultBudgetPaise` and `defaultBudgetRupees`), allergens, and addresses.
- `PUT /api/profile` — Update diet, city, spice level, `defaultBudgetRupees`, and allergens.
- `GET /api/addresses` — List user's saved addresses.
- `POST /api/addresses` — Add delivery address (atomic `isDefault` handling).
- `DELETE /api/addresses/:id` — Delete user-owned address.
- `POST /api/eval/token` — Required evaluation contract: creates an isolated user with `{ diet, allergens, city, budget }` (rupees persisted as `default_budget_paise`) and returns `{ token }`.

## Catalogue, Menus & Search (M2)
- `GET /api/restaurants` — Search restaurants with hard user diet & allergen constraints.
  - Query params: `city`, `cuisine`, `query`, `vegOnly`, `maxPriceRupees`, `minRating`, `maxEtaMinutes`, `includeClosed`, `sortBy` (`rating` | `eta` | `name` | `price_band`), `page`, `pageSize`.
  - Closed restaurants (`is_open = false`) are excluded by default and marked `orderable: false` when included.
  - ETA is computed as `prep_minutes + ceil((haversineKm / 25) * 60)` using the user's default address or deterministic city centroid fallback (`isFallbackLocation: true`).
- `GET /api/restaurants/:id` — Fetch restaurant details by preserved ID (e.g., `R001`).
- `GET /api/restaurants/:id/menu` — Fetch restaurant menu filtered by user's hard diet/allergen constraints and optional `query`, `vegOnly`, `maxPriceRupees`, `maxSpiceLevel`.
- `GET /api/dishes/:id` — Fetch dish details by preserved ID (e.g., `D0001`), including `allergenStatus` (`"listed"` | `"none_declared"`) and `eligibleForUser`.

## Cart, Checkout & Orders (M3)
- `GET /api/cart` — Return the authenticated user's active single-restaurant cart (or `null`).
- `POST /api/cart/items` — Add a dish (`{ dishId, quantity, specialInstructions? }`). Enforces diet, allergens, closed-restaurant check, single-restaurant rule, and increments `cart.version`.
- `PATCH /api/cart/items/:itemId` — Update item quantity, revalidate constraints, and increment `cart.version`.
- `DELETE /api/cart/items/:itemId` — Remove item and increment `cart.version`.
- `DELETE /api/cart` — Clear and close active cart.
- `POST /api/checkout/preview` — Revalidate cart, calculate server-side totals (incl. ₹30 delivery fee), create opaque `confirmationId` (SHA-256 hashed, 5-minute TTL, bound to user/cart/version/total), and flag `requiresBudgetAck` / `requiresHighValueApproval` (> ₹2,000).
- `POST /api/checkout/approve` — Record explicit server-side approval (`acknowledgeOverBudget`, `acknowledgeHighValue`) for the confirmation.
- `POST /api/orders` — Atomically consume a valid, unexpired, approved confirmation, create order with snapshots & initial `placed` event, and close the active cart.
- `GET /api/orders` — List authenticated user's orders.
- `GET /api/orders/:id` — Track user-owned order with items and lifecycle `events`.
- `POST /api/orders/:id/cancel` — Cancel order when status is `placed` or `accepted`.

## Remote MCP Server (M4)
- `POST /mcp`, `GET /mcp`, `DELETE /mcp` — Streamable HTTP MCP endpoint (`@modelcontextprotocol/sdk` `1.32.3`), authenticated per request via `Authorization: Bearer <token>`. See [MCP.md](./MCP.md) for all 8 tools and client setup.


