# Twiggy Genie — Milestone 1: Conversation Intelligence Audit

> Read-only audit performed on **2026-12-26**. No application code, schemas, migrations, or DB records were modified.
> Note: The active LLM provider in code (`apps/web/src/lib/genie-agent.ts`) is **Groq OpenAI-compatible Chat Completions** (`LLM_MODEL=openai/gpt-oss-120b`), not Gemini.

## 1. Current Architecture & Request Flow

```text
Browser (GenieApp.tsx)
  → POST /api/chat (Next.js App Router, HttpOnly cookie `twiggy_token`)
    → GET /api/conversations/current (Fastify) — loads all messages + `conversations.state`
    → [unawaited] POST /api/conversations/messages — saves user message
    → runGenieTurn() (apps/web/src/lib/genie-agent.ts)
      → listTwiggyMcpTools(token) → Fastify /mcp (new StreamableHTTP connection)
      → Groq POST /chat/completions (system prompt + [Conversation State] + last 12 messages + user msg + 8 MCP tools)
      → Sequential loop (max 8 iterations):
        → callTwiggyMcpTool(token, name, normalizedArgs) → Fastify /mcp (new StreamableHTTP connection per call)
        → Updates in-memory `nextState` on successful tool results
    → [unawaited] PATCH /api/conversations/state — persists `updatedState`
    → [unawaited] POST /api/conversations/messages — saves assistant message + toolCalls
    → NDJSON stream (`status`, `tool`, `delta`, `done`, `error`) back to browser
```

## 2. Existing Database Persistence

Tables in `packages/database/src/schema/conversations.ts`:
- **`conversations`**: `id` (uuid PK), `user_id` (uuid FK → `users.id` ON DELETE CASCADE), `title` (text), `state` (jsonb NOT NULL default `{}`), `created_at`, `updated_at`. Index: `(user_id, updated_at)`.
- **`conversation_messages`**: `id` (uuid PK), `conversation_id` (uuid FK → `conversations.id` ON DELETE CASCADE), `user_id` (uuid FK → `users.id` ON DELETE CASCADE), `role` (`"user" | "assistant"`), `content` (text), `tool_calls` (jsonb NOT NULL default `[]`), `created_at`. Indexes: `(conversation_id, created_at)`, `(user_id)`.

Ownership & isolation:
- Every query in `apps/api/src/routes/conversations.ts` filters by `eq(table.userId, request.authUser!.id)`.
- Cross-user conversation reads/writes cannot access another user's records.
- Carts (`carts.user_id`) remain user-scoped, not conversation-scoped.

## 3. Current `ConversationState` Structure (`packages/shared/src/conversations.ts`)

```ts
{
  currentCity?: string | null;
  lastSearchResults?: { id, name, city?, cuisine?, rating?, minDishPriceRupees? }[]; // max 20 schema, 10 saved
  selectedRestaurantId?: string | null;
  selectedRestaurantName?: string | null;
  loadedMenuRestaurantId?: string | null;
  loadedMenuDishes?: { id, name, priceRupees?, vegType?, spiceLevel? }[]; // max 50 schema, 25 saved (15 injected)
  lastDishId?: string | null;
  lastDishName?: string | null;
  pendingConfirmationId?: string | null;
  updatedAt?: string;
}
```

## 4. How Context Is Assembled for the LLM

1. **System prompt** (`SYSTEM_PROMPT`) with 8 rules (including untrusted-data warning, state reuse, `replaceQuantity` / `clearExistingCart`, checkout confirmation).
2. **`[Conversation State]` block** (`formatStateBlock`): injects `currentCity`, `selectedRestaurantId/Name`, ordered `lastSearchResults`, up to 15 `loadedMenuDishes`, and `lastDishId/Name`.
3. **Pending confirmation note**: if `pendingConfirmationId ?? state?.pendingConfirmationId` is set, appends `[Server context: there is an active checkout confirmationId=...]`.
4. **History**: `history.slice(-12)` (last 12 text messages only; tool-call payloads are not replayed).
5. **Missing context**: Authenticated **user profile** (`diet`, `allergens`, `defaultCity`, `defaultBudgetRupees`) and **current cart** are **not** loaded or injected into the prompt.

