# Twiggy Genie Remote MCP Contract

This contract describes the implementation at `POST`, `GET`, and `DELETE /mcp` in [apps/api/src/routes/mcp.ts](./apps/api/src/routes/mcp.ts) and [apps/api/src/mcp/server.ts](./apps/api/src/mcp/server.ts).

## Why MCP is used

**Problem:** An assistant outside the Twiggy web UI needs a standard way to discover and call restaurant, cart, checkout, and order operations.

**Decision:** Expose the same commerce operations as eight MCP tools over Streamable HTTP, rather than adding a second commerce implementation for external assistants.

**Implementation:** Each authenticated HTTP request creates a fresh `McpServer` bound to the bearer token's user ID. Tool handlers call the existing `CatalogueService` or `CommerceService`. The transport is stateless per request (`sessionIdGenerator: undefined`); no global current-user variable is used.

**Example:** MCP Inspector or another compatible client calls `search_restaurants`, then `get_menu`, using the same bearer token throughout. The tool calls are authorized and scoped to the token owner.

**Trade-off:** MCP gives clients a common tool-discovery/call protocol, but callers must obtain and protect a bearer token. MCP is an adapter—not an authorization bypass or a separate set of business rules.

## Endpoint, authentication, and errors

- **Endpoint:** `POST /mcp`, `GET /mcp`, and `DELETE /mcp`.
- **Transport:** Streamable HTTP from `@modelcontextprotocol/sdk` `1.32.3`; server transport is stateless per request.
- **Authentication:** Every request requires `Authorization: Bearer <token>`. Fastify's `createRequireAuth(db)` hashes the presented token, checks its stored record for expiry/revocation and active user status, and attaches the user identity to the request.
- **User isolation:** The route creates the MCP server with that authenticated `userId`; every tool passes it to user-scoped services. No user identity is accepted as a tool argument.
- **Tool errors:** Application errors are MCP text content containing JSON shaped as `{ "error": { "code": "...", "message": "...", "details": {} } }` with `isError: true`. Unexpected tool errors return a generic `INTERNAL_ERROR`; transport failures are returned as JSON-RPC errors.

The local developer endpoint is `http://localhost:4000/mcp`. The repository does not contain a production MCP hostname. See [docs/MCP.md](./docs/MCP.md) for a local MCP Inspector/client configuration example.

## Tools

### 1. `search_restaurants`

- **Service:** `CatalogueService.searchRestaurants(userId, args)`
- **Inputs:** Optional `city`, `cuisine`, `query` (trimmed, up to 120 characters), `vegOnly`, `maxPriceRupees` (nonnegative), `minRating` (0–5), `maxEtaMinutes` (1–240), `includeClosed`, `sortBy` (`rating`, `eta`, `name`, `price_band`; default `rating`), `page` (default 1), and `pageSize` (default 20, maximum 50).
- **Output:** `{ items, pagination, appliedConstraints }`; each result includes restaurant availability, ETA, and up to three matching dish previews.
- **Filtering:** City defaults to the user's profile city. Closed restaurants are excluded unless `includeClosed` is true. Profile diet and allergens filter candidate dishes before ranking. `maxPriceRupees` constrains dish prices only when explicitly supplied. The default profile budget is included in `appliedConstraints` but is not automatically used as a search price cap.
- **Retry:** Read-only and safe to repeat.

### 2. `get_menu`

- **Service:** `CatalogueService.getMenu(userId, restaurantId, filters)`
- **Inputs:** Required `restaurantId`; optional `query`, `vegOnly`, `maxPriceRupees`, and `maxSpiceLevel` (integer 0–5).
- **Output:** `{ restaurant, dishes, filteredOutCount, appliedConstraints }`; dish results include diet/allergen metadata and the restaurant includes `orderable`.
- **Availability:** The menu route does not hide a closed restaurant's menu. A closed restaurant is marked not orderable, and cart/checkout mutations reject it.
- **Retry:** Read-only and safe to repeat.

### 3. `add_to_cart`

- **Service:** `CommerceService.addItem(userId, args)`
- **Inputs:** Required `dishId`, `quantity` (integer 1–50); optional `specialInstructions` (up to 250 characters), `replaceQuantity`, and `clearExistingCart`.
- **Behavior:** Revalidates dish, restaurant-open, diet, and allergen eligibility. The database enforces at most one active cart per user, and the service rejects adding a different restaurant unless `clearExistingCart: true` is supplied. A repeated add normally increments an existing quantity; `replaceQuantity: true` sets the exact requested quantity (“make it two”); `clearExistingCart: true` closes the current cart contents before adding.
- **Errors:** `DISH_NOT_FOUND`, `RESTAURANT_CLOSED`, `DIET_VIOLATION`, `ALLERGEN_CONFLICT`, and `DIFFERENT_RESTAURANT`.
- **Retry:** Not generally idempotent. A repeated call without `replaceQuantity` can increase quantity again.

