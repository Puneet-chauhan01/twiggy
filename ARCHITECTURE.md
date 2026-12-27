# Architecture

Twiggy Genie is a **modular monolith** built with `pnpm` workspaces.

## Packages & Apps
1. **`apps/web` (`@twiggy/web`)** — Next.js 15 App Router (port `3000`).
   - Chat-first UI (`GenieApp.tsx`) with NDJSON streaming, expandable MCP tool-call trace, live cart panel, and explicit approval UI.
   - Server-side API routes (`/api/session`, `/api/chat`, `/api/cart`, `/api/checkout/approve`, `/api/conversations`) store the MCP bearer token in an `HttpOnly` cookie (`twiggy_token`).
   - `genie-agent.ts` calls Groq (`openai/gpt-oss-120b`) and executes every tool strictly through `mcp-client.ts` (`@modelcontextprotocol/sdk`) against Fastify `/mcp`.
2. **`apps/api` (`@twiggy/api`)** — Fastify 5 HTTP server (port `4000`).
   - REST adapters: `/health`, `/api/auth/*`, `/api/profile`, `/api/addresses`, `/api/eval/token`, `/api/restaurants*`, `/api/dishes/*`, `/api/cart*`, `/api/checkout/*`, `/api/orders*`, `/api/conversations/*`.
   - Remote Streamable HTTP MCP adapter: `POST/GET/DELETE /mcp` (stateless per-request transport via `@modelcontextprotocol/sdk` `1.32.3`).
   - Shared application services: `CatalogueService`, `CommerceService`, `OrderSimulatorService`.
   - Pure domain helpers: `diet.ts`, `eta.ts`, `order-lifecycle.ts`.
3. **`packages/database` (`@twiggy/database`)** — Drizzle ORM + `postgres` driver targeting Supabase PostgreSQL (15 tables, 5 applied migrations, reproducible `seed.ts`).
4. **`packages/shared` (`@twiggy/shared`)** — Shared Zod schemas and TypeScript types (`auth.ts`, `catalogue.ts`, `commerce.ts`, `conversations.ts`).
5. **`workers/order-simulator` & `evaluations/`** — Placeholders; simulator service currently lives in `apps/api/src/services/order-simulator.service.ts`.

## Security Principles
- Security and business rules (diet, allergens, closed restaurants, single-restaurant cart, budget ack, > ₹2,000 approval, SHA-256 confirmation IDs, expiry, atomic consumption) are enforced in backend services independently of the LLM.
- No Redis, Kafka, Kubernetes, or microservices.
