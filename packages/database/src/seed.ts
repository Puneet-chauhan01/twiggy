import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { createDatabase } from "./index.js";
import { dishes, restaurants } from "./schema/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DEFAULT_DATASET_DIR = path.resolve(
  REPO_ROOT,
  "data/source/1797832421911-twiggy_genie_v1/twiggy_genie_v1"
);
const ROOT_ENV_PATH = path.resolve(REPO_ROOT, ".env");

function loadRootEnvIfNeeded() {
  if (!process.env.DATABASE_URL && existsSync(ROOT_ENV_PATH)) {
    process.loadEnvFile(ROOT_ENV_PATH);
  }
}

export const rawRestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3,}$/, "Restaurant ID must match R###"),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const rawDishSchema = z.object({
  id: z.string().regex(/^D\d{4,}$/, "Dish ID must match D####"),
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "nonveg", "egg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.number().nonnegative(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number().min(0).max(5),
});

export type ValidatedSeedData = {
  restaurants: (typeof restaurants.$inferInsert)[];
  dishes: (typeof dishes.$inferInsert)[];
};

/**
 * Validates raw restaurant and dish records strictly.
 * Throws on any invalid record or dangling restaurant_id reference.
 */
export function validateDataset(rawRestaurants: unknown, rawDishes: unknown): ValidatedSeedData {
  const parsedRestaurants = z.array(rawRestaurantSchema).parse(rawRestaurants);
  const parsedDishes = z.array(rawDishSchema).parse(rawDishes);

  const restaurantIds = new Set<string>();
  for (const r of parsedRestaurants) {
    if (restaurantIds.has(r.id)) {
      throw new Error(`Duplicate restaurant id found: ${r.id}`);
    }
    restaurantIds.add(r.id);
  }

  const dishIds = new Set<string>();
  for (const d of parsedDishes) {
    if (dishIds.has(d.id)) {
      throw new Error(`Duplicate dish id found: ${d.id}`);
    }
    if (!restaurantIds.has(d.restaurant_id)) {
      throw new Error(`Dish ${d.id} references unknown restaurant_id: ${d.restaurant_id}`);
    }
    dishIds.add(d.id);
  }

  return {
    restaurants: parsedRestaurants.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    })),
    dishes: parsedDishes.map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      pricePaise: Math.round(d.price * 100),
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    })),
  };
}

export function loadDatasetFromDisk(datasetDir: string = DEFAULT_DATASET_DIR): ValidatedSeedData {
  const rawRestaurants = JSON.parse(readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"));
  const rawDishes = JSON.parse(readFileSync(path.join(datasetDir, "dishes.json"), "utf8"));
  return validateDataset(rawRestaurants, rawDishes);
}

async function runSeed() {
  loadRootEnvIfNeeded();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure Supabase.");
  }

  const data = loadDatasetFromDisk();
  const { db, close } = createDatabase(databaseUrl);

  try {
    await db.transaction(async (tx) => {
      // Idempotent upsert for restaurants (preserves original IDs R001..R120)
      await tx
        .insert(restaurants)
        .values(data.restaurants)
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            description: sql`excluded.description`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            openHours: sql`excluded.open_hours`,
            isOpen: sql`excluded.is_open`,
            priceBand: sql`excluded.price_band`,
            updatedAt: sql`now()`,
          },
        });

      // Batch upsert for dishes (preserves original IDs D0001..D3000)
      const batchSize = 250;
      for (let i = 0; i < data.dishes.length; i += batchSize) {
        const batch = data.dishes.slice(i, i + batchSize);
        await tx
          .insert(dishes)
          .values(batch)
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              vegType: sql`excluded.veg_type`,
              jainFriendly: sql`excluded.jain_friendly`,
              spiceLevel: sql`excluded.spice_level`,
              allergens: sql`excluded.allergens`,
              pricePaise: sql`excluded.price_paise`,
              prepMinutes: sql`excluded.prep_minutes`,
              rating: sql`excluded.rating`,
              updatedAt: sql`now()`,
            },
          });
      }
    });

    console.log("Seed completed successfully:");
    console.log(`- Restaurants upserted: ${data.restaurants.length}`);
    console.log(`- Dishes upserted:      ${data.dishes.length}`);
  } finally {
    await close();
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runSeed().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
