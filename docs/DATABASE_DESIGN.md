# Database Design

PostgreSQL schema managed with **Drizzle ORM** in `packages/database`.
Visual ERD source: [ERD.dbml](./ERD.dbml).

## Key Engineering Decisions

1. **Preserved external IDs for catalogue entities**
   - `restaurants.id` (`text`): preserves `R001`–`R120`.
   - `dishes.id` (`text`): preserves `D0001`–`D3000`.
   - Automated evaluation tests reference these exact IDs.

2. **UUID primary keys for application-generated entities**
   - `users`, `user_profiles`, `user_addresses`, `user_allergens`, `api_tokens`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items`, `order_events` use `uuid` with `gen_random_uuid()`.

3. **Money stored as integer paise**
   - All monetary columns (`price_paise`, `unit_price_paise`, `subtotal_paise`, `delivery_fee_paise`, `total_paise`, `line_total_paise`) are `integer` values in paise to avoid floating-point rounding bugs.
   - During seeding, dataset rupee prices are converted using `Math.round(price * 100)`.

4. **Diet classification**
   - `user_diet` enum supports `veg`, `nonveg`, `jain`, `eggetarian`.
   - `dish_veg_type` enum matches the exact dataset values: `veg`, `nonveg`, `egg`.
   - `dishes.jain_friendly` tracks Jain compatibility separately from `veg_type`.

5. **Single active cart per user + optimistic versioning**
   - Enforced at the database level via partial unique index:
     `CREATE UNIQUE INDEX carts_active_user_uidx ON carts (user_id) WHERE is_active = true;`
   - `carts.version` increments on mutations and is bound into `order_confirmations.cart_version` so stale confirmations cannot place orders after a cart change.

6. **Confirmation token security**
   - Only `token_hash` (e.g., SHA-256) is stored in `order_confirmations` (and `api_tokens`).
   - Bound to `user_id`, `cart_id`, `cart_version`, `total_paise`, `expires_at`, and `consumed_at`.

7. **Historical snapshots on orders**
   - `orders.delivery_address_snapshot` (`jsonb`) plus `delivery_lat`/`delivery_lng`.
   - `order_items` snapshots `dish_name_snapshot`, `veg_type_snapshot`, `unit_price_paise`, and `line_total_paise`.
   - `order_events` records every status transition (`from_status` → `to_status`).

## Index Strategy

| Table | Index | Purpose |
| --- | --- | --- |
| `restaurants` | `(city, is_open, cuisine)` | Filter open restaurants by city and cuisine |
| `restaurants` | `(rating)` | Sort/filter by rating |
| `dishes` | `(restaurant_id, price_paise)` | Menu queries with price ordering/filtering |
| `dishes` | `(veg_type, price_paise)` | Diet-filtered dish search with price bounds |
| `dishes` | `GIN (allergens)` | Fast allergen exclusion/containment queries |
| `carts` | `UNIQUE (user_id) WHERE is_active = true` | One active cart per user |
| `orders` | `(user_id, created_at)` | User order history |
| `order_events` | `(order_id, created_at)` | Order status timeline |
| `order_confirmations` | `(token_hash)` | Confirmation token lookup |

## Connecting Supabase

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL` to your Supabase PostgreSQL connection string (Transaction or Session pooler).
3. Run:
   ```bash
   pnpm db:migrate
   pnpm db:seed
   ```
