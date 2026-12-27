import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { dishVegTypeEnum } from "./enums.js";

/**
 * Restaurants table — mirrors exact fields from data/source/restaurants.json.
 * Original IDs (e.g. R001..R120) are preserved as primary keys.
 */
export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull().default(true),
    priceBand: integer("price_band").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("restaurants_city_open_cuisine_idx").on(table.city, table.isOpen, table.cuisine),
    index("restaurants_rating_idx").on(table.rating),
    check("restaurants_price_band_check", sql`${table.priceBand} >= 1 AND ${table.priceBand} <= 4`),
    check("restaurants_rating_check", sql`${table.rating} >= 0 AND ${table.rating} <= 5`),
    check("restaurants_lat_check", sql`${table.lat} >= -90 AND ${table.lat} <= 90`),
    check("restaurants_lng_check", sql`${table.lng} >= -180 AND ${table.lng} <= 180`),
  ]
);

/**
 * Dishes table — mirrors exact fields from data/source/dishes.json.
 * Original IDs (e.g. D0001..D3000) are preserved as primary keys.
 * Money is stored as integer paise (dataset rupees * 100).
 */
export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: dishVegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull().default(false),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    pricePaise: integer("price_paise").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("dishes_restaurant_price_idx").on(table.restaurantId, table.pricePaise),
    index("dishes_veg_type_price_idx").on(table.vegType, table.pricePaise),
    index("dishes_allergens_gin_idx").using("gin", table.allergens),
    check("dishes_spice_level_check", sql`${table.spiceLevel} >= 0 AND ${table.spiceLevel} <= 5`),
    check("dishes_price_paise_check", sql`${table.pricePaise} >= 0`),
    check("dishes_prep_minutes_check", sql`${table.prepMinutes} >= 0`),
    check("dishes_rating_check", sql`${table.rating} >= 0 AND ${table.rating} <= 5`),
  ]
);