## 5. New-Chat, Browser-Refresh & Reset Behaviour

- **Conversation creation**: Implicitly created on first `POST /api/conversations/messages` or `PATCH /api/conversations/state` if none exists.
- **Active conversation**: Always `SELECT ... WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1`.
- **Browser refresh**: `GenieApp.tsx` calls `GET /api/session`, `GET /api/cart`, and `GET /api/conversations` → restores message history and cart. Does **not** restore the `preview` approval card UI state.
- **New chat**: **Not implemented** (no `POST /api/conversations` route).
- **Reset Session** (`DELETE /api/session`): Only deletes the `twiggy_token` cookie; does **not** call Fastify `POST /api/auth/logout` to revoke the token or clear server-side state.

## 6. Pending-Confirmation Lifecycle

- Created by `preview_order` → `order_confirmations` stores only **SHA-256 `token_hash`**, bound to `user_id`, `cart_id`, `cart_version`, `total_paise`, `expires_at` (5 min), `consumed_at`, `requires_budget_ack`, `requires_high_value_approval`, `approved_at`.
- Raw `confirmationId` (`cfm_...`) is currently also saved in `conversations.state.pendingConfirmationId` (plaintext JSONB) and returned to the browser.
- Cleared from `conversations.state` on successful `add_to_cart` or `place_order`, **not** cleared on `clearCart` (REST), expiry, or `MAX_TOOL_ITERATIONS`.
- Authoritative security checks (ownership, expiry, cart version, approval flags, single-use atomic `consumed_at IS NULL`) remain enforced in `CommerceService.placeOrder`.

## 7. Per-Turn MCP & LLM Call Breakdown (Expected Flow)

Each MCP call currently opens a fresh `StreamableHTTPClientTransport` connection (`listTools` = 1 connection + `callTool` = 1 connection each).

| Turn | User Message | Expected MCP Tools | MCP Calls | LLM Requests | Context Gap |
| --- | --- | --- | --- | --- | --- |
| A | "Find spicy paneer dishes in Bengaluru." | `search_restaurants` (and optionally `get_menu`) | 1–2 (+1 `listTools`) | 2–3 | `lastSearchQuery` & filters not saved in state |
| B | "Show me the first one." | `get_menu` (using `lastSearchResults[0].id`) | 1 (+1 `listTools`) | 2 | Works if search results persisted before next turn |
| C | "Make it two." | `add_to_cart` (`replaceQuantity: true`, `lastDishId`) | 1 (+1 `listTools`) | 2 | No redundant search if `lastDishId` persisted |
| D | "Anything cheaper?" | `get_menu` (with `maxPriceRupees`) or `search_restaurants` | 1 (+1 `listTools`) | 2 | No `lastSearchFilters` / `lastSearchQuery` |
| E | "Try another restaurant." | `get_menu` (next from `lastSearchResults`) or `search_restaurants` | 1 (+1 `listTools`) | 2 | Works via `lastSearchResults` |
| F | "Show my cart." | `view_cart` | 1 (+1 `listTools`) | 2 | Cart not pre-injected (1 MCP call required) |
| G | "Yes." | `place_order` (using `pendingConfirmationId`) | 1 (+1 `listTools`) | 2 | Fails if `pendingConfirmationId` expired or raced |

## 8. Verified Gaps & Recommended Corrections