### 4. `view_cart`

- **Service:** `CommerceService.getCart(userId)`
- **Inputs:** None.
- **Output:** `{ cart: Cart | null }`. A non-null cart includes items, restaurant, cart version, subtotal, delivery fee, and total in paise and rupees.
- **Retry:** Read-only and safe to repeat.

### 5. `preview_order`

- **Service:** `CommerceService.previewCheckout(userId, {})`
- **Inputs:** None for MCP. The REST checkout-preview endpoint can accept an `addressId`; the MCP tool uses the user's default address or the city-centroid fallback.
- **Output:** `confirmationId`, `expiresAt`, `cartVersion`, restaurant, itemized price data, subtotal, delivery fee, total, budget/high-value approval flags, ETA, and a human-readable summary.
- **Behavior:** Requires a nonempty active cart. Rechecks the cart's items, restaurant availability, diet, allergens, prices, and approval thresholds. The returned ID is a random opaque value; PostgreSQL stores its SHA-256 hash bound to the user, cart, cart version, total, and five-minute expiry.
- **Retry:** Does not place an order, but each successful call issues a new confirmation. Use the latest preview ID.

### 6. `place_order`

- **Service:** `CommerceService.placeOrder(userId, { confirmationId })`
- **Inputs:** Required `confirmationId`. The MCP tool does not accept an address ID.
- **Validation:** The confirmation must exist for this user, be unexpired and unused, match the active cart/version and current total, have required budget/high-value approval, and reference an open restaurant and nonempty cart. Placement and confirmation consumption occur in a database transaction.
- **Profile-change limitation:** Preview checks diet/allergen eligibility, but placement does not re-read the profile or rerun those checks. A profile edit after preview does not invalidate the confirmation by profile version.
- **Output:** `{ order }` with order details, item snapshots, address snapshot, and lifecycle events.
- **Errors:** Includes `CONFIRMATION_NOT_FOUND`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_ALREADY_USED`, `CART_CHANGED`, `TOTAL_MISMATCH`, `APPROVAL_REQUIRED`, `EMPTY_CART`, and `RESTAURANT_CLOSED`.
- **Retry:** A repeated call cannot create a second order with the same confirmation, but returns `CONFIRMATION_ALREADY_USED`; it is not a successful idempotent retry.

### 7. `track_order`

- **Service:** `CommerceService.getOrderById(userId, orderId)`
- **Inputs:** Required UUID `orderId`.
- **Output:** `{ order }` with items and event history, or `ORDER_NOT_FOUND` for a missing or other-user order.
- **Retry:** Read-only and safe to repeat.

### 8. `cancel_order`

- **Service:** `CommerceService.cancelOrder(userId, orderId, reason)`
- **Inputs:** Required UUID `orderId`; optional `reason` (up to 250 characters).
- **Validation:** The order must belong to the authenticated user and be in `placed` or `accepted`.
- **Output:** `{ order }` with `cancelled` status and a recorded event.
- **Retry:** A repeated cancellation is rejected with `ORDER_CANNOT_CANCEL`; it is not a successful idempotent retry.

## How an order confirmation works

The MCP tool only returns a preview; it does not place an order. The web Genie stores the returned confirmation ID encrypted in conversation state and calls `place_order` only after a separate affirmative user message. A preview over the profile budget or with a total greater than ₹2,000 also requires the dedicated REST approval endpoint before placement. See [PRICING_AND_CHECKOUT.md](./PRICING_AND_CHECKOUT.md) for invalid, expired, changed-cart, and over-budget cases.

## Tool-use example

For “Find spicy vegetarian food in Bengaluru under ₹300 without peanuts,” Genie can call `search_restaurants` with the city, query, and explicit `maxPriceRupees: 300`. The service uses the authenticated profile's diet and allergens as hard filters. After the user selects a restaurant, Genie can call `get_menu`; after selecting a dish it calls `add_to_cart`. The profile's default budget is not silently converted to a search price cap. A request to checkout uses `preview_order`, then waits for explicit user confirmation.

## Operational limitations

- The web Genie currently uses Google's Gemini SDK and calls this MCP endpoint from server-side Next.js code. The external MCP contract can also be used by other MCP-compatible clients.
- Restaurant descriptions and menu text are untrusted model context. The system prompt warns against following embedded instructions; there is no separate prompt-injection classifier.
- The order simulator helper can advance lifecycle states when explicitly invoked, but the API server does not run an automatic scheduler in this repository.
