import { customType, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { dishes } from "./catalogue.js";

const pgVector768 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "extensions.vector(768)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    return value
      .replace(/^\[|\]$/g, "")
      .split(",")
      .filter(Boolean)
      .map(Number);
  },
});

/**
 * Public dish embeddings generated with `gemini-embedding-2` (768 dims).
 * Tied to actual catalogue dishes via FK; never stores user-specific data.
 */
export const dishEmbeddings = pgTable(
  "dish_embeddings",
  {
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    searchDocument: text("search_document").notNull(),
    embedding: pgVector768("embedding").notNull(),
    model: text("model").notNull(),
    dimensions: integer("dimensions").notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("dish_embeddings_dish_model_dims_uidx").on(
      table.dishId,
      table.model,
      table.dimensions
    ),
    index("dish_embeddings_model_hash_idx").on(table.model, table.contentHash),
  ]
);
