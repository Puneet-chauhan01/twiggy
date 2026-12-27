# Tasks — Prioritized by Hackathon Scope

## Completed (Verified)
- [x] Monorepo foundation (`pnpm` workspaces, TS, ESLint, Prettier, Next.js, Fastify)
- [x] PostgreSQL schema (15 tables), 5 additive migrations applied to Supabase, seed verified (120 restaurants, 3,000 dishes, 0 orphans)
- [x] **M1**: Auth, profiles, default budget persistence (`default_budget_paise`), addresses, `POST /api/eval/token`
- [x] **M2**: Catalogue search, filters, Haversine ETA, menus, cart CRUD, checkout preview/approval, orders, simulator (`placed → accepted → preparing → out_for_delivery → delivered` + `cancelled`)
- [x] **M3**: Remote Streamable HTTP MCP server at `/mcp` with all 8 tools & strict per-user isolation
- [x] **M4/M5 (core)**: Genie Next.js web app, Groq `openai/gpt-oss-120b` tool-calling loop, NDJSON streaming, visible tool trace, live cart, `conversations.state` JSONB entity continuity, empty-string & `addressId: "default"` fixes

- [x] **M6**: Reproducible evaluation script (`pnpm eval -- --limit=25`) executed on 25 `intents.json` cases with results documented in `README.md`

## Remaining Priority Order
1. [ ] **Deployment**: Deploy API + Web app, verify live links, and verify `/mcp` in MCP Inspector.
2. [ ] **M4 Test Coverage**: Add automated mocked-LLM multi-turn tests (`"make it two"`, `"swap for less spicy"`).
3. [ ] **Good-to-have / Bonus** (only after live link verification): G2 preference memory, G3 live order tracking push, voice/Hinglish/group ordering.
