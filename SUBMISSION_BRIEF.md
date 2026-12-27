# Twiggy Genie — Submission Brief

## Product and system

Twiggy Genie is a chat-first food-ordering platform for six Indian cities. The browser UI is a Next.js 15 app; its server-side Genie agent uses Google's native Gemini SDK and calls an authenticated Fastify API through remote Streamable HTTP MCP. PostgreSQL and Drizzle persist profiles, allergens, addresses, carts, confirmations, orders, and conversations. The seeded source catalogue contains 120 restaurants and 3,000 dishes.

The eight MCP tools separate search, menu retrieval, cart operations, checkout preview, order placement, tracking, and cancellation. REST and MCP adapters share `CatalogueService` and `CommerceService`, so eligibility and checkout rules are not duplicated in the LLM integration. For design rationale, diagrams, and implementation details, see [ARCHITECTURE.md](./ARCHITECTURE.md), [MCP_CONTRACT.md](./MCP_CONTRACT.md), [PRICING_AND_CHECKOUT.md](./PRICING_AND_CHECKOUT.md), and [FOOD_INTELLIGENCE_AND_HYBRID_SEARCH.md](./FOOD_INTELLIGENCE_AND_HYBRID_SEARCH.md).

## Engineering choices and boundaries

- **MCP interoperability:** Expose the same user-scoped application services to external MCP-compatible clients and the built-in Genie.
- **Deterministic guardrails:** Backend code checks diet, allergens, restaurant availability, cart ownership, prices, budget/high-value acknowledgements, and confirmation freshness; model instructions alone are not authorization.
- **Explicit checkout:** The server creates a short-lived confirmation bound to user/cart/version/total, stores only its hash, and requires a separate affirmative action before placement. Over-budget or >₹2,000 checkout also requires the dedicated approval action.
- **Persisted continuity:** Conversation messages and compact structured references are stored by user. The agent combines recent history with freshly loaded profile, cart, and conversation state.
- **Hybrid retrieval:** Candidate eligibility is filtered before lexical/alias/fuzzy ranking and optional pgvector semantic ranking. The runtime can fall back to lexical retrieval.

**Example:** For “vegetarian food in Bengaluru under ₹300 without peanuts,” the model can provide an explicit dish-price filter and search terms, while the API independently applies the user's diet and allergens. A later “make it two” can use the stored dish reference and exact quantity replacement. If checkout is previewed, the user sees the total and any required approval before confirming.

**Trade-off:** The system provides explainable backend checks and MCP interoperability without splitting into microservices or adding a separate vector database. Search ETA is a Haversine approximation, the order simulator is not automatically scheduled, and there is no production deployment hostname checked into this repository.

## M6 official evaluation

The full official 40-intent dataset completed: **31/40 passed (77.5%), 9 failed, 0 incomplete**. The report is [evaluations/latest-results.json](./evaluations/latest-results.json); resumable per-intent progress is [evaluations/m6-progress.json](./evaluations/m6-progress.json).

| Metric | Result |
| --- | ---: |
| Passed / failed / incomplete | 31 / 9 / 0 |
| Failed intent IDs | 5, 10, 17, 24, 26, 31, 33, 38, 40 |
| Guardrail violations / orders created | 0 / 0 |
| Gemini requests (including retries) / MCP calls | 177 / 136 |
| Average MCP calls / intent | 3.40 |
| Average latency | 33,470 ms |
| Input / output / total tokens | 1,370,115 / 6,335 / 1,376,450 |
| Standard paid-tier token-cost estimate | $0.426872 |

Intent 5 did not meet the runner's high-value confirmation check. Intents 10, 17, 24, 26, 31, 33, 38, and 40 did not match its refusal-or-alternative text check. The JSON has each intent's measured outcome and failure evidence.

**Evaluation limitations:** The runner has its own Gemini-compatible tool-calling loop and calls the existing API/MCP tools; it does not call the frontend's `runGenieTurn`. Each official case contributes one user message. Because there is no separate confirmation turn, the harness blocks `place_order`; the run created no orders. Thus these results are not automated checkout coverage and must not be read as 40/40 success. The runner spaces requests by six seconds, retries 429/503 responses with bounded backoff, persists checkpoints, and cleans up only its synthetic evaluation users/records.

The cost is a standard paid-tier estimate using published Gemini 3.5 Flash-Lite rates ($0.30 per million input tokens and $2.50 per million output tokens); it is not the account's billed cost because the billing tier is unavailable to the runner. See [official pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite#pricing).

## Reproduction and deployment configuration

With the project's `DATABASE_URL`, `GEMINI_API_KEY`, and `GEMINI_MODEL` configured in the local or deployment environment:

```bash
pnpm --filter @twiggy/api build
pnpm eval
```

The runner does not create extra user turns or orders. The repository documents local web/API origins only; no Vercel production URL or project Root Directory setting is checked in. `NEXT_PUBLIC_API_URL` selects the backend origin used by Next.js, and API `CORS_ORIGIN` must allow the deployed web origin. Keep API keys and `CONFIRMATION_ENCRYPTION_KEY` server-side.
