# Food Intelligence and Hybrid Dish Search

The checked-in dish search combines deterministic string matching with an optional PostgreSQL `pgvector` retrieval layer. It stays behind the existing `CatalogueService` and does not add another MCP tool or a separate vector database.

## Design decision

**Problem:** A user may misspell a dish or use a common alias, while search still must exclude dishes that violate the user's diet, allergens, price limit, or requested restaurant availability.

**Decision:** Apply hard eligibility filters first, then rank only those candidates with lexical, curated-alias, fuzzy, and selectively semantic evidence. Keep lexical search usable without the embedding provider or vector rows.

**Implementation:** [CatalogueService](./apps/api/src/services/catalogue.service.ts) fetches restaurants/dishes for the requested city and filters dish candidates by profile diet, allergens, explicit price, and other supported filters. [DishSearchService](./apps/api/src/services/dish-search.service.ts) normalizes/ranks the remaining dish candidates. When configured, it embeds the query with Gemini and reads matching dish vectors from PostgreSQL's `extensions.vector(768)` using cosine distance. Lexical and vector ranks are merged with Reciprocal Rank Fusion (`k = 60`).

**Example:** “Find spicy vegetarian food in Bengaluru under ₹300 without peanuts” can become a restaurant query with `city=Bengaluru`, an explicit `maxPriceRupees=300`, and dish query text retaining “spicy.” The user's vegetarian profile and peanut allergen are hard filters before ranking. `maxPriceRupees` constrains individual dish prices; it is not the final cart budget or delivery-inclusive total.

**Trade-off:** Exact/alias/fuzzy matching is fast and deterministic, and semantic retrieval can improve recall for wording variation. Semantic results depend on the embedding API, matching model/dimension and stored vectors; fallback is lexical, not a guarantee of meaning-level understanding.

## Search pipeline

```mermaid
flowchart TD
  Q["User query and explicit filters"] --> F["CatalogueRepository filters city and restaurant availability"]
  F --> C["Dish candidates: explicit price + profile diet/allergens"]
  C --> N["normalizeFoodQuery"]
  N --> L["Exact, curated aliases, token overlap, Dice fuzzy"]
  L --> S{"Semantic mode: always,<br/>or auto with weak/few lexical matches?"}
  S -->|No| R["Lexical ranked dishes"]
  S -->|Yes| E["Gemini query embedding, if enabled/key/db available"]
  E --> V["Top vector matches among eligible dish IDs"]
  E -->|Unavailable| R
  V --> M["Reciprocal Rank Fusion (k=60)"]
  L --> M
  M --> O["Dish ranking per restaurant"]
  R --> O
  O --> Z["Restaurant results sorted by requested rating/ETA/name/price band"]
```

In `auto` mode, semantic retrieval is attempted when there is no strong lexical match (score at least 80) or fewer than three lexical matches. `always` requests semantic retrieval for nonempty queries. `GEMINI_API_KEY` and a database connection are needed for query embeddings; the default semantic model is `gemini-embedding-2`, with 768 dimensions. The query vector cache is process-local and capped at 200 entries.

## Lexical normalization and ranking

[food-normalizer.ts](./apps/api/src/domain/food-normalizer.ts) lowercases and normalizes punctuation/spacing, folds selected typos token by token, expands curated aliases, and computes character-bigram Dice similarity. Examples in its alias map include:

- `kadhai paneer`, `karahi paneer`, and `paneer kadai` → canonical concept `kadai paneer`.
- `paneer makhani` and `butter paneer` → `paneer butter masala`.
- `biriyani` and `briyani` → `biryani`.
- `paner tikka` → `paneer tikka` through the typo map.

Exact matches outrank curated aliases. Token and fuzzy matches are combined with optional vector ranks. Restaurant sorting remains a separate operation: the RRF score ranks dishes, while restaurants are sorted by requested rating, ETA, name, or price band.

### Misspelling example

For “paner tikka,” normalization changes `paner` to `paneer`; the resulting exact or alias-aware lexical evidence can find a `paneer tikka` dish without any embedding request. If the spelling is outside the curated typo list, the Dice matcher or optional semantic retrieval may still find a candidate, but this is not guaranteed.

## Optional embeddings

[dish_embeddings](./packages/database/src/schema/embeddings.ts) stores a public dish search document, a 768-dimensional vector, model, dimensions, and SHA-256 content hash. It references the catalogue dish; it contains no user profile or conversation data.

Run `pnpm embed:dishes` to backfill or refresh vectors. [embed-dishes.ts](./apps/api/src/scripts/embed-dishes.ts):

- Builds a search document from dish name, cuisine, diet type, Jain flag, spice level, declared allergens, and configured aliases.
- Sends up to 100 independent dish content objects per `embedContent` call with the configured embedding model/dimension.
- Skips a stored row when its content hash is unchanged; upserts each successful batch.
- Waits one second between successful batches and retries transient 429/503-style failures with bounded backoff.
- Stops cleanly on detected daily quota exhaustion, preserving successful batches. Re-running processes missing or changed documents.
- Exits successfully without embedding when `GEMINI_API_KEY` is absent; the API still has lexical/alias/fuzzy retrieval.

The query-search service also falls back if embedding generation or vector retrieval fails. Semantic retrieval therefore requires backfilled vectors to produce vector matches; the source dataset itself does not contain embeddings.

## Contracts and implementation gaps

`packages/shared/src/food-search.ts` defines a typed `FoodSearchIntent` Zod schema, but current API search code does not consume that schema. The implemented runtime flow accepts the query and filters supplied to `search_restaurants` or `get_menu`; it does not call a separate food-intent parser.

The current service does not use PostgreSQL `pg_trgm`; fuzzy string matching is application-side Dice similarity. It also does not promise that every semantic query returns a match. Restaurant descriptions are untrusted text, not search instructions; hard diet/allergen filtering is enforced in code, while resistance to prompt injection in model-generated explanations still depends partly on the agent instructions.

## Configuration

These are variable names only; supply values through local or deployment environment configuration and keep credentials server-side:

- `GEMINI_API_KEY` — server-side embedding API key (also used by the conversational agent).
- `GEMINI_EMBEDDING_MODEL` — embedding model; code default is `gemini-embedding-2`.
- `GEMINI_EMBEDDING_DIMENSIONS` — output dimension; the current schema/backfill expects `768`.
- `DISH_SEMANTIC_SEARCH_ENABLED` — set to the literal string `false` to disable query embedding.
- `DISH_SEMANTIC_SEARCH_MODE` — `auto` by default, or `always` to attempt semantic retrieval for each nonempty query.
- `DATABASE_URL` — PostgreSQL database containing the catalogue and `dish_embeddings`.
