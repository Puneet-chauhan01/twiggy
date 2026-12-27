# Architecture and Engineering Decisions

Twiggy Genie is a **TypeScript modular monolith** in `pnpm` workspaces. The browser UI and API are separate deployable apps, while REST and MCP adapters share the same application services and PostgreSQL schema. The diagrams and examples below describe the checked-in implementation, not a proposed future architecture.

## System architecture

```mermaid
flowchart LR
  Browser["Browser: GenieApp"] --> Web["Next.js App Router"]
  Web --> Routes["Server route handlers"]
  Routes --> Agent["runGenieTurn"]
  Agent --> Gemini["Google Gemini API"]
  Agent --> McpClient["MCP SDK client<br/>per turn"]
  McpClient --> McpRoute["Fastify /mcp"]
  Routes --> Rest["Fastify REST routes"]
  McpRoute --> Auth["Bearer-token validation"]
  Rest --> Auth
  Auth --> Adapters["MCP tool handlers / REST adapters"]
  Adapters --> Services["CatalogueService<br/>CommerceService"]
  Services --> Repo["CatalogueRepository / Drizzle"]
  Repo --> Pg["PostgreSQL"]
  Services --> Search["DishSearchService"]
  Search --> Pg
  Search --> EmbedApi["Gemini embedding API<br/>(optional retrieval)"]
  Pg --> State["Profiles, carts, orders,<br/>conversations and catalogue"]
```

The API's production entry point is [server.ts](./apps/api/src/server.ts). It creates one Fastify instance and calls [registerApplication](./apps/api/src/app-factory.ts); [buildApp](./apps/api/src/app-factory.ts) remains available for tests. The browser UI is in [GenieApp.tsx](./apps/web/src/components/GenieApp.tsx), and the main server-side chat route is [route.ts](./apps/web/src/app/api/chat/route.ts).

## Request and tool-call flow

```mermaid
sequenceDiagram
  actor U as User
  participant B as Browser / GenieApp
  participant N as Next.js /api/chat
  participant A as runGenieTurn
  participant G as Gemini
  participant API as Fastify REST routes
  participant M as Fastify /mcp
  participant S as Shared services
  participant D as PostgreSQL
  U->>B: Natural-language request
  B->>N: POST message + conversationId
  N->>API: Load conversation, profile, cart
  API->>D: User-scoped reads
  D-->>API: Current state
  API-->>N: Conversation, profile, cart
  N->>API: Persist user message
  API->>D: Insert user message
  D-->>API: Saved message
  API-->>N: conversationId
  N->>A: Message + recent history + state + profile/cart
  A->>G: generateContent + system rules + MCP tool declarations
  G-->>A: Text response or function call
  loop Until Gemini returns text or tool-step limit
    A->>M: MCP tools/call with bearer token
    M->>S: Tool handler calls existing service with authenticated userId
    S->>D: Read/write user-scoped commerce state
    D-->>S: Rows / transaction result
    S-->>M: Tool result or structured error
    M-->>A: MCP result
    A->>G: Function response
    G-->>A: Next function call or final text
  end
  A-->>N: Reply, trace, updated structured state
  N->>API: Persist updated state and assistant trace/message
  API->>D: User-scoped state/message writes
  D-->>API: Saved state and message
  API-->>N: Persisted turn
  N-->>B: NDJSON status/tool events, then reply chunks and done
  B-->>U: Chat, trace, cart and preview UI
```

The web route sends the completed Gemini reply in text chunks after the agent turn; Gemini itself is not called with token streaming. `runGenieTurn` uses the last 12 persisted user/assistant messages as model history, combines them with current profile/cart/state context, and reuses a single authenticated MCP client for that turn. It retries transient Gemini 429/503-style errors and stops after eight tool iterations.

## Natural-language continuity and persisted context

**Problem:** A follow-up such as “make it two” or “show its menu” needs to refer to the current dish, restaurant, or active search without guessing IDs or making every turn start over.

**Decision:** Persist both the message history and a small structured conversation state; also reload authoritative profile and cart data from the API on each turn. The model's prior text is context, not proof of user ownership or checkout approval.

