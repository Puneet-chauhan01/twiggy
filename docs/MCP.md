# Twiggy Genie MCP Server (`/mcp`)

- **SDK**: `@modelcontextprotocol/sdk` `1.32.3`
- **Transport**: Streamable HTTP (stateless per-request, `POST` / `GET` / `DELETE /mcp`)
- **Authentication**: `Authorization: Bearer <token>` on every request (same token table & verification middleware as REST). Zero global mutable user state; no cross-user session sharing.

## Getting a Test Token

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

Returns `{"token":"twg_..."}`. Do **not** commit real tokens.

## Required Tools (8)

1. `search_restaurants` — Search open restaurants matching the user's diet, allergen, and budget constraints.
2. `get_menu` — Fetch a restaurant's menu filtered by hard diet/allergen rules with `allergenStatus` and `orderable`.
3. `add_to_cart` — Add a dish to the single-restaurant cart (enforces diet, allergen, closed-restaurant checks).
4. `view_cart` — View the active cart and server-calculated totals.
5. `preview_order` — Revalidate cart, compute totals/ETA, and issue a 5-minute opaque `confirmationId`.
6. `place_order` — Atomically place an order with a valid, unexpired, approved `confirmationId`. Cannot self-approve over-budget or > ₹2,000 orders; those require explicit approval via `POST /api/checkout/approve`.
7. `track_order` — Track a user-owned order and its lifecycle events.
8. `cancel_order` — Cancel a user-owned order in `placed` or `accepted` status.

## Prompt Injection & Safety

All catalogue text (names, descriptions) is returned as untrusted data. Diet, allergen, closed-restaurant, budget, high-value (> ₹2,000), and confirmation-id rules are enforced in backend services independently of the LLM.

## Connecting Clients

### MCP Inspector (Local)

```bash
npx @modelcontextprotocol/inspector
```

1. Select transport **Streamable HTTP**.
2. URL: `http://localhost:4000/mcp`
3. Header: `Authorization: Bearer <YOUR_TOKEN>`
4. Click **Connect** and list/invoke the 8 tools.

### Claude Desktop / Cursor Config Example

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:4000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```
