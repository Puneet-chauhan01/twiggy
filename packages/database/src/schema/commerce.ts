import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { dishes, restaurants } from "./catalogue.js";

/**
 * Each user can have at most one active single-restaurant cart at a time,
 * enforced by the partial unique index `carts_active_user_uidx`.
 */
export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("carts_active_user_uidx").on(table.userId).where(sql`${table.isActive} = true`),
    index("carts_user_id_idx").on(table.userId),
    check("carts_version_check", sql`${table.version} >= 1`),
  ]
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    specialInstructions: text("special_instructions"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("cart_items_cart_dish_uidx").on(table.cartId, table.dishId),
    index("cart_items_cart_id_idx").on(table.cartId),
    check("cart_items_quantity_check", sql`${table.quantity} >= 1`),
    check("cart_items_unit_price_paise_check", sql`${table.unitPricePaise} >= 0`),
  ]
);

/**
 * Confirmation tokens issued before placing an order.
 * Only SHA-256 token hashes are stored; tokens are bound to user, cart version, and total.
 */
export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    cartVersion: integer("cart_version").notNull(),
    totalPaise: integer("total_paise").notNull(),
    requiresBudgetAck: boolean("requires_budget_ack").notNull().default(false),
    requiresHighValueApproval: boolean("requires_high_value_approval").notNull().default(false),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("order_confirmations_token_hash_idx").on(table.tokenHash),
    index("order_confirmations_user_id_idx").on(table.userId),
    check("order_confirmations_cart_version_check", sql`${table.cartVersion} >= 1`),
    check("order_confirmations_total_paise_check", sql`${table.totalPaise} >= 0`),
  ]
);
