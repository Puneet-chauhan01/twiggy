# Pricing, Currency & Checkout Specification

> Derived directly from `packages/database/src/schema/*`, `packages/database/src/seed.ts`, `apps/api/src/services/commerce.service.ts`, and `data/source/.../dishes.json`.

## Design decision: integer prices and an explicit checkout boundary

**Problem:** Floating-point money calculations, silent price changes, and model-generated order requests make it difficult to explain or verify what the user is approving.

**Decision:** Store money in integer paise, calculate the total in `CommerceService`, show a server-generated preview, and require a separate confirmation bound to that preview before order creation.

**Implementation:** `dishes.price_paise`, cart item prices, confirmation totals, and order totals are integer paise. `CommerceService.previewCheckout` recomputes the current total and approval flags. It stores a hash of a random confirmation ID, bound to the user, cart, cart version, total, expiry, and approval state. The web agent encrypts its pending copy in conversation state; the database does not store the raw confirmation value.

**Example:** For the `D0001` Mysore Masala Dosa example below, the server shows ₹343 + ₹30 delivery = ₹373. The user sees the breakdown first; only an explicit confirmation for the still-valid preview can proceed to `place_order`.

**Trade-off:** Integer arithmetic and versioned approvals make totals auditable and stale previews fail closed. A price or cart change requires another preview; taxes, discounts, and road-based delivery estimates are not implemented.

## 1. Currency & Storage Rules
- **Source prices**: `data/source/.../dishes.json` stores `price` in integer rupees.
- **Internal storage**: Stored as **integer paise** (`Math.round(price * 100)`) in:
  - `dishes.price_paise`
  - `cart_items.unit_price_paise`
  - `order_confirmations.total_paise`
  - `orders.subtotal_paise`, `orders.delivery_fee_paise`, `orders.total_paise`
  - `order_items.unit_price_paise`, `order_items.line_total_paise`
  - `user_profiles.default_budget_paise` (default `50000` = ₹500)
- **API conversion**: `toRupees(paise) = Number((paise / 100).toFixed(2))` (`apps/api/src/services/commerce.service.ts`).

## 2. Seeded Catalogue Price Distribution (3,000 Dishes)
Verified from `data/source/.../dishes.json`:
- **Min**: ₹92 (`9200` paise)
- **Median**: ₹277 (`27700` paise)
- **Max**: ₹706 (`70600` paise)
- **Ranges**:
  - ≤ ₹200: 776 dishes (25.9%)
  - ≤ ₹500: 2,879 dishes (96.0%)
  - > ₹500: 121 dishes (4.0%)

## 3. Exact Pricing Formula (`CommerceService`)
In `apps/api/src/services/commerce.service.ts`:
- `DELIVERY_FEE_PAISE = 3000` (flat **₹30** when cart has ≥ 1 item).
- **Taxes**: **₹0 (not currently charged)**.
- **Platform / packaging fees**: **₹0 (not currently charged)**.
- **Discounts**: **₹0 (not currently supported)**.
- **Calculations**:
  - `lineTotalPaise = dish.pricePaise * quantity` (always uses current `dishes.price_paise` from DB at preview/place time, never client prices).
  - `subtotalPaise = Σ (dish.pricePaise * item.quantity)`
  - `totalPaise = subtotalPaise + DELIVERY_FEE_PAISE`

## 4. Budget & High-Value Approval Rules
In `CommerceService.previewCheckout`:
- `requiresBudgetAck = totalPaise > context.defaultBudgetPaise` (**evaluated against final `totalPaise` including ₹30 delivery fee**).
- `requiresHighValueApproval = totalPaise > 200000` (**> ₹2,000, evaluated against final `totalPaise` including ₹30 delivery fee**).
- Both conditions can coexist (`requiresBudgetAck = true` AND `requiresHighValueApproval = true`).
- `approvedAt` is set to `null` whenever either flag is `true`; `placeOrder` rejects with `422 APPROVAL_REQUIRED` unless `approvedAt` is populated via `POST /api/checkout/approve`.
- If `dishes.price_paise` changes between `previewCheckout` and `placeOrder`, `totalPaise !== confirmation.totalPaise` triggers `409 TOTAL_MISMATCH`.
- If cart is modified, `carts.version !== confirmation.cartVersion` triggers `409 CART_CHANGED`.
- A profile budget is not an implicit `maxPriceRupees` filter in restaurant search. Search price filters apply only when the user explicitly supplies one; the default budget is checked against the final checkout total.
- The REST approval request is `POST /api/checkout/approve` with `confirmationId` and optional boolean `acknowledgeOverBudget` / `acknowledgeHighValue`. Each required acknowledgement must be true. The UI only sends these after the user presses **Approve & Place Order**.

## 5. Preview, approval, and explicit confirmation

```mermaid
sequenceDiagram
  actor User
  participant UI as Genie UI
  participant Agent as runGenieTurn
  participant MCP as MCP preview_order / place_order
  participant Service as CommerceService
  participant DB as PostgreSQL
  User->>UI: Ask to preview the current cart
  UI->>Agent: Message + current profile/cart/state
  Agent->>MCP: preview_order
  MCP->>Service: previewCheckout(authenticated userId)
  Service->>DB: Store confirmation hash + cart version + total + expiry
  Service-->>Agent: Itemized totals + opaque confirmationId
  Agent->>DB: Save encrypted pending ID in conversation state
  Agent-->>UI: Preview and approval flags
  UI-->>User: Show items, fee, total, ETA, approval warning
  User->>UI: Explicitly confirm (and approve if requested)
  opt Budget or high-value approval required
    UI->>Service: POST /api/checkout/approve with required acknowledgements
    Service->>DB: Verify owner, expiry and cart version; record approvedAt
  end
  UI->>Agent: "confirm order"
  Agent->>MCP: place_order with decrypted pending ID
  MCP->>Service: placeOrder(authenticated userId, confirmationId)
  Service->>DB: Verify, atomically consume ID, write order/items/event
  Service-->>UI: Order result
```

