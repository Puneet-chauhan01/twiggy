import { z } from "zod";

export const orderStatusSchema = z.enum([
  "placed",
  "accepted",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const addCartItemRequestSchema = z.object({
  dishId: z.string().trim().min(1).max(32),
  quantity: z.number().int().min(1).max(50),
  specialInstructions: z.string().trim().max(250).optional(),
});
export type AddCartItemRequest = z.infer<typeof addCartItemRequestSchema>;

export const updateCartItemRequestSchema = z.object({
  quantity: z.number().int().min(1).max(50),
});
export type UpdateCartItemRequest = z.infer<typeof updateCartItemRequestSchema>;

export const checkoutPreviewRequestSchema = z.object({
  addressId: z.string().uuid().optional(),
});
export type CheckoutPreviewRequest = z.infer<typeof checkoutPreviewRequestSchema>;

export const checkoutApproveRequestSchema = z.object({
  confirmationId: z.string().trim().min(1).max(200),
  acknowledgeOverBudget: z.boolean().optional(),
  acknowledgeHighValue: z.boolean().optional(),
});
export type CheckoutApproveRequest = z.infer<typeof checkoutApproveRequestSchema>;

export const placeOrderRequestSchema = z.object({
  confirmationId: z.string().trim().min(1).max(200),
  addressId: z.string().uuid().optional(),
});
export type PlaceOrderRequest = z.infer<typeof placeOrderRequestSchema>;

export const cancelOrderRequestSchema = z.object({
  reason: z.string().trim().max(250).optional(),
});
export type CancelOrderRequest = z.infer<typeof cancelOrderRequestSchema>;
