# Twiggy Genie — Complete HTTP API Contract

> Derived from actual route implementations in `apps/api/src/routes/*`, `apps/web/src/app/api/*`, and `packages/shared/src/*`.

## Standard Error Envelope (`apps/api/src/plugins/error-handler.ts`)
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {},
    "requestId": "req-1"
  }
}
```
Implemented HTTP error codes: `400 VALIDATION_ERROR` / `EMPTY_CART`, `401 UNAUTHORIZED` / `INVALID_CREDENTIALS`, `404 NOT_FOUND` / `*_NOT_FOUND`, `409 EMAIL_ALREADY_EXISTS` / `RESTAURANT_CLOSED` / `DIFFERENT_RESTAURANT` / `CONFIRMATION_ALREADY_USED` / `CART_CHANGED` / `TOTAL_MISMATCH` / `ORDER_CANNOT_CANCEL`, `410 CONFIRMATION_EXPIRED`, `422 DIET_VIOLATION` / `ALLERGEN_CONFLICT` / `APPROVAL_REQUIRED` / `BUDGET_ACK_REQUIRED` / `HIGH_VALUE_APPROVAL_REQUIRED`, `500 INTERNAL_SERVER_ERROR`.
*(Note: Cross-user resource lookups return `404`, not `403`, to prevent ID enumeration.)*

---

## 1. Fastify Backend (`http://localhost:4000`)

### Health
- **`GET /health`** (Public) → `200` `{ status: "ok", service: "twiggy-api", environment, timestamp, uptimeSeconds }`

### Authentication (`apps/api/src/routes/auth.ts`)
- **`POST /api/auth/signup`** (Public)
  - Body: `{ email, password (min 8), fullName, diet? ("veg"|"nonveg"|"jain"|"eggetarian"), city?, allergens?: string[] }`
  - `201`: `{ user: { id, email, fullName }, token, expiresAt }` | `409 EMAIL_ALREADY_EXISTS`
- **`POST /api/auth/login`** (Public)
  - Body: `{ email, password }`
  - `200`: `{ user: { id, email, fullName }, token, expiresAt }` | `401 INVALID_CREDENTIALS`
- **`POST /api/auth/logout`** (Bearer) → `200`: `{ ok: true }` (revokes current token)
- **`GET /api/auth/me`** (Bearer) → `200`: `{ user: { id, email, fullName } }`

### Evaluation Token (`apps/api/src/routes/eval.ts`)
- **`POST /api/eval/token`** (Public — Required Eval Contract)
  - Body: `{ diet?: "veg"|"jain"|"eggetarian"|"nonveg" (default "veg"), allergens?: string[] (default []), city?: string, budget?: number (rupees, default 500) }`
  - `201`: `{ token: "twg_..." }` (24h TTL, creates fresh isolated user + profile + allergens)

### Profile & Addresses (`apps/api/src/routes/profile.ts`, `addresses.ts`)
- **`GET /api/profile`** (Bearer) → `200`: `{ user, profile: { diet, defaultCity, maxSpiceLevel, defaultBudgetPaise, defaultBudgetRupees, updatedAt }, allergens: string[], addresses: Address[] }`
- **`PUT /api/profile`** (Bearer)
  - Body: `{ diet?, defaultCity?: string|null, maxSpiceLevel?: string|null, defaultBudgetRupees?: number, allergens?: string[] }`
  - `200`: `{ profile, allergens }`
- **`GET /api/addresses`** (Bearer) → `200`: `{ addresses }`
- **`POST /api/addresses`** (Bearer)
  - Body: `{ label, addressLine1, addressLine2?: string|null, city, postalCode?: string|null, lat (-90..90), lng (-180..180), isDefault?: boolean }`
  - `201`: `{ address }`
- **`DELETE /api/addresses/:id`** (Bearer, UUID param) → `200`: `{ ok: true, id }` | `404 ADDRESS_NOT_FOUND`

### Catalogue (`apps/api/src/routes/catalogue.ts` → `CatalogueService`)
- **`GET /api/restaurants`** (Bearer)
  - Query: `city?`, `cuisine?`, `query?`, `vegOnly? ("true"|"false")`, `maxPriceRupees?`, `minRating? (0..5)`, `maxEtaMinutes? (1..240)`, `includeClosed? ("true"|"false")`, `sortBy? ("rating"|"eta"|"name"|"price_band")`, `page? (1)`, `pageSize? (1..50, default 20)`
  - `200`: `{ items: RestaurantWithEta[], pagination: { page, pageSize, total, totalPages }, appliedConstraints }`