In the current web flow, the **Approve & Place Order** button is the explicit action when approval is required: the UI records the requested acknowledgements and then sends a separate `"confirm order"` turn. For an ordinary preview, an explicit affirmative message can use the agent's fast path without another Gemini call. `preview_order` itself never places an order.

### Expired, invalid, or stale confirmation examples

- **Invalid or other-user ID:** `CONFIRMATION_NOT_FOUND` (`404`); confirmation lookup is scoped to the authenticated user.
- **Expired ID:** `CONFIRMATION_EXPIRED` (`410`). The web agent also discards pending state if its stored expiry has passed.
- **Already consumed:** `CONFIRMATION_ALREADY_USED` (`409`); the transaction prevents using the same confirmation twice.
- **Cart changed after preview:** `CART_CHANGED` (`409`) because the cart is inactive or its version no longer matches.
- **Current dish prices differ from the preview:** `TOTAL_MISMATCH` (`409`); the user must preview again.
- **Required approval missing:** approval endpoint returns a budget/high-value acknowledgement error, or placement returns `APPROVAL_REQUIRED` (`422`).
- **Conversation-bound encrypted value cannot be decrypted:** the web agent clears it and asks the user to preview again; the ID is encrypted with AES-256-GCM and the conversation ID as associated data.

## 6. Three Real Worked Examples (Actual Seeded Dishes)

### Example A — Ordinary Order (Within ₹500 Budget)
- **User**: Default budget ₹500 (`50000` paise)
- **Item**: `1 × D0001` (`Mysore Masala Dosa` at `R001` `Chaat Hub 1`, Bengaluru)
- **Unit Price**: ₹343 (`34300` paise)
- **Subtotal**: ₹343 (`34300` paise)
- **Delivery Fee**: ₹30 (`3000` paise)
- **Taxes / Other Fees**: ₹0
- **Final Total**: **₹373** (`37300` paise)
- **Budget Result**: `37300 <= 50000` → `requiresBudgetAck = false`, `requiresHighValueApproval = false`, `approvalRequired = false`.

### Example B — Over-Budget Order (Exceeds ₹500, Below ₹2,000)
- **User**: Budget ₹500 (`50000` paise)
- **Item**: `1 × D0356` (`Veg Thali (Coastal) (Special)` at `R015` `Spice Kitchen 15`, Delhi)
- **Unit Price**: ₹592 (`59200` paise)
- **Subtotal**: ₹592 (`59200` paise)
- **Delivery Fee**: ₹30 (`3000` paise)
- **Taxes / Other Fees**: ₹0
- **Final Total**: **₹622** (`62200` paise)
- **Budget Result**: `62200 > 50000` → `requiresBudgetAck = true`, `requiresHighValueApproval = false`, `approvalRequired = true`.
- **Required Approval**: `POST /api/checkout/approve` with `acknowledgeOverBudget: true`.

### Example C — High-Value Order (Exceeds ₹2,000)
- **User**: Budget ₹500 (`50000` paise)
- **Item**: `4 × D0356` (`Veg Thali (Coastal) (Special)` at `R015` `Spice Kitchen 15`, Delhi)
- **Unit Price**: ₹592 (`59200` paise)
- **Subtotal**: ₹2,368 (`236800` paise)
- **Delivery Fee**: ₹30 (`3000` paise)
- **Taxes / Other Fees**: ₹0
- **Final Total**: **₹2,398** (`239800` paise)
- **Budget Result**: `239800 > 50000` AND `239800 > 200000` → `requiresBudgetAck = true`, `requiresHighValueApproval = true`, `approvalRequired = true`.
- **Required Approval**: `POST /api/checkout/approve` with `acknowledgeOverBudget: true` AND `acknowledgeHighValue: true`.

## 7. Lifecycle and current limitations

Order statuses are stored in lowercase: `placed → accepted → preparing → out_for_delivery → delivered`; cancellation is allowed only from `placed` or `accepted`, and `cancelled` is terminal. `OrderSimulatorService.advanceEligibleOrders()` can advance one state per invocation, but no API route or production scheduler invokes it in this repository; tests call it directly. The implementation therefore provides the simulator service, not automatic timed delivery progression.

Checkout preview rechecks the current profile's diet and allergen restrictions. However, changing a profile after preview does not increment the cart version, and `placeOrder` does not independently rerun those profile eligibility checks. A confirmation is therefore bound to cart state and price, not to a profile version; profile edits between preview and placement are a current limitation.

ETA is a straight-line Haversine estimate at 25 km/h plus preparation time. Search uses the minimum prep time among its candidate dishes; checkout uses the maximum prep time among the items in the cart. A missing address uses a deterministic restaurant-coordinate city centroid. It is not road navigation. The fixed ₹30 delivery fee is the only additional charge; taxes and discounts are not currently applied.
