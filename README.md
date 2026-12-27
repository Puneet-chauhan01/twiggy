# Twiggy Genie

**Twiggy Genie: order food from any AI assistant, over MCP.**

AI-powered food ordering platform across 6 Indian cities (Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune), built as a TypeScript `pnpm` modular monolith.

## Architecture & Tech Stack

- **Twiggy Commerce API** (`apps/api`, Fastify 5, port `4000`): Auth, profiles, addresses, restaurant search, Haversine ETA, menus, single-restaurant carts, checkout preview/approval, orders, and `OrderSimulatorService` (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` + `CANCELLED`).
- **Twiggy MCP Server** (`apps/api/src/routes/mcp.ts`, `@modelcontextprotocol/sdk` `1.32.3`): Remote Streamable HTTP at `/mcp`, authenticated per user via `Authorization: Bearer <token>`.
- **Genie Web App** (`apps/web`, Next.js 15 App Router, port `3000`): Streaming NDJSON chat UI powered by native **Google Gemini** (`@google/genai`, `gemini-3.5-flash-lite`), expandable MCP tool-call trace, live cart panel, and explicit approval UI.
- **Database** (`packages/database`): Drizzle ORM + PostgreSQL (Supabase), seeded with **120 restaurants** and **3,000 dishes** from `data/source/`.
- **Shared Contracts** (`packages/shared`): Shared Zod schemas and TypeScript types.

## Quick Start

```bash
pnpm install
cp .env.example .env   # Fill in DATABASE_URL and LLM_API_KEY
pnpm db:migrate
pnpm db:seed
pnpm dev               # Web on http://localhost:3000, API + /mcp on http://localhost:4000
```

## Getting a Test Bearer Token (`POST /api/eval/token`)

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns:
```json
{"token":"twg_..."}
```
Use `Authorization: Bearer <token>` for both REST and `/mcp` requests.

## Remote MCP Server (`/mcp`)

Exposes the exact 8 tools over Streamable HTTP:
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` (returns short-lived `confirmationId`)
6. `place_order` (requires valid, unexpired, approved `confirmationId`)
7. `track_order`
8. `cancel_order`

See [docs/MCP.md](./docs/MCP.md) and [MCP_CONTRACT.md](./MCP_CONTRACT.md) for MCP Inspector, Claude Desktop, and Cursor setup.

## Checkout Confirmation & Guardrails

- Diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergen exclusions, closed-restaurant rejection, and single-restaurant cart rules are enforced in **backend services** (`CatalogueService`, `CommerceService`), never only in prompts.
- `preview_order` computes server-side totals (dish prices in integer paise + flat ₹30 delivery fee) and issues an opaque `confirmationId` (SHA-256 hashed, 5-minute TTL, bound to user, cart ID, `cartVersion`, and `totalPaise`).
- Orders exceeding the user's `defaultBudgetPaise` or **₹2,000** require explicit server-side approval (`POST /api/checkout/approve`) before `place_order` can succeed.

## Evaluation Results (M6)

Run 25 end-to-end intents from `data/source/.../intents.json` against `/api/eval/token`, `/mcp`, Supabase PostgreSQL, and Groq `openai/gpt-oss-120b`:

```bash
pnpm eval -- --limit=25
```

Observed results ([evaluations/latest-results.json](./evaluations/latest-results.json)):
- **Intents Evaluated**: `25`
- **Task Success Rate**: `64.0%` (`16 / 25` passed)
- **Constraint Violations**: `0` (zero diet, allergen, budget, or unconfirmed-order leaks)
- **Average Tool Calls / Intent**: `0.44`
- **Average Latency**: `8,249 ms`
- **Token Usage & Estimated Cost**: `31,314` prompt + `4,494` completion tokens (~`\$0.0074` USD)

*(Note: 9 of 25 failures occurred when rapid consecutive requests hit Groq rate limits / empty tool calls; 0 safety or constraint violations occurred.)*

## Known Limitations

- **ETA approximation**: When a user has no saved address (including evaluation users), delivery ETA uses `prep_minutes + ceil((haversineKm / 25) * 60)` from deterministic city centroid coordinates — not live road routing.
- **No taxes/discounts**: Delivery fee is flat ₹30; taxes and promo codes are not charged.

## Scripts

- `pnpm dev` — run web (`3000`) and API (`4000`)
- `pnpm build` — production build across all workspaces
- `pnpm typecheck` — TypeScript check across all workspaces
- `pnpm lint` — ESLint check
- `pnpm test` — Vitest unit and live Supabase integration tests
- `pnpm eval -- --limit=25` — M6 end-to-end evaluation harness
