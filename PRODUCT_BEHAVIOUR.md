# Twiggy Genie — Product Behaviour Specification

> Authoritative reference for user-facing behaviour across Genie Web, REST API, and MCP tools.
> Distinguishes **verified current behaviour** from **expected/target behaviour** where gaps exist.

## 1. Signup / Login
- **User action**: Signs up (`POST /api/auth/signup`), logs in (`POST /api/auth/login`), or starts a session in Genie (`POST /api/session` → `POST /api/eval/token`).
- **Service**: `authRoutes` / `evalRoutes` (`apps/api/src/routes/auth.ts`, `eval.ts`).
- **Validation**: Email lowercased/trimmed, password ≥ 8 chars on signup, scrypt hash + `timingSafeEqual` on login.
- **Success**: Returns opaque bearer token (`twg_<64 hex>`), stored in `HttpOnly` cookie `twiggy_token` on Next.js.
- **Failure**: `409 EMAIL_ALREADY_EXISTS` on duplicate email; `401 INVALID_CREDENTIALS` on bad password.

## 2. Profile, Diet, Allergens & Budget
- **User action**: Selects diet (`veg`, `jain`, `eggetarian`, `nonveg`), city, allergens, and default budget (₹500 default) in Genie onboarding or `PUT /api/profile`.
- **Validation**: `userDietSchema`, `defaultBudgetRupees >= 0`, allergens normalized lowercase.
- **Backend enforcement**: Stored in `user_profiles` (`default_budget_paise`) and `user_allergens`. Never trusted from client/LLM at checkout time.

## 3. Restaurant Search
- **User says**: `"Find vegetarian restaurants in Bengaluru under ₹500."`
- **Genie understands**: `city="Bengaluru"`, `vegOnly=true`, `maxPriceRupees=500`.
- **MCP tool**: `search_restaurants` → `CatalogueService.searchRestaurants(userId, query)`.
- **Validation & Filtering**:
  - Defaults `city` to `user_profiles.default_city` when omitted.
  - Excludes closed restaurants (`is_open = false`) unless `includeClosed=true`.
  - Applies **hard user diet and allergen constraints** to dishes before including a restaurant.
  - Computes Haversine ETA (`prep_minutes + ceil((distanceKm / 25) * 60)`), using user's default address or deterministic city centroid (`isFallbackLocation: true`).
- **Genie displays**: Numbered list of eligible open restaurants with ID, cuisine, rating, min dish price, and ETA.
- **Ambiguity/Failure**: If 0 matches, Genie suggests relaxing price or city.

## 4. Restaurant Selection & Menu Retrieval
- **User says**: `"Show me the second one."` / `"Show its menu."`
- **Genie understands**: Resolves `"second one"` from `[Conversation State]` (`lastSearchResults[1].id`) and `"its menu"` from `selectedRestaurantId`.
- **MCP tool**: `get_menu` → `CatalogueService.getMenu(userId, restaurantId, query)`.
- **Success**: Returns restaurant details (`orderable: isOpen`), filtered eligible dishes (`allergenStatus: "listed" | "none_declared"`), and `filteredOutCount`. Updates `conversations.state` (`selectedRestaurantId`, `loadedMenuRestaurantId`, `loadedMenuDishes`).
- **Failure**: `404 RESTAURANT_NOT_FOUND` if ID invalid; Genie must never invent IDs.

## 5. Dish Selection & Cart Management
- **User says**: `"Add two paneer tikka."` / `"Make it three."` / `"Replace it with something less spicy."` / `"Show my cart."`
- **Genie understands**:
  - Resolves dish ID from `loadedMenuDishes` or `lastDishId` in `[Conversation State]`.
  - **Known gap**: `GenieApp` / MCP currently exposes `add_to_cart` (which *adds* to existing quantity if already in cart) and `view_cart`, whereas `PATCH /api/cart/items/:itemId` and `DELETE /api/cart/items/:itemId` exist only on REST (not as MCP tools). So `"Make it three"` after adding 2 requires `add_to_cart(quantity: 1)` or REST `PATCH`.
- **MCP tool**: `add_to_cart` / `view_cart` → `CommerceService.addItem` / `getCart`.
- **Backend validation**:
  - Rejects closed restaurants (`409 RESTAURANT_CLOSED`).
  - Rejects diet violations (`422 DIET_VIOLATION`).
  - Rejects allergen conflicts (`422 ALLERGEN_CONFLICT`).
  - Rejects mixing restaurants (`409 DIFFERENT_RESTAURANT`).
  - Increments `carts.version`.
- **Genie displays**: Updated item list and server-calculated total; Next.js refreshes the live cart panel via `GET /api/cart`.

## 6. Checkout Preview & Address Selection
- **User says**: `"Use my default address."` / `"Preview my order."`
- **Genie understands**: Omits `addressId` (normalizes `"default"` / `""` / `null` to `undefined`).
- **MCP tool**: `preview_order` → `CommerceService.previewCheckout(userId, { addressId? })`.
- **Backend behaviour**:
  - Revalidates all cart items against current DB prices, restaurant `is_open`, diet, and allergens.
  - Resolves `addressId` (owned by user) → user's default address → deterministic city centroid fallback (for eval users without addresses).
  - Computes `subtotalPaise`, `deliveryFeePaise` (₹30), `totalPaise`.
  - Generates opaque `confirmationId` (`cfm_...`), stores SHA-256 hash in `order_confirmations` (5-min TTL, bound to `userId`, `cartId`, `cartVersion`, `totalPaise`).
  - Flags `requiresBudgetAck` (`totalPaise > defaultBudgetPaise`) and `requiresHighValueApproval` (`totalPaise > 200000`).
- **Genie displays**: Itemized summary, delivery fee, total, ETA, and explicit prompt to confirm.

## 7. Budget / High-Value Approval & Explicit Confirmation
- **User action**:
  - Standard order (`!approvalRequired`): User replies `"yes"` / `"confirm"` or clicks **Confirm & Place Order**.
  - Over-budget or > ₹2,000 (`approvalRequired === true`): User **must** click **Approve & Place Order** in the UI (calling `POST /api/checkout/approve`), which persists `approved_at` on `order_confirmations`.
- **Security**: Model-generated arguments or historic chat messages can **never** approve an order. Any cart mutation increments `carts.version`, invalidating prior confirmations (`409 CART_CHANGED`).

## 8. Order Placement, Tracking & Cancellation
- **User says**: `"Yes, place it."` / `"Track my order."` / `"Cancel my order."`
- **MCP tools**: `place_order`, `track_order`, `cancel_order` → `CommerceService`.
- **Placement**: Atomically consumes confirmation (`WHERE consumed_at IS NULL`), snapshots `delivery_address_snapshot`, `order_items`, and initial `placed` event, and closes active cart (`is_active = false`). Concurrent requests produce at most one `201` and one `409`.
- **Tracking**: `track_order` returns current status (`placed` → `accepted` → `preparing` → `out_for_delivery` → `delivered` | `cancelled`) and `events` timeline.
- **Cancellation**: Permitted only in `placed` or `accepted`; rejected with `409 ORDER_CANNOT_CANCEL` in `preparing` or later.