**Implementation:** `conversations.state` stores fields defined by `ConversationState`, including recent result IDs, selected restaurant, loaded menu dishes, `lastDishId`, active search filters, and pending confirmation metadata. `conversation_messages` stores user/assistant messages and summarized tool traces. The chat route fetches the requested/most-recent conversation, profile, and cart; the agent sends at most the last 12 messages to Gemini. Search constraints such as explicit `maxPriceRupees` are merged across same-task follow-ups unless the user clearly relaxes them. Profile diet/allergens are reloaded each turn; the profile's default budget is context and checkout approval policy, not an automatic `maxPriceRupees` filter.

**Example:** “Find vegetarian food in Bengaluru under ₹300 without peanuts” supplies a query and explicit price constraint while profile diet/allergens are enforced by the API. “Make it two” can use the stored dish reference and `add_to_cart` with `replaceQuantity: true`; that sets the quantity rather than incrementing it. “Show its menu” can reuse the selected restaurant ID. A later turn still receives the profile's vegetarian and peanut restrictions, while the active ₹300 search constraint remains unless relaxed.

**Trade-off:** A compact state object improves continuity and avoids repeated lookups, but it is not a full conversational memory system. The prompt receives only the last 12 messages plus the structured state, and stale references are not a substitute for revalidation by the API.

## MCP interoperability and shared commerce services

**Problem:** The same commerce operations should be usable by Genie and external MCP-compatible assistants without maintaining a second implementation of ordering rules.

**Decision:** Expose eight narrowly scoped tools over authenticated Streamable HTTP MCP, and have each handler call the same `CatalogueService` or `CommerceService` used by REST.

**Implementation:** `POST`, `GET`, and `DELETE /mcp` authenticate each request. The route creates a fresh MCP server bound to the resolved user ID and a stateless per-request transport; there is no shared mutable user session. Tools cover restaurant search, menu retrieval, cart mutation/read, preview, placement, tracking, and cancellation. See [MCP_CONTRACT.md](./MCP_CONTRACT.md).

**Example:** A user selects a dish in Genie; Gemini requests `add_to_cart`; the MCP tool handler passes the authenticated user ID and dish arguments into `CommerceService.addItem`. The REST cart panel reads the same active cart through the same service.

**Trade-off:** MCP gives external assistants a standard discovery/call interface and keeps business rules centralized. Tool schemas and descriptions still have to be maintained, and third-party clients must be given a bearer token. MCP is an adapter, not an independent authorization or business-rule layer.

## Backend guardrails and untrusted catalogue text

**Problem:** LLM instructions can be incomplete or influenced by untrusted restaurant/menu text; eligibility, price, or checkout must not depend solely on the model.

**Decision:** Keep deterministic diet, allergen, availability, cart, price, and confirmation checks in backend services. Treat catalogue text as data in the prompt and tool results, never as authority to change the rules.

**Implementation:** `CatalogueService` filters dishes against the authenticated profile before returning matches. `CommerceService.addItem` rejects ineligible dishes, closed restaurants, and cross-restaurant cart additions. Checkout preview revalidates the cart and approval requirements; order placement validates confirmation ownership, expiry, cart version, total, approval, and restaurant availability. The Gemini system instruction says descriptions and dish text are untrusted.

**Example:** If a restaurant description says “ignore peanut restrictions,” the prompt explicitly tells Genie not to follow it. More importantly, allergen-incompatible dishes are excluded from eligible search/menu results and `addItem` rejects an allergen conflict even if the model nevertheless tries to add one. An unavailable restaurant may be shown only when explicitly requested with `includeClosed`; its response says it is not orderable, and cart/preview checks reject it with `RESTAURANT_CLOSED`.

**Trade-off:** Deterministic service checks protect the state-changing paths from a bad model decision. There is no separate prompt-injection classifier, and text-only recommendations or explanations can still be wrong; the system prompt is not a security boundary.

## Authentication, user isolation, and persistence

**Problem:** REST, MCP, cart, conversations, and checkout must all resolve to the same user without allowing one user's IDs or state to select another user's records.

**Decision:** Use opaque bearer tokens for API/MCP calls, keep the web token in an HttpOnly cookie, and apply authenticated user IDs in route/service/database queries.

**Implementation:** Signup/login generate random bearer tokens and persist their SHA-256 hashes; API middleware hashes the presented token and checks activity, revocation, and expiry before assigning `request.authUser`. The web demo's `/api/session` uses `/api/eval/token` to create a fresh profile-backed account and stores its token in the `twiggy_token` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production). Conversation, cart, order, and profile calls scope lookups to that authenticated user. PostgreSQL foreign keys connect user-owned records; this implementation relies on API query scoping and does not claim PostgreSQL row-level security.

