import { GoogleGenAI } from "@google/genai";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { dishEmbeddings, type Database } from "@twiggy/database";
import type { MatchConfidence } from "@twiggy/shared";
import { diceSimilarity, normalizeFoodQuery, normalizeText } from "../domain/food-normalizer.js";
import type { DishRow } from "../repositories/catalogue.repository.js";

const RRF_K = 60;
const MAX_CACHE_SIZE = 200;

interface CachedVector {
  vector: number[];
  model: string;
  dimensions: number;
}

const queryEmbeddingCache = new Map<string, CachedVector>();

export interface RankedDishResult {
  dish: DishRow;
  score: number;
  confidence: MatchConfidence;
  sources: MatchConfidence[];
}

/**
 * Internal hybrid dish search service combining:
 * 1. Exact & normalised lexical matching
 * 2. Curated alias expansion (e.g. Paneer Kadai <-> Kadai Paneer)
 * 3. Deterministic fuzzy similarity (Dice coefficient)
 * 4. Selective semantic retrieval via Gemini embeddings + pgvector cosine similarity
 * Merged with Reciprocal Rank Fusion (RRF).
 *
 * Hard constraints (city, availability, diet, allergens) MUST be applied by the caller
 * before passing candidate dishes into `rankDishes`.
 */
export class DishSearchService {
  private embeddingRequests = 0;
  private cacheHits = 0;

  constructor(private readonly db?: Database) {}

  getMetrics() {
    return {
      embeddingRequests: this.embeddingRequests,
      cacheHits: this.cacheHits,
    };
  }

  private async getQueryEmbedding(query: string): Promise<number[] | null> {
    const enabled = process.env.DISH_SEMANTIC_SEARCH_ENABLED !== "false";
    const apiKey = process.env.GEMINI_API_KEY;
    if (!enabled || !apiKey || !this.db) return null;

    const model = process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-2";
    const dimensions = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS ?? "768");
    const normKey = `${model}:${dimensions}:${normalizeText(query)}`;

    const cached = queryEmbeddingCache.get(normKey);
    if (cached) {
      this.cacheHits += 1;
      return cached.vector;
    }

