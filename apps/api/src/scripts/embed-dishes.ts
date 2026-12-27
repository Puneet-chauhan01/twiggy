import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { and, eq, sql } from "drizzle-orm";
import { createDatabase, dishEmbeddings, dishes, restaurants } from "@twiggy/database";
import { loadRootEnvIfNeeded } from "../config/env.js";
import { getAliasesForDishName } from "../domain/food-normalizer.js";

loadRootEnvIfNeeded();

const MODEL = process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-2";
const DIMENSIONS = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS ?? "768");
const BATCH_SIZE = 100; // Max documented inputs per embedContent request
const BATCH_DELAY_MS = 1000; // Conservative pacing between sequential batches
const MAX_TRANSIENT_RETRIES = 4;

interface WorkItem {
  id: string;
  name: string;
  doc: string;
  hash: string;
}

interface FailedDish {
  dishId: string;
  reason: string;
}

function buildSearchDocument(params: {
  name: string;
  cuisine: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
}): string {
  const aliases = getAliasesForDishName(params.name);
  const parts = [
    `Dish: ${params.name}.`,
    aliases.length > 0 ? `Aliases: ${aliases.join(", ")}.` : null,
    `Cuisine: ${params.cuisine}.`,
    `Food type: ${
      params.vegType === "veg"
        ? "Vegetarian"
        : params.vegType === "egg"
          ? "Eggetarian"
          : "Non-Vegetarian"
    }.`,
    params.jainFriendly ? "Jain-friendly: yes." : null,
    `Spice level: ${params.spiceLevel}/5.`,
    params.allergens.length > 0 ? `Declared allergens: ${params.allergens.join(", ")}.` : null,
  ];
  const text = parts.filter(Boolean).join(" ");
  return `title: ${params.name} | text: ${text}`;
}

function hashDocument(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function isDailyQuotaError(message: string): boolean {
  const lower = message.toLowerCase();
  if (lower.includes("perminute") || lower.includes("per minute")) {
    return false;
  }
  return (
    lower.includes("per day") ||
    lower.includes("perday") ||
    lower.includes("daily quota") ||
    lower.includes("daily limit") ||
    lower.includes("limit: 0")
  );
}

function parseRetryDelayMs(message: string): number | null {
  const match = message.match(/retry in\s+([\d.]+)\s*s/i) ?? message.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (!match?.[1]) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) + 1500 : null;
}

function isTransientError(message: string): boolean {
  return (
    message.includes("429") ||
    message.includes("503") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("UNAVAILABLE")
  );
}

class DailyQuotaExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DailyQuotaExhaustedError";
  }
}

async function embedBatchWithRetry(
  ai: GoogleGenAI,
  batch: WorkItem[],
  onHttpCall: () => void,
  attempt = 1
): Promise<{ vectors: number[][]; latencyMs: number }> {
  const batchStart = Date.now();
  try {
    onHttpCall();
    const response = await ai.models.embedContent({
      model: MODEL,
      // Each dish is an independent Content object so one vector is returned per dish.
      contents: batch.map((item) => ({
        parts: [{ text: item.doc }],
      })),
      config: {
        outputDimensionality: DIMENSIONS,
      },
    });
    const latencyMs = Date.now() - batchStart;

    const embeddings = response.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new Error(
        `Embedding count mismatch: sent ${batch.length} dishes, received ${embeddings.length} embeddings`
      );
    }

    const vectors: number[][] = [];
    for (let i = 0; i < batch.length; i++) {
      const values = embeddings[i]?.values;
      if (!values || values.length !== DIMENSIONS) {
        throw new Error(
          `Invalid embedding dimensions for ${batch[i]!.id}: got ${values?.length ?? 0}, expected ${DIMENSIONS}`
        );
      }
      vectors.push(values);
    }

    return { vectors, latencyMs };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);

    if (isDailyQuotaError(msg)) {
      throw new DailyQuotaExhaustedError(msg);
    }

    if (isTransientError(msg) && attempt <= MAX_TRANSIENT_RETRIES) {
      const hintedDelay = parseRetryDelayMs(msg);
      const delay = hintedDelay ?? 1000 * 2 ** attempt + Math.floor(Math.random() * 500);
      console.warn(
        `Transient API error on attempt ${attempt}/${MAX_TRANSIENT_RETRIES}, retrying in ${delay}ms: ${msg.slice(0, 160)}`
      );
      await sleep(delay);
      return embedBatchWithRetry(ai, batch, onHttpCall, attempt + 1);
    }

    throw err;
  }
}