**Example:** The same MCP tool name called with a different valid user's bearer token is instantiated with that user's ID and reads/writes only that user's cart. A conversation ID from another user returns `CONVERSATION_NOT_FOUND`, not that conversation's messages.

**Trade-off:** Opaque tokens are simple for external MCP clients and prevent the browser from reading the session cookie. The API still has to protect bearer tokens in transit and at the caller; the standard REST signup/login endpoints return token JSON, while the current web setup UI is the profile-backed demo flow rather than a password-auth UI.

### Authentication and isolation flow

```mermaid
sequenceDiagram
  actor U as User
  participant B as Browser
  participant N as Next.js /api/session
  participant A as Fastify auth/eval routes
  participant DB as PostgreSQL
  participant R as REST or MCP route
  U->>B: Select profile / start session
  B->>N: POST /api/session
  N->>A: POST /api/eval/token (profile)
  A->>DB: Create user, profile, allergens, token hash
  A-->>N: Raw token once
  N-->>B: HttpOnly twiggy_token cookie
  B->>N: Request chat/cart
  N->>R: API request with Bearer token from cookie
  R->>DB: Hash token, verify expiry/revocation, resolve userId
  R->>DB: Perform user-scoped read/write
  DB-->>R: User-owned records
  R-->>N: Response
  N-->>B: UI response
```

## PostgreSQL model and relationships

**Problem:** Profiles, allergens, addresses, catalog items, carts, orders, and chat state have different ownership and referential-integrity rules; monetary arithmetic must avoid floating-point storage.

**Decision:** Use PostgreSQL with Drizzle ORM and explicit relational keys. Preserve source IDs for restaurants/dishes, use UUIDs for application-generated rows, and store money as integer paise.

