# Twiggy Genie — Architecture & Request Flow Diagrams

> Reflects only currently implemented components and verified call paths.

```mermaid
flowchart LR
  Browser["Genie Web UI (GenieApp.tsx)"] -->|"NDJSON Stream POST /api/chat"| NextChat["Next.js /api/chat (HttpOnly cookie)"]
  Browser -->|"GET /api/cart, POST /api/checkout/approve"| NextProxy["Next.js Auth Proxies"]
  NextChat -->|"History & State GET/PATCH"| FastifyConv["Fastify /api/conversations/*"]
  NextChat -->|"OpenAI-compatible Chat Completions"| Groq["Groq LLM (openai/gpt-oss-120b)"]
  NextChat -->|"Streamable HTTP + Bearer Token"| McpRoute["Fastify /mcp (Stateless)"]
  ExtMcp["External MCP Client (Claude / Cursor / Inspector)"] -->|"Streamable HTTP + Bearer Token"| McpRoute
  NextProxy -->|"Bearer Token"| RestRoutes["Fastify REST /api/*"]
  RestClient["Direct REST / Eval Client"] -->|"Bearer Token"| RestRoutes

  McpRoute --> Services["CatalogueService & CommerceService"]
  RestRoutes --> Services
  FastifyConv --> DB[("Supabase PostgreSQL (15 tables)")]
  Services --> Repo["CatalogueRepository & Drizzle"]
  Repo --> DB

  Sim["OrderSimulatorService"] -->|"placed -> accepted -> preparing -> out_for_delivery -> delivered"| DB
```
