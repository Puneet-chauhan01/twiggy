import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { dishes, restaurants } from "./catalogue.js";
import { orderConfirmations } from "./commerce.js";
import { dishVegTypeEnum, orderStatusEnum } from "./enums.js";

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    confirmationId: uuid("confirmation_id").references(() => orderConfirmations.id, {
      onDelete: "set null",
    }),
    status: orderStatusEnum("status").notNull().default("placed"),
    subtotalPaise: integer("subtotal_paise").notNull(),
    deliveryFeePaise: integer("delivery_fee_paise").notNull().default(0),
    totalPaise: integer("total_paise").notNull(),
    deliveryAddressSnapshot: jsonb("delivery_address_snapshot").notNull(),
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLng: doublePrecision("delivery_lng").notNull(),
    estimatedDeliveryMinutes: integer("estimated_delivery_minutes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("orders_user_created_idx").on(table.userId, table.createdAt),
    index("orders_restaurant_id_idx").on(table.restaurantId),
    check("orders_subtotal_paise_check", sql`${table.subtotalPaise} >= 0`),
    check("orders_delivery_fee_paise_check", sql`${table.deliveryFeePaise} >= 0`),
    check("orders_total_paise_check", sql`${table.totalPaise} >= 0`),
    check("orders_delivery_lat_check", sql`${table.deliveryLat} >= -90 AND ${table.deliveryLat} <= 90`),
    check("orders_delivery_lng_check", sql`${table.deliveryLng} >= -180 AND ${table.deliveryLng} <= 180`),
  ]
);

/**
 * Historical snapshot of each item at the time the order was placed.
 * Protects order history against future menu/price changes.
 */
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").references(() => dishes.id, { onDelete: "set null" }),
    dishNameSnapshot: text("dish_name_snapshot").notNull(),
    vegTypeSnapshot: dishVegTypeEnum("veg_type_snapshot").notNull(),
    quantity: integer("quantity").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    lineTotalPaise: integer("line_total_paise").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("order_items_order_id_idx").on(table.orderId),
    check("order_items_quantity_check", sql`${table.quantity} >= 1`),
    check("order_items_unit_price_paise_check", sql`${table.unitPricePaise} >= 0`),
    check("order_items_line_total_paise_check", sql`${table.lineTotalPaise} >= 0`),
  ]
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: orderStatusEnum("from_status"),
    toStatus: orderStatusEnum("to_status").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("order_events_order_created_idx").on(table.orderId, table.createdAt)]
);
