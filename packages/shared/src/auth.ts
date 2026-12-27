import { z } from "zod";

export const userDietSchema = z.enum(["veg", "nonveg", "jain", "eggetarian"]);
export type UserDiet = z.infer<typeof userDietSchema>;

export const signupRequestSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(1).max(120),
  diet: userDietSchema.optional(),
  city: z.string().trim().min(1).max(100).optional(),
  allergens: z.array(z.string().trim().min(1).max(50)).max(25).optional(),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const evalTokenRequestSchema = z.object({
  diet: userDietSchema.default("veg"),
  allergens: z.array(z.string().trim().min(1).max(50)).max(25).default([]),
  city: z.string().trim().min(1).max(100).optional(),
  budget: z.number().nonnegative().max(100000).optional(),
});
export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;

export const updateProfileRequestSchema = z.object({
  diet: userDietSchema.optional(),
  defaultCity: z.string().trim().min(1).max(100).nullable().optional(),
  maxSpiceLevel: z.string().trim().min(1).max(20).nullable().optional(),
  defaultBudgetRupees: z.number().nonnegative().max(100000).optional(),
  allergens: z.array(z.string().trim().min(1).max(50)).max(25).optional(),
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const createAddressRequestSchema = z.object({
  label: z.string().trim().min(1).max(60),
  addressLine1: z.string().trim().min(1).max(255),
  addressLine2: z.string().trim().max(255).nullable().optional(),
  city: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().max(20).nullable().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isDefault: z.boolean().default(false),
});
export type CreateAddressRequest = z.infer<typeof createAddressRequestSchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string(),
});
export type AuthUser = z.infer<typeof authUserSchema>;
