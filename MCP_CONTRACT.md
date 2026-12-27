# Twiggy Genie — Remote MCP Server Contract (`/mcp`)

> Derived from `apps/api/src/routes/mcp.ts` and `apps/api/src/mcp/server.ts`.

- **Endpoint**: `POST /mcp`, `GET /mcp`, `DELETE /mcp`
- **Transport**: Streamable HTTP (`@modelcontextprotocol/sdk` `1.32.3`, stateless per-request `sessionIdGenerator: undefined`).
- **Authentication**: `Authorization: Bearer <token>` validated by `createRequireAuth(db)` on every request. Zero global mutable user state.
- **Error format**: `{ isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code, message, details? } }) }] }`.

## Tools (8 Mandatory)

### 1. `search_restaurants`
- **Service**: `CatalogueService.searchRestaurants(userId, args)`
- **Input**:
  - Optional: `city`, `cuisine`, `query` (`optionalFilterString` trims & converts `""` to `undefined`), `vegOnly` (`boolean`), `maxPriceRupees` (`number >= 0`), `minRating` (`0..5`), `maxEtaMinutes` (`1..240`), `includeClosed` (`boolean`), `sortBy` (`"rating"|"eta"|"name"|"price_band"`, default `"rating"`), `page` (`int >= 1`, default `1`), `pageSize` (`1..50`, default `20`).
- **Output**: `{ items, pagination, appliedConstraints }`.
- **Safe to retry**: Yes (read-only).

### 2. `get_menu`
- **Service**: `CatalogueService.getMenu(userId, restaurantId, filters)`
- **Input**: Required `restaurantId` (`string`). Optional: `query`, `vegOnly`, `maxPriceRupees`, `maxSpiceLevel` (`0..5`).
- **Output**: `{ restaurant, dishes, filteredOutCount, appliedConstraints }`.
- **Safe to retry**: Yes (read-only).

### 3. `add_to_cart`
- **Service**: `CommerceService.addItem(userId, args)`
- **Input**: Required `dishId` (`string`), `quantity` (`int 1..50`). Optional: `specialInstructions` (`string <= 250`).
- **Validations**: Rejects closed restaurants (`RESTAURANT_CLOSED`), diet violations (`DIET_VIOLATION`), allergen conflicts (`ALLERGEN_CONFLICT`), and cross-restaurant additions (`DIFFERENT_RESTAURANT`).
- **Output**: `{ cart }`.
- **Safe to retry**: No (increments quantity on repeated calls).

### 4. `view_cart`
- **Service**: `CommerceService.getCart(userId)`
- **Input**: `{}` (no required parameters).
- **Output**: `{ cart: Cart | null }`.
- **Safe to retry**: Yes (read-only).

### 5. `preview_order`
- **Service**: `CommerceService.previewCheckout(userId, {})`
- **Input**: `{}` (no parameters; automatically resolves user's default address or deterministic city centroid fallback).
- **Validations**: Revalidates cart, open status, diet, allergens; creates SHA-256 hashed 5-min `confirmationId`; flags `requiresBudgetAck` and `requiresHighValueApproval`.
- **Output**: `{ confirmationId, expiresAt, cartVersion, restaurant, items, subtotalPaise, subtotalRupees, deliveryFeePaise, deliveryFeeRupees, totalPaise, totalRupees, defaultBudgetPaise, defaultBudgetRupees, requiresBudgetAck, requiresHighValueApproval, approvalRequired, eta, summary }`.
- **Safe to retry**: Yes (issues a fresh confirmation bound to current cart version).

### 6. `place_order`
- **Service**: `CommerceService.placeOrder(userId, { confirmationId })`
- **Input**: Required `confirmationId` (`string`). (No `addressId` parameter; uses user's default address or city centroid fallback.)
- **Validations**: Confirmation must be owned by user, unexpired, unconsumed, approved if required (`APPROVAL_REQUIRED`), matching `cartVersion` (`CART_CHANGED`) and `totalPaise` (`TOTAL_MISMATCH`), and restaurant open (`RESTAURANT_CLOSED`).
- **Output**: `{ order }` (with items, address snapshot, and `placed` event).
- **Safe to retry**: Safe against double-ordering (second call returns `409 CONFIRMATION_ALREADY_USED`).

### 7. `track_order`
- **Service**: `CommerceService.getOrderById(userId, orderId)`
- **Input**: Required `orderId` (`uuid`).
- **Output**: `{ order: Order & { items, events } }` | `ORDER_NOT_FOUND` (if owned by another user).
- **Safe to retry**: Yes (read-only).

### 8. `cancel_order`
- **Service**: `CommerceService.cancelOrder(userId, orderId, reason)`
- **Input**: Required `orderId` (`uuid`). Optional `reason` (`string <= 250`).
- **Validations**: Only `placed` or `accepted` orders owned by user can be cancelled (`ORDER_CANNOT_CANCEL`).
- **Output**: `{ order }` with `status: "cancelled"`.
- **Safe to retry**: Idempotently rejects already-cancelled orders with `ORDER_CANNOT_CANCEL`.
