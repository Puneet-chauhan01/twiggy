import { z } from "zod";

export const foodSearchIntentSchema = z.object({
  originalQuery: z.string().trim().min(1).max(300),
  dishConcept: z.string().trim().min(1).max(120).optional(),
  searchTerms: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  ingredients: z
    .object({
      include: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
      exclude: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
    })
    .default({ include: [], exclude: [] }),
  foodCharacteristics: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
  constraints: z
    .object({
      maxOrderTotalRupees: z.number().nonnegative().max(100000).optional(),
      maxEtaMinutes: z.number().int().min(1).max(240).optional(),
      vegOnly: z.boolean().optional(),
      cuisine: z.string().trim().min(1).max(100).optional(),
    })
    .default({}),
  preferences: z
    .object({
      spice: z.enum(["low", "medium", "high"]).optional(),
    })
    .default({}),
});

export type FoodSearchIntent = z.infer<typeof foodSearchIntentSchema>;

export const matchConfidenceSchema = z.enum(["exact", "alias", "fuzzy", "semantic", "broad"]);
export type MatchConfidence = z.infer<typeof matchConfidenceSchema>;