- **`GET /api/restaurants/:id`** (Bearer) → `200`: `{ restaurant }` | `404 RESTAURANT_NOT_FOUND`
- **`GET /api/restaurants/:id/menu`** (Bearer)
  - Query: `query?`, `vegOnly?`, `maxPriceRupees?`, `maxSpiceLevel? (0..5)`
  - `200`: `{ restaurant, dishes: DishWithAllergenStatus[], filteredOutCount, appliedConstraints }`
- **`GET /api/dishes/:id`** (Bearer) → `200`: `{ dish: DishDetail & { eligibleForUser, dietAllowed, allergenConflict, matchingAllergens, restaurantOrderable } }` | `404 DISH_NOT_FOUND`

### Cart & Checkout (`apps/api/src/routes/commerce.ts` → `CommerceService`)
- **`GET /api/cart`** (Bearer) → `200`: `{ cart: Cart | null }` (all money fields in both `*Paise` and `*Rupees`)
- **`POST /api/cart/items`** (Bearer)
  - Body: `{ dishId, quantity (1..50), specialInstructions? }`
  - `201`: `{ cart }` | `409 RESTAURANT_CLOSED` / `DIFFERENT_RESTAURANT` | `422 DIET_VIOLATION` / `ALLERGEN_CONFLICT`
- **`PATCH /api/cart/items/:itemId`** (Bearer, UUID)
  - Body: `{ quantity (1..50) }`
  - `200`: `{ cart }` | `404 CART_NOT_FOUND` / `CART_ITEM_NOT_FOUND`
- **`DELETE /api/cart/items/:itemId`** (Bearer, UUID) → `200`: `{ cart }`
- **`DELETE /api/cart`** (Bearer) → `200`: `{ ok: true, cart: null }`
- **`POST /api/checkout/preview`** (Bearer)
  - Body: `{ addressId?: uuid }`
  - `201`: `{ confirmationId, expiresAt, cartVersion, restaurant, items, subtotalPaise, subtotalRupees, deliveryFeePaise, deliveryFeeRupees, totalPaise, totalRupees, defaultBudgetPaise, defaultBudgetRupees, requiresBudgetAck, requiresHighValueApproval, approvalRequired, eta, summary }`
- **`POST /api/checkout/approve`** (Bearer)
  - Body: `{ confirmationId, acknowledgeOverBudget?: boolean, acknowledgeHighValue?: boolean }`
  - `200`: `{ ok: true, approvedAt }` | `409 CONFIRMATION_ALREADY_USED` / `CART_CHANGED` | `410 CONFIRMATION_EXPIRED` | `422 BUDGET_ACK_REQUIRED` / `HIGH_VALUE_APPROVAL_REQUIRED`

### Orders (`apps/api/src/routes/commerce.ts` → `CommerceService`)
- **`POST /api/orders`** (Bearer)
  - Body: `{ confirmationId, addressId?: uuid }`
  - `201`: `{ order }` | `409 CONFIRMATION_ALREADY_USED` / `CART_CHANGED` / `TOTAL_MISMATCH` / `RESTAURANT_CLOSED` | `410 CONFIRMATION_EXPIRED` | `422 APPROVAL_REQUIRED`
- **`GET /api/orders`** (Bearer) → `200`: `{ orders }`
- **`GET /api/orders/:id`** (Bearer, UUID) → `200`: `{ order: Order & { items, events } }` | `404 ORDER_NOT_FOUND`
- **`POST /api/orders/:id/cancel`** (Bearer, UUID)
  - Body: `{ reason? }`
  - `200`: `{ order }` | `409 ORDER_CANNOT_CANCEL` (only `placed` / `accepted` cancellable)

### Conversations (`apps/api/src/routes/conversations.ts`)
- **`GET /api/conversations/current`** (Bearer) → `200`: `{ conversation, messages }`
- **`POST /api/conversations/messages`** (Bearer) → `201`: `{ conversationId, message }`
- **`PATCH /api/conversations/state`** (Bearer) → `200`: `{ conversationId, state }`

---

## 2. Next.js Web Routes (`http://localhost:3000`, `HttpOnly` cookie `twiggy_token`)
- **`GET /api/session`**: Validates cookie against Fastify `GET /api/profile`.
- **`POST /api/session`**: Calls Fastify `POST /api/eval/token` and sets `HttpOnly` cookie `twiggy_token`.
- **`DELETE /api/session`**: Deletes `twiggy_token` cookie.
- **`POST /api/chat`**: Loads history + `conversations.state`, runs `runGenieTurn` (Groq + `/mcp`), streams `application/x-ndjson` events (`status`, `tool`, `delta`, `done`, `error`), persists messages & state.
- **`GET /api/cart`**: Read-only proxy to Fastify `GET /api/cart`.
- **`POST /api/checkout/approve`**: Proxy to Fastify `POST /api/checkout/approve`.
- **`GET /api/conversations`**: Proxy to Fastify `GET /api/conversations/current`.
