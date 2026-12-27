import { z } from "zod";
import { userDietSchema } from "./auth.js";

export const dishVegTypeSchema = z.enum(["veg", "nonveg", "egg"]);
export type DishVegType = z.infer<typeof dishVegTypeSchema>;

export const restaurantSearchQuerySchema = z.object({
  city: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  query: z.string().trim().min(1).max(120).optional(),
  vegOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  maxPriceRupees: z.coerce.number().nonnegative().max(100000).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  maxEtaMinutes: z.coerce.number().int().min(1).max(240).optional(),
  includeClosed: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  sortBy: z.enum(["rating", "eta", "name", "price_band"]).default("rating"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type RestaurantSearchQuery = z.infer<typeof restaurantSearchQuerySchema>;

export const menuQuerySchema = z.object({
  query: z.string().trim().min(1).max(120).optional(),
  vegOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  maxPriceRupees: z.coerce.number().nonnegative().max(100000).optional(),
  maxSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
});
export type MenuQuery = z.infer<typeof menuQuerySchema>;

export const etaEstimateSchema = z.object({
  distanceKm: z.number().nonnegative(),
  prepMinutes: z.number().int().nonnegative(),
  travelMinutes: z.number().int().nonnegative(),
  totalMinutes: z.number().int().nonnegative(),
  isFallbackLocation: z.boolean(),
  note: z.string(),
});
export type EtaEstimate = z.infer<typeof etaEstimateSchema>;

export const allergenStatusSchema = z.enum(["listed", "none_declared"]);
export type AllergenStatus = z.infer<typeof allergenStatusSchema>;

export const catalogueDietContextSchema = userDietSchema;