    try {
      this.embeddingRequests += 1;
      const ai = new GoogleGenAI({ apiKey });
      const formattedQuery = `task: search result | query: ${normalizeText(query)}`;
      const response = await ai.models.embedContent({
        model,
        contents: formattedQuery,
        config: { outputDimensionality: dimensions },
      });
      const vector = response.embeddings?.[0]?.values;
      if (!vector || vector.length !== dimensions) return null;

      if (queryEmbeddingCache.size >= MAX_CACHE_SIZE) {
        const oldestKey = queryEmbeddingCache.keys().next().value;
        if (oldestKey) queryEmbeddingCache.delete(oldestKey);
      }
      queryEmbeddingCache.set(normKey, { vector, model, dimensions });
      return vector;
    } catch {
      // Graceful degradation to lexical + alias + fuzzy search
      return null;
    }
  }

  private async runVectorSearch(
    eligibleDishIds: string[],
    queryVector: number[]
  ): Promise<Map<string, number>> {
    const ranks = new Map<string, number>();
    if (!this.db || eligibleDishIds.length === 0) return ranks;

    const model = process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-2";
    const dimensions = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS ?? "768");
    const vectorLiteral = `[${queryVector.join(",")}]`;
    const distanceExpr = sql<number>`(${dishEmbeddings.embedding} <=> ${vectorLiteral}::extensions.vector)`;

    try {
      const rows = await this.db
        .select({
          dishId: dishEmbeddings.dishId,
          distance: distanceExpr,
        })
        .from(dishEmbeddings)
        .where(
          and(
            eq(dishEmbeddings.model, model),
            eq(dishEmbeddings.dimensions, dimensions),
            inArray(dishEmbeddings.dishId, eligibleDishIds)
          )
        )
        .orderBy(asc(distanceExpr))
        .limit(50);

      rows.forEach((row, idx) => {
        if (row.dishId) ranks.set(row.dishId, idx + 1);
      });
    } catch (err) {
      console.warn(
        "[dish-search] pgvector retrieval failed, falling back to lexical/alias/fuzzy:",
        err instanceof Error ? err.message : String(err)
      );
    }
    return ranks;
  }

  async rankDishes(candidates: DishRow[], rawQuery: string): Promise<RankedDishResult[]> {
    const norm = normalizeFoodQuery(rawQuery);
    if (!norm.normalized || candidates.length === 0) {
      return candidates.map((dish) => ({
        dish,
        score: 1,
        confidence: "broad",
        sources: ["broad"],
      }));
    }

    const lexicalRanked: { dish: DishRow; rawScore: number; confidence: MatchConfidence }[] = [];

    for (const dish of candidates) {
      const dishNorm = normalizeText(dish.name);
      const dishQuery = normalizeFoodQuery(dish.name);

      let score = 0;
      let confidence: MatchConfidence = "broad";

      if (dishNorm === norm.normalized) {
        score = 100;
        confidence = "exact";
      } else if (
        norm.canonicalConcept &&
        dishQuery.canonicalConcept === norm.canonicalConcept
      ) {
        score = 90;
        confidence = "alias";
      } else if (norm.expandedTerms.some((term) => dishNorm.includes(term))) {
        score = 80;
        confidence = dishNorm.includes(norm.normalized) ? "exact" : "alias";
      } else {
        const tokenHits = norm.tokens.filter((t) => t.length > 1 && dishNorm.includes(t)).length;
        const fuzzy = diceSimilarity(norm.normalized, dishNorm);
        if (tokenHits === norm.tokens.length && norm.tokens.length > 0) {
          score = 70;
          confidence = "alias";
        } else if (tokenHits > 0) {
          score = 40 + tokenHits * 10;
          confidence = "fuzzy";
        } else if (fuzzy >= 0.45) {
          score = fuzzy * 50;
          confidence = "fuzzy";
        }
      }

      if (score > 0) {
        lexicalRanked.push({ dish, rawScore: score, confidence });
      }
    }

    lexicalRanked.sort((a, b) => b.rawScore - a.rawScore || b.dish.rating - a.dish.rating);

    const mode = process.env.DISH_SEMANTIC_SEARCH_MODE ?? "auto";
    const strongLexicalHit = lexicalRanked.some((r) => r.rawScore >= 80);
    const shouldRunSemantic =
      mode === "always" || (mode === "auto" && (!strongLexicalHit || lexicalRanked.length < 3));

    const rrfScores = new Map<string, number>();
    const confidenceMap = new Map<string, MatchConfidence>();
    const sourcesMap = new Map<string, Set<MatchConfidence>>();
    const dishMap = new Map(candidates.map((d) => [d.id, d]));

    const addSource = (dishId: string, source: MatchConfidence) => {
      const set = sourcesMap.get(dishId) ?? new Set<MatchConfidence>();
      set.add(source);
      sourcesMap.set(dishId, set);
    };

    lexicalRanked.forEach((entry, idx) => {
      const rank = idx + 1;
      rrfScores.set(entry.dish.id, (rrfScores.get(entry.dish.id) ?? 0) + 1 / (RRF_K + rank));
      confidenceMap.set(entry.dish.id, entry.confidence);
      addSource(entry.dish.id, entry.confidence);
    });

    if (shouldRunSemantic) {
      const queryVector = await this.getQueryEmbedding(rawQuery);
      if (queryVector) {
        const vectorRanks = await this.runVectorSearch(
          candidates.map((c) => c.id),
          queryVector
        );
        for (const [dishId, rank] of vectorRanks.entries()) {
          rrfScores.set(dishId, (rrfScores.get(dishId) ?? 0) + 1 / (RRF_K + rank));
          addSource(dishId, "semantic");
          if (!confidenceMap.has(dishId)) {
            confidenceMap.set(dishId, "semantic");
          }
        }
      }
    }

    const merged: RankedDishResult[] = [];
    for (const [dishId, score] of rrfScores.entries()) {
      const dish = dishMap.get(dishId);
      if (!dish) continue;
      const sources = [...(sourcesMap.get(dishId) ?? [])];
      merged.push({
        dish,
        score,
        confidence: confidenceMap.get(dishId) ?? "broad",
        sources: sources.length > 0 ? sources : ["broad"],
      });
    }

    // Deterministic priority ONLY for exact and curated alias matches.
    // Remaining fuzzy & semantic candidates are merged fairly by RRF score.
    merged.sort((a, b) => {
      const tier = (c: MatchConfidence): number => (c === "exact" ? 2 : c === "alias" ? 1 : 0);
      return tier(b.confidence) - tier(a.confidence) || b.score - a.score || b.dish.rating - a.dish.rating;
    });

    return merged;
  }
}
