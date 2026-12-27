import { z } from "zod";
import { AppError } from "../plugins/error-handler.js";

/**
 * Validates untrusted input with a Zod schema and throws a typed AppError on failure.
 */
export function parseWithSchema<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", result.error.flatten());
  }
  return result.data;
}