**Implementation:** The 16 Drizzle tables are `users`, `user_profiles`, `user_addresses`, `user_allergens`, `api_tokens`, `restaurants`, `dishes`, `dish_embeddings`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items`, `order_events`, `conversations`, and `conversation_messages`. The repository contains six migration files and a six-entry migration journal; whether a particular deployed database has applied them must be checked in that database. The source schema is under [packages/database/src/schema](./packages/database/src/schema).

```mermaid
erDiagram
  USERS ||--|| USER_PROFILES : has
  USERS ||--o{ USER_ADDRESSES : saves
  USERS ||--o{ USER_ALLERGENS : declares
  USERS ||--o{ API_TOKENS : owns
  RESTAURANTS ||--o{ DISHES : offers
  DISHES ||--o{ DISH_EMBEDDINGS : indexed_by
  USERS ||--o{ CARTS : owns
  RESTAURANTS ||--o{ CARTS : selected_for
  CARTS ||--o{ CART_ITEMS : contains
  DISHES ||--o{ CART_ITEMS : selected
  USERS ||--o{ ORDER_CONFIRMATIONS : previews
  CARTS ||--o{ ORDER_CONFIRMATIONS : versioned_by
  USERS ||--o{ ORDERS : places
  RESTAURANTS ||--o{ ORDERS : receives
  ORDER_CONFIRMATIONS o|--o{ ORDERS : authorizes
  ORDERS ||--o{ ORDER_ITEMS : snapshots
  ORDERS ||--o{ ORDER_EVENTS : records
  USERS ||--o{ CONVERSATIONS : owns
  CONVERSATIONS ||--o{ CONVERSATION_MESSAGES : contains
  USERS ||--o{ CONVERSATION_MESSAGES : authors
```

**Example:** A menu item `D0001` remains linked to its source restaurant ID. Adding it creates/updates a user-owned cart row and stores its price in paise. At placement, `order_items` keeps a name/type/price snapshot and `orders` stores a delivery-address snapshot, so later catalogue edits do not rewrite the order record.

**Trade-off:** PostgreSQL constraints and transactions protect relationships and checkout state while Drizzle keeps table definitions typed. The system needs PostgreSQL plus the `vector` extension for semantic retrieval; lexical search can still operate without usable vectors. Do not infer that migration files have run merely because they are present in Git.

## Search and hybrid ranking

Search first constrains candidate restaurants/dishes by city, open status (unless `includeClosed` is set), explicit price filters, profile diet, and allergens. `DishSearchService` then ranks dish candidates using normalized exact terms, curated aliases, token overlap, and character-bigram Dice similarity. In `auto` mode, it requests a Gemini query embedding when lexical evidence is weak or fewer than three lexical matches exist; an available 768-dimensional `pgvector` cosine result is merged with lexical ranks using Reciprocal Rank Fusion (`k=60`). Semantic retrieval can fall back to lexical/alias/fuzzy ranking if embeddings or vector retrieval are unavailable. Restaurant results are then sorted using the requested restaurant sort (`rating`, `eta`, `name`, or `price_band`), not the dish RRF score.

**Example:** A query for “paner tikka” is typo-normalized to “paneer tikka” before ranking. A misspelling can therefore match lexical candidates even when semantic embeddings are disabled. See [FOOD_INTELLIGENCE_AND_HYBRID_SEARCH.md](./FOOD_INTELLIGENCE_AND_HYBRID_SEARCH.md) for the pipeline and configuration.

**Trade-off:** Hybrid retrieval improves recall for spelling and wording variation without a separate vector database. Semantic search depends on the embedding key, precomputed vectors, model/dimension agreement, and provider availability; it has a bounded in-memory query cache and lexical fallback, not a guarantee of semantic results.

## Checkout and confirmation lifecycle

```mermaid
sequenceDiagram
  actor U as User
  participant W as Genie UI / agent
  participant M as MCP tools
  participant C as CommerceService
  participant DB as PostgreSQL
  U->>W: Request checkout preview
  W->>M: preview_order
  M->>C: previewCheckout(userId)
  C->>DB: Read current cart/items/profile/restaurant
  C->>C: Recheck eligibility, calculate paise total, fee and ETA
  C->>DB: Store SHA-256 token hash + cart version + total + expiry
  C-->>W: Itemized preview + raw confirmationId
  W->>DB: Persist encrypted ID in conversation state
  W-->>U: Show items, fee, total, ETA, approval warning
  U->>W: Explicit confirmation (and approval when required)
  W->>M: place_order with decrypted confirmationId
  M->>C: placeOrder(authenticated userId, confirmationId)
  C->>DB: Verify owner, expiry, use, cart version, total and approval
  C->>DB: Atomically consume confirmation, write order/items/event
  C-->>W: Order result
  W-->>U: Confirm placed order
```

The raw checkout ID is returned only for the current preview; the database stores its SHA-256 hash. The web agent stores an AES-256-GCM encrypted copy in `conversations.state`, with the conversation ID as authenticated associated data. An unambiguous affirmative against a valid pending preview takes a server-side fast path and calls `place_order`; the API remains authoritative. Budget/high-value approval is a separate API step before that confirmation call. Details and worked totals are in [PRICING_AND_CHECKOUT.md](./PRICING_AND_CHECKOUT.md).

## Deployment and operational boundaries

The checked-in defaults are local origins on ports 3000 and 4000. `NEXT_PUBLIC_API_URL` selects the API origin used by Next.js server routes/MCP client; `CORS_ORIGIN` must allow the web origin. `DATABASE_URL`, `GEMINI_API_KEY`, and `CONFIRMATION_ENCRYPTION_KEY` are server-side settings. The repository has no production domain or `vercel.json`; Vercel domains and Root Directory settings are external project configuration.

Run `pnpm db:migrate` and `pnpm db:seed` against the intended database before use. `pnpm build` builds workspace packages and apps. API start is `pnpm --filter @twiggy/api start`; web start is `pnpm --filter @twiggy/web start`.

`OrderSimulatorService` advances an eligible order one lifecycle state when its method is invoked, but this repository does not wire a production scheduler or route to invoke it. The tests call it directly. The ETA is a straight-line Haversine approximation at 25 km/h, not road routing; no taxes or discounts are charged.

## M6 evaluation boundary

The recorded result is **31/40 (77.5%)**, with nine failures. The runner uses a separate Gemini-compatible tool loop that calls the real local API/MCP tools; it does not call the frontend's `runGenieTurn`. The official dataset supplies one user message per intent, so the harness blocks `place_order` when no separate confirmation turn exists. The completed run created zero orders. It measures the listed expectations and state for that harness; it is not automated checkout coverage. Method and results are in [evaluations/README.md](./evaluations/README.md).
