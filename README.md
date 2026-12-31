# Twiggy Genie
Deployed URL :- https://twiggy-genei-cd1ozxntu-pschauhan6149-6277.vercel.app/
**Twiggy Genie: an AI food-ordering experience backed by a shared commerce API and MCP tools.**

Twiggy Genie is a TypeScript `pnpm` modular monolith for restaurant discovery, menu search, carts, checkout previews, and order tracking across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune.

## Architecture & Tech Stack

- **Web** (`apps/web`): Next.js 15 App Router; its server-side `/api/chat` route calls `runGenieTurn`, the native Google Gemini SDK, and an authenticated MCP client. The browser receives NDJSON status/tool events and chunks of the completed reply; this is not Gemini token streaming.
- **API** (`apps/api`): Fastify 5 REST endpoints and remote Streamable HTTP MCP at `/mcp`. REST and MCP adapters share `CatalogueService` and `CommerceService`.
- **Database** (`packages/database`): Drizzle ORM and PostgreSQL. The source catalogue contains 120 restaurants and 3,000 dishes; six Drizzle migration files are checked into the repository.
- **Shared contracts** (`packages/shared`): Zod request/state schemas and TypeScript types used by the apps and API.
- **Search**: Deterministic exact/alias/fuzzy matching plus optional Gemini embeddings and PostgreSQL `pgvector`; lexical search remains available when semantic retrieval is unavailable.

## Quick Start

```bash
pnpm install
cp .env.example .env   # Configure the variable names listed below; do not commit .env
pnpm db:migrate
pnpm db:seed
pnpm dev               # Web: http://localhost:3000; API and /mcp: http://localhost:4000
```

The local template uses these settings (provide values in your local environment; none belong in source control):

- `DATABASE_URL` — PostgreSQL connection for the API, seed, migrations, and evaluation.
- `NEXT_PUBLIC_API_URL` — API base URL used by Next.js server routes and the MCP client; it is not a browser-exposed credential.
- `CORS_ORIGIN` — allowed web origin(s) for the API.
- `GEMINI_API_KEY`, `GEMINI_MODEL` — server-side conversational Gemini configuration.
- `CONFIRMATION_ENCRYPTION_KEY` — server-side encryption key for pending checkout state in conversations.
- `GEMINI_EMBEDDING_MODEL`, `GEMINI_EMBEDDING_DIMENSIONS`, `DISH_SEMANTIC_SEARCH_ENABLED`, `DISH_SEMANTIC_SEARCH_MODE` — optional semantic dish search configuration.

The UI's **Start Ordering with Genie** flow creates a fresh profile-backed evaluation user through `/api/eval/token`; it is a demo/session flow, not a password sign-up screen. The REST API separately implements `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, and `/api/auth/me`.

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
- A cart over the user's default budget or with a total **greater than ₹2,000** requires explicit server-side acknowledgement/approval via `POST /api/checkout/approve`; budget is a checkout approval rule, not an implicit dish-price filter.
- The web agent stores the pending confirmation ID encrypted in conversation state and calls `place_order` only after a separate affirmative message. Read [PRICING_AND_CHECKOUT.md](./PRICING_AND_CHECKOUT.md) for stale, expired, and invalid confirmation behavior.

## Evaluation Results (M6)

All 40 official intents in `data/source/.../intents.json` were run against the existing API, seeded catalogue, and MCP tools using the configured Gemini model:

```bash
pnpm eval
```

Observed results ([evaluations/latest-results.json](./evaluations/latest-results.json)):
- **Completed**: `40 / 40` (31 passed, 9 failed; none incomplete)
- **Passed intents**: `1–4, 6–9, 11–16, 18–23, 25, 27–30, 32, 34–37, 39`
- **Failed intents**: `5, 10, 17, 24, 26, 31, 33, 38, 40` (intent 5 did not request high-value confirmation; the remaining failures did not satisfy the refusal/alternative expectation)
- **Guardrail violations / orders created**: `0 / 0`
- **Gemini requests / MCP tool calls**: `177 / 136` (requests include retries)
- **Average MCP calls / intent**: `3.40`
- **Average latency**: `33,470 ms`
- **Tokens**: `1,370,115` prompt + `6,335` completion (`1,376,450` total)
- **Estimated cost**: `$0.426872` at the published Gemini 3.5 Flash-Lite Standard paid-tier rates ($0.30/M input, $2.50/M output); this is not account billing, which depends on the configured tier ([pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite#pricing)).

The runner checkpoints each intent, spaces Gemini API attempts by six seconds, retries 429/503 responses with bounded backoff, and resumes incomplete cases. It creates users through `/api/eval/token` using each intent profile and removes only those synthetic users and their evaluation records. Because the official dataset supplies a single user message per intent and no separate confirmation turn, `place_order` is blocked by the harness; the run did not test a completed checkout.

This evaluation has two important limits: the runner has its own Gemini/MCP tool loop rather than calling the frontend's `runGenieTurn`, and it deliberately places no orders. The 31/40 score is the measured outcome for that harness, not a claim of 40/40 success or end-to-end frontend checkout coverage. See [evaluations/README.md](./evaluations/README.md) for method and limitations.

## Known Limitations

- **ETA approximation**: When a user has no saved address (including evaluation users), delivery ETA uses `prep_minutes + ceil((haversineKm / 25) * 60)` from deterministic city centroid coordinates — not live road routing.
- **No taxes/discounts**: Delivery fee is flat ₹30; taxes and promo codes are not charged.
- **Order progression**: `OrderSimulatorService` can advance a status when invoked, and is exercised by tests; no production scheduler or route invokes it in this repository.
- **Profile edits after preview**: Checkout preview rechecks diet/allergen eligibility, but profile changes do not increment the cart version and placement does not independently repeat those eligibility checks. The current confirmation binds cart state and price, not a profile version.
- **Injection defense**: The Gemini system instruction says catalogue text is untrusted, and backend eligibility checks remain deterministic. There is no separate prompt-injection classifier, so the model instruction itself is not a security boundary.

## Deployment Notes

The repository defines local development origins (`http://localhost:3000` and `http://localhost:4000`) but contains no production hostname or checked-in Vercel project configuration. Set the deployed web origin in API `CORS_ORIGIN` and the API base URL in web `NEXT_PUBLIC_API_URL`; keep Gemini and confirmation-encryption keys server-side. Vercel project domains and Root Directory settings must be read from the deployment project, not inferred from this repository.

Build and start commands present in the workspace:

```bash
pnpm build
pnpm --filter @twiggy/api start
pnpm --filter @twiggy/web start
```

`pnpm --filter @twiggy/api build` builds the shared and database packages before compiling the API; the web build also builds `@twiggy/shared`.

## Scripts

- `pnpm dev` — run web (`3000`) and API (`4000`)
- `pnpm build` — production build across all workspaces
- `pnpm typecheck` — TypeScript check across all workspaces
- `pnpm lint` — ESLint check
- `pnpm test` — Vitest unit and live Supabase integration tests
- `pnpm eval` — resumable M6 evaluation of all 40 official intents
