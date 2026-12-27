import { pgEnum } from "drizzle-orm/pg-core";

export const userDietEnum = pgEnum("user_diet", ["veg", "nonveg", "jain", "eggetarian"]);

export const dishVegTypeEnum = pgEnum("dish_veg_type", ["veg", "nonveg", "egg"]);

export const orderStatusEnum = pgEnum("order_status", [
  "placed",
  "accepted",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
]);