async function main() {
  const runStart = Date.now();
  const databaseUrl = process.env.DATABASE_URL;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set in root .env.");
  }
  if (!apiKey) {
    console.log(
      "SKIPPED: GEMINI_API_KEY is not configured in root .env. Lexical + alias + fuzzy search remain fully active."
    );
    process.exit(0);
  }
  if (!Number.isInteger(DIMENSIONS) || DIMENSIONS !== 768) {
    throw new Error(
      `Unsupported GEMINI_EMBEDDING_DIMENSIONS=${DIMENSIONS}. Schema expects 768.`
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const { db, close } = createDatabase(databaseUrl);

  let skipped = 0;
  let httpCalls = 0;
  let embeddingsReturned = 0;
  let saved = 0;
  let quotaStopped = false;
  const batchLatencies: number[] = [];
  const failedDishes: FailedDish[] = [];

  try {
    const allDishes = await db
      .select({
        id: dishes.id,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        spiceLevel: dishes.spiceLevel,
        allergens: dishes.allergens,
        cuisine: restaurants.cuisine,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .orderBy(dishes.id);

    const existingRows = await db
      .select({ dishId: dishEmbeddings.dishId, contentHash: dishEmbeddings.contentHash })
      .from(dishEmbeddings)
      .where(and(eq(dishEmbeddings.model, MODEL), eq(dishEmbeddings.dimensions, DIMENSIONS)));

    const existingMap = new Map(existingRows.map((r) => [r.dishId, r.contentHash]));

    const workQueue: WorkItem[] = [];
    for (const d of allDishes) {
      const doc = buildSearchDocument(d);
      const hash = hashDocument(doc);
      if (existingMap.get(d.id) === hash) {
        skipped += 1;
      } else {
        workQueue.push({ id: d.id, name: d.name, doc, hash });
      }
    }

    const totalBatches = Math.ceil(workQueue.length / BATCH_SIZE);
    console.log(
      `Dish embedding backfill starting: eligible=${allDishes.length}, skipped=${skipped}, to_embed=${workQueue.length}, batches=${totalBatches} (size=${BATCH_SIZE}), model=${MODEL}, dims=${DIMENSIONS}`
    );

    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
      const start = batchIdx * BATCH_SIZE;
      const batch = workQueue.slice(start, start + BATCH_SIZE);

      try {
        const { vectors, latencyMs } = await embedBatchWithRetry(ai, batch, () => {
          httpCalls += 1;
        });

        batchLatencies.push(latencyMs);
        embeddingsReturned += vectors.length;

        const rowsToUpsert = batch.map((item, i) => ({
          dishId: item.id,
          searchDocument: item.doc,
          embedding: vectors[i]!,
          model: MODEL,
          dimensions: DIMENSIONS,
          contentHash: item.hash,
        }));

        // Write successful batch to Supabase in one controlled upsert.
        await db
          .insert(dishEmbeddings)
          .values(rowsToUpsert)
          .onConflictDoUpdate({
            target: [dishEmbeddings.dishId, dishEmbeddings.model, dishEmbeddings.dimensions],
            set: {
              searchDocument: sql`excluded.search_document`,
              embedding: sql`excluded.embedding`,
              contentHash: sql`excluded.content_hash`,
              updatedAt: sql`now()`,
            },
          });

        saved += rowsToUpsert.length;
        console.log(
          `Batch ${batchIdx + 1}/${totalBatches}: saved=${rowsToUpsert.length}, latency=${latencyMs}ms, total_saved=${saved}/${workQueue.length}`
        );

        if (batchIdx < totalBatches - 1) {
          await sleep(BATCH_DELAY_MS);
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (err instanceof DailyQuotaExhaustedError) {
          quotaStopped = true;
          console.warn(
            `Daily quota reached on batch ${batchIdx + 1}/${totalBatches}. Stopping cleanly so completed embeddings are preserved. Reason: ${reason}`
          );
          break;
        }
        console.error(
          `Batch ${batchIdx + 1}/${totalBatches} failed (${batch.length} dishes): ${reason}`
        );
        for (const item of batch) {
          failedDishes.push({ dishId: item.id, reason });
        }
      }
    }

    const totalDurationMs = Date.now() - runStart;
    const avgBatchLatencyMs =
      batchLatencies.length > 0
        ? Math.round(batchLatencies.reduce((a, b) => a + b, 0) / batchLatencies.length)
        : 0;

    console.log("\n=== DISH EMBEDDING BACKFILL SUMMARY ===");
    console.log(
      JSON.stringify(
        {
          model: MODEL,
          dimensions: DIMENSIONS,
          totalEligible: allDishes.length,
          alreadyEmbeddedSkipped: skipped,
          httpEmbeddingCalls: httpCalls,
          embeddingsReturned,
          successfullySaved: saved,
          failedCount: failedDishes.length,
          stoppedForDailyQuota: quotaStopped,
          totalDurationMs,
          avgBatchLatencyMs,
        },
        null,
        2
      )
    );

    if (failedDishes.length > 0) {
      console.log("Failed dishes (first 10):", failedDishes.slice(0, 10));
    }
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error("embed-dishes failed:", err);
  process.exit(1);
});
