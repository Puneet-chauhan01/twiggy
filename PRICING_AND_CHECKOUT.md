# Pricing, Currency & Checkout Specification

> Derived directly from `packages/database/src/schema/*`, `packages/database/src/seed.ts`, `apps/api/src/services/commerce.service.ts`, and `data/source/.../dishes.json`.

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

## 5. Three Real Worked Examples (Actual Seeded Dishes)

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
