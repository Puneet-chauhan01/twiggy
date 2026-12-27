import { z } from "zod";

export const cachedRestaurantRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string().optional(),
  cuisine: z.string().optional(),
  rating: z.number().optional(),
  minDishPriceRupees: z.number().optional(),
});

export const cachedDishRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  priceRupees: z.number().optional(),
  vegType: z.string().optional(),
  spiceLevel: z.number().optional(),
});

export const pendingConfirmationSchema = z.object({
  encryptedId: z.string().optional(),
  id: z.string().optional(), // legacy read-only compatibility; never written for new records
  expiresAt: z.string(),
  cartVersion: z.number().int().optional(),
});

export const activeTaskSchema = z.object({
  id: z.string(),
  type: z.enum(["discovery", "menu", "cart", "checkout", "tracking"]),
  query: z.string().nullable().optional(),
  maxPriceRupees: z.number().nonnegative().nullable().optional(),
  maxEtaMinutes: z.number().int().positive().nullable().optional(),
  vegOnly: z.boolean().nullable().optional(),
  cuisine: z.string().nullable().optional(),
  updatedAt: z.string(),
});

export const conversationStateSchema = z.object({
  currentCity: z.string().nullable().optional(),
  activeTask: activeTaskSchema.nullable().optional(),
  lastSearchResults: z.array(cachedRestaurantRefSchema).max(20).optional(),
  selectedRestaurantId: z.string().nullable().optional(),
  selectedRestaurantName: z.string().nullable().optional(),
  loadedMenuRestaurantId: z.string().nullable().optional(),
  loadedMenuDishes: z.array(cachedDishRefSchema).max(50).optional(),
  lastDishId: z.string().nullable().optional(),
  lastDishName: z.string().nullable().optional(),
  pendingConfirmationId: z.string().nullable().optional(),
  pendingConfirmation: pendingConfirmationSchema.nullable().optional(),
  updatedAt: z.string().optional(),
});

export type ConversationState = z.infer<typeof conversationStateSchema>;
