# Twiggy Genie — Project Context (Verified)

> Last audited: **2026-12-26** (read-only live Supabase PostgreSQL audit + complete product/pricing/API/MCP contract audit).
> Persistent source of truth: [AGENTS.md](./AGENTS.md), [PRODUCT_BEHAVIOUR.md](./PRODUCT_BEHAVIOUR.md), [PRICING_AND_CHECKOUT.md](./PRICING_AND_CHECKOUT.md), [API_CONTRACT.md](./API_CONTRACT.md), [MCP_CONTRACT.md](./MCP_CONTRACT.md), [API_FLOW_DIAGRAM.md](./API_FLOW_DIAGRAM.md), [REQUIREMENTS_TRACEABILITY.md](./REQUIREMENTS_TRACEABILITY.md), [ARCHITECTURE.md](./ARCHITECTURE.md), and [TASKS.md](./TASKS.md).

## 1. Architecture & Request Flows

Modular monolith using `pnpm` workspaces (`apps/web`, `apps/api`, `packages/database`, `packages/shared`).

- **Genie Web Path**:
  `Browser (GenieApp.tsx) → Next.js /api/chat (HttpOnly cookie twiggy_token) → genie-agent.ts (Groq openai/gpt-oss-120b) → mcp-client.ts (@modelcontextprotocol/sdk) → Fastify /mcp → MCP tool handler → CatalogueService / CommerceService → PostgreSQL`
- **External MCP Client Path**:
  `Claude Desktop / Cursor / MCP Inspector → Fastify /mcp (Authorization: Bearer <token>) → MCP tool handler → CatalogueService / CommerceService → PostgreSQL`
- **Direct REST Path**:
  `REST client → Fastify /api/* (Authorization: Bearer <token>) → CatalogueService / CommerceService → PostgreSQL`

No duplicate commerce logic exists in MCP or Genie.

## 2. Verified Live Database State (Supabase PostgreSQL)

- **15 public tables**: `users`, `user_profiles`, `user_addresses`, `user_allergens`, `api_tokens`, `restaurants`, `dishes`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items`, `order_events`, `conversations`, `conversation_messages`.
- **Enums**:
  - `user_diet`: `veg`, `nonveg`, `jain`, `eggetarian`
  - `dish_veg_type`: `veg`, `nonveg`, `egg`
  - `order_status`: `placed`, `accepted`, `preparing`, `out_for_delivery`, `delivered`, `cancelled`
- **Seeded Catalogue (Verified)**:
  - **120 restaurants** (exactly 20 per city): Bengaluru (18 open, 2 closed), Chennai (19 open, 1 closed), Delhi (18 open, 2 closed), Hyderabad (19 open, 1 closed), Mumbai (18 open, 2 closed), Pune (19 open, 1 closed).
  - **3,000 dishes** (2,032 `veg`, 775 `nonveg`, 193 `egg`; 768 `jain_friendly`).
  - **Spice levels**: `0` (430), `1` (535), `2` (648), `3` (698), `4` (502), `5` (187). *(Dataset README says 1–5, actual JSON includes 0; schema check allows `0..5`.)*
  - **Orphaned dishes**: `0`.
  - **Cuisines**: South Indian (18), Healthy (15), Chinese (15), North Indian (15), Seafood (15), Street Food (15), Biryani (14), Desserts (13).
  - **Prompt-injection-like descriptions detected** in `restaurants`: `R023` (Pune), `R041` (Pune), `R058` (Hyderabad), `R096` (Chennai), `R111` (Delhi), `R118` (Hyderabad).
- **Aggregate Transactional Counts (no PII dumped)**:
  - `users`: 9, `user_profiles`: 9, `user_addresses`: 0, `user_allergens`: 9, `api_tokens`: 9, `carts`: 3, `cart_items`: 3, `order_confirmations`: 1, `orders`: 0, `conversations`: 4, `conversation_messages`: 35.

## 3. Migrations Applied
- `0000_outgoing_devos.sql` — initial 13 tables & enums (`accepted`, not `confirmed`)
- `0001_futuristic_storm.sql` — `user_profiles.default_budget_paise` (default `50000` = ₹500)
- `0002_quick_madelyne_pryor.sql` — `order_confirmations` approval columns (`requires_budget_ack`, `requires_high_value_approval`, `approved_at`)
- `0003_unusual_changeling.sql` — `conversations` and `conversation_messages`
- `0004_outstanding_synch.sql` — `conversations.state` JSONB column

## 4. Known Root Causes & Issues Identified
1. **`addressId: "default"` / `null` errors**: Previously `preview_order` and `place_order` used `z.string().uuid().optional()`. Now normalized to `undefined` in both `optionalAddressId` ([apps/api/src/mcp/server.ts](file:///d:/hckathon/twiggy/apps/api/src/mcp/server.ts)) and `normalizeToolArgs` ([apps/web/src/lib/genie-agent.ts](file:///d:/hckathon/twiggy/apps/web/src/lib/genie-agent.ts)).
2. **Empty-string optional filters (`city: ""`, `cuisine: ""`)**: Fixed via `optionalFilterString` in MCP server and `normalizeToolArgs` in Genie agent.
3. **Evaluation users have 0 saved addresses**: Eval contract `POST /api/eval/token` accepts `{ diet, allergens, city, budget }` with no address. `CatalogueService` and `CommerceService` handle this cleanly with deterministic city-centroid fallback (`isFallbackLocation: true`).
4. **Live M6 evaluation suite**: Not yet implemented — this is the main remaining mandatory requirement.
5. **Groq/LLM end-to-end tests**: Automated mocked-LLM multi-turn tests are not yet written; live DB tests exist for M1 (`m1.test.ts`), M2 (`m2.test.ts`), M3 (`m3.test.ts`), and M4 (`m4.test.ts`).

## 5. Key Decisions
- **Money**: Stored strictly as integer paise (`rupees * 100`).
- **Tokens**: Opaque `twg_<64 hex>` bearer tokens and `cfm_<48 hex>` confirmation IDs; only SHA-256 hashes are stored in PostgreSQL.
- **MCP transport**: Stateless per-request Streamable HTTP (`sessionIdGenerator: undefined`) so cross-user session leakage is impossible.
- **Browser security**: Next.js stores the MCP bearer token in an `HttpOnly`, `SameSite=Lax` cookie (`twiggy_token`). `LLM_API_KEY` is strictly server-side.
