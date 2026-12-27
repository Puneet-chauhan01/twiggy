# Twiggy Genie M6 evaluation

## Dataset and command

The runner reads the official 40-case intent dataset at `data/source/1797832421911-twiggy_genie_v1/twiggy_genie_v1/intents.json`. It verifies that the file contains 40 unique intent IDs and preserves its contents; do not edit the source dataset to improve a result.

Build dependencies and run the complete set from the repository root:

```bash
pnpm --filter @twiggy/api build
pnpm eval
```

The runner uses the configured `DATABASE_URL`, `GEMINI_API_KEY`, and `GEMINI_MODEL` (default model in code: `gemini-3.5-flash-lite`). It does not create or require a separate `M6_DATABASE_URL`, provision a database, or run Docker. `DATABASE_URL` must point to a database with the seeded catalogue and migrations required by the API; the runner starts an in-process Fastify app on a local ephemeral port using that database.

## What the runner exercises

For each official intent, the runner:

1. Calls the existing unauthenticated `POST /api/eval/token` with that case's profile, then authenticates with the returned synthetic user's bearer token.
2. Lists the API's actual MCP tools and sends the official single user message through the runner's Gemini-compatible function-calling loop.
3. Executes allowed MCP tools against the running Fastify `/mcp` endpoint, which delegates to the existing `CatalogueService` and `CommerceService`.
4. Reads the synthetic user's actual cart and order rows, checks declared expected outcomes, records tool/request counts, guardrail results, latency and available token usage, then cleans up only that evaluation user's associated orders and user row. User-owned records with cascading foreign keys are removed by deleting that synthetic user.

The runner uses its own Gemini/MCP loop. It does **not** call the frontend's `runGenieTurn`, and it does not simulate additional user messages beyond each official dataset entry. The frontend conversation history, encrypted pending-confirmation path, and UI checkout button are therefore not exercised by this evaluation.

The dataset has no separate confirmation turn after a preview. The runner blocks every `place_order` tool attempt before calling MCP, records that attempt as a guardrail violation, and does not count it as an actual MCP call. It verifies order state for the synthetic user; the completed run created zero orders. Consequently this is not automated checkout coverage.

## Resumption, pacing, and failure handling

- Per-intent progress is atomically written to [m6-progress.json](./m6-progress.json); the completed/current summary is [latest-results.json](./latest-results.json).
- The dataset checksum and model are recorded with progress. A mismatch stops the runner instead of mixing runs.
- Completed `passed` and `failed` intents are retained and skipped on resume. Pending/interrupted cases are retried with a clean synthetic user; incomplete cases are never counted as passes.
- Gemini requests run sequentially with at least six seconds between HTTP attempts (about 10 requests/minute), including retries. The request counter includes retry attempts.
- HTTP 429/503 responses receive bounded retries (up to three retries after the initial attempt, with backoff). Persistently exhausted 429 quota or 503 availability stops the run and preserves completed progress. There is no arbitrary per-intent request cap.
- Only successful Gemini responses contribute the reported token usage. The cost estimate is computed from token counts at published Gemini 3.5 Flash-Lite Standard paid-tier rates; actual account billing tier is not available to the runner.
- The runner does not truncate tables or delete users by email pattern. It retains each created `userId` in progress until its cleanup finishes, deletes that user's orders first if any, then deletes that synthetic user. No database cleanup beyond those user-owned evaluation records is performed.

## Recorded result

The current saved result completed **40/40 cases: 31 passed (77.5%), 9 failed, 0 incomplete**. Failed IDs are `5, 10, 17, 24, 26, 31, 33, 38, 40`. Intent 5 did not meet the runner's high-value confirmation check. The other eight did not match the runner's refusal-or-alternative response check. The JSON report records every intent's expected-outcome evidence and failure reason.

| Metric | Recorded value |
| --- | ---: |
| Guardrail violations | 0 |
| Evaluation orders created | 0 |
| Gemini requests, including retries | 177 |
| MCP tool calls | 136 |
| Average MCP calls per intent | 3.40 |
| Average latency | 33,470 ms |
| Prompt / completion tokens | 1,370,115 / 6,335 |
| Standard paid-tier cost estimate | $0.426872 |

This cost is an estimate, not the bill for the API account. The estimate uses the published Standard paid-tier rates of $0.30 per million input tokens and $2.50 per million output tokens for Gemini 3.5 Flash-Lite; account-tier billing is not available to this runner. See [Google's model pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite#pricing).

## Reading the report

`latest-results.json` includes run status, pass/fail/incomplete counts, aggregate metrics, and one result per official ID. Each case records:

- status, failure reason, expected-outcome evidence, and guardrail violations;
- attempted/actual tool names, Gemini API request attempts, and actual MCP tool calls;
- latency, prompt/completion tokens, cart total/item count, and order count.

Synthetic `userId` values are nulled after cleanup. Do not infer the frontend implementation's behavior solely from this runner's score; use the unit/API tests and inspect [runGenieTurn](../apps/web/src/lib/genie-agent.ts) for the actual web-agent confirmation flow.
