# Food Intelligence & Hybrid Semantic Search

Implemented in **Milestone 2** inside the existing modular monolith (`apps/api`, `packages/database`, `packages/shared`). Preserves all **8 official MCP tools** with zero external vector databases.

## 1. Components
- **`FoodSearchIntent` Schema** ([packages/shared/src/food-search.ts](file:///d:/hckathon/twiggy/packages/shared/src/food-search.ts)): Typed Zod contract for `originalQuery`, `dishConcept`, `searchTerms`, `ingredients` (`include`/`exclude`), `foodCharacteristics`, `constraints`, and `preferences`.
- **`FoodQueryNormalizer` & Curated Aliases** ([apps/api/src/domain/food-normalizer.ts](file:///d:/hckathon/twiggy/apps/api/src/domain/food-normalizer.ts)):
  - Lowercase/punctuation/whitespace normalisation.
  - Typo folding (`paner → paneer`, `biriyani → biryani`, `kadhai/karahi → kadai`).
  - Token-order-independent canonical concepts (`Paneer Kadai`, `Kadhai Paneer`, `Karahi Paneer` → `kadai paneer`).
  - Character-bigram Dice fuzzy similarity.
- **`dish_embeddings` Table** ([packages/database/src/schema/embeddings.ts](file:///d:/hckathon/twiggy/packages/database/src/schema/embeddings.ts)):
  - Stores `dish_id` (FK → `dishes.id`), `search_document`, `embedding` (`extensions.vector(768)`), `model` (`gemini-embedding-2`), `dimensions` (`768`), `content_hash` (SHA-256).
  - Unique index on `(dish_id, model, dimensions)`.
- **Batched, Idempotent Backfill Script** ([apps/api/src/scripts/embed-dishes.ts](file:///d:/hckathon/twiggy/apps/api/src/scripts/embed-dishes.ts)):
  - Run via `pnpm embed:dishes`.
  - Uses `@google/genai` with `gemini-embedding-2` (768 dims).
  - Submits up to **100 dishes per `ai.models.embedContent()` call**, each as its own `Content` object (`{ parts: [{ text }] }`), returning one independent 768-dim vector per dish.
  - Asymmetric retrieval formatting:
    - Document: `title: {dish name} | text: {dish search document}`
    - Query: `task: search result | query: {normalized query}`
  - Validates response count (`embeddings.length === batch.length`) and vector dimensionality (`768`) before writing to Supabase.
  - Sequential batch execution with `1000ms` pacing, SHA-256 content-hash skip for unchanged dishes, exponential backoff + jitter on transient `429`/`503`, and clean early stop on daily quota exhaustion so completed batches remain persisted and resumable.
  - Gracefully exits and preserves lexical search if `GEMINI_API_KEY` is not configured.
- **`DishSearchService`** ([apps/api/src/services/dish-search.service.ts](file:///d:/hckathon/twiggy/apps/api/src/services/dish-search.service.ts)):
  - Combines exact, alias, token/fuzzy, and selective `pgvector` cosine similarity using **Reciprocal Rank Fusion (RRF, k=60)**.
  - Uses `extensions.vector` casts for Supabase compatibility.
  - Bounded query-embedding cache keyed by `${model}:${dimensions}:${normalizedQuery}`.
  - Hard constraints (city, `is_open`, diet, allergens) are **always** applied before `rankDishes`.
  - Integrated into `CatalogueService.searchRestaurants` and `CatalogueService.getMenu`.

## 2. Observed Batching & Quota Behaviour
- Five-input synchronous test (`test-multi-content-embedding.ts`) returned 5 independent 768-dim vectors in **925 ms** using **1 API call**.
- Full 3,000-dish backfill requires **30 HTTP requests** at batch size 100.
- Daily quota errors halt the script immediately without retry loops; re-running `pnpm embed:dishes` resumes only unembedded or changed dishes.

## 2. Environment Variables
```env
GEMINI_API_KEY=
GEMINI_EMBEDDING_MODEL=gemini-embedding-2
GEMINI_EMBEDDING_DIMENSIONS=768
DISH_SEMANTIC_SEARCH_ENABLED=true
DISH_SEMANTIC_SEARCH_MODE=auto
```
*(Separate from the conversational LLM configuration.)*