1. **Unawaited persistence race (`apps/web/src/app/api/chat/route.ts`)**: `POST /api/conversations/messages` (user & assistant) and `PATCH /api/conversations/state` are all fire-and-forget (`void fetch(...)`). On Turn 1, both endpoints can race and create **duplicate conversations**; on fast follow-ups, the next turn can read stale history/state. **Fix**: `await` persistence sequentially (or pass `conversationId` from the user-message write into the state patch and assistant-message write).
2. **`MAX_TOOL_ITERATIONS` drops `updatedState` (`genie-agent.ts` lines 411–417)**: Return `updatedState: nextState` even on step-limit exit.
3. **Missing profile & cart context**: Inject a compact read-only summary of `diet`, `allergens`, `defaultCity`, `defaultBudgetRupees` (from `GET /api/profile`) into the system prompt so the LLM respects user profile from turn 1.
4. **Plaintext `pendingConfirmationId` in `conversations.state`**: Store `{ id, expiresAt, cartVersion }` only if needed for UX, or clear it automatically when `expiresAt < now`. Stop prioritizing browser-supplied `pendingConfirmationId` over trusted server state.
5. **No `POST /api/conversations` (new chat) and `DELETE /api/session` does not revoke token**: Wire `DELETE /api/session` to call `POST /api/auth/logout`.
6. **Per-call MCP connection overhead (`mcp-client.ts`)**: Reuse a single client connection per `runGenieTurn` instead of reconnecting for `listTools` + each `callTool`.

## 10. Implemented Fixes (Milestone 1 Implementation)

- **Sequential persistence (`apps/web/src/app/api/chat/route.ts`)**: Awaits saving user message first to lock `conversationId`, then awaits `PATCH /api/conversations/state` and assistant message save before emitting `done`. Persistence failures surface explicit errors.
- **Explicit conversation lifecycle (`apps/api/src/routes/conversations.ts`, `apps/web/src/app/api/conversations/route.ts`, `GenieApp.tsx`)**: Added `POST /api/conversations`, `?conversationId=` filtering on `GET /api/conversations/current`, `conversationId` scoping on `PATCH /api/conversations/state`, explicit `activeConversationId` tracking, and a **New Chat** button (cart & profile remain user-scoped).
- **Proper logout (`apps/web/src/app/api/session/route.ts`)**: `DELETE /api/session` now calls Fastify `POST /api/auth/logout` to revoke the token before clearing the `HttpOnly` cookie.
- **Profile & cart context (`apps/web/src/lib/genie-agent.ts`)**: Injects authoritative `[User Profile]` and `[Current Cart]` blocks fetched from Fastify REST on every turn.
- **Secure `pendingConfirmation` (`packages/shared/src/conversations.ts`, `genie-agent.ts`)**: Stores `{ id, expiresAt, cartVersion }` server-side, ignores browser-supplied `pendingConfirmationId`, checks expiry & cart version before prompt injection, clears on `add_to_cart`/`place_order`, invokes `place_order` directly on unambiguous user confirmation (`"yes"`, `"confirm"`, etc.), and preserves `updatedState` on `MAX_TOOL_ITERATIONS`.
- **Single MCP connection per turn (`apps/web/src/lib/mcp-client.ts`)**: Added `createMcpSession(token)` reused across `listTools()` and all `callTool()` calls in a turn, closed in `finally`.
- **Per-turn observability**: Structured `[genie-turn]` JSON log with `conversationId`, `provider`, `model`, `llmRequests`, `mcpCalls`, `toolsInvoked`, `latencyMs`, and `status` (zero secrets logged).
- **Encrypted pending confirmations (Milestone 1.1)**: `apps/web/src/lib/confirmation-crypto.ts` encrypts `confirmationId` with **AES-256-GCM** bound to `conversationId` AAD using server-only `CONFIRMATION_ENCRYPTION_KEY`. Fails closed on missing key, tampering, wrong conversation AAD, or expiry. Plaintext `pendingConfirmation.id` is never written for new records.



Only add contextual references (never catalogue dumps or authoritative cart totals):
```ts
{
  currentCity?: string | null;
  lastSearchQuery?: string | null;
  lastSearchFilters?: { cuisine?: string; vegOnly?: boolean; maxPriceRupees?: number; maxEtaMinutes?: number } | null;
  lastSearchResults?: CachedRestaurantRef[]; // ordered IDs + display metadata
  selectedRestaurantId?: string | null;
  selectedRestaurantName?: string | null;
  loadedMenuRestaurantId?: string | null;
  loadedMenuDishes?: CachedDishRef[];
  lastDishId?: string | null;
  lastDishName?: string | null;
  pendingClarification?: string | null;
  pendingConfirmation?: { confirmationId: string; expiresAt: string; cartVersion?: number } | null;
  updatedAt?: string;
}
```
