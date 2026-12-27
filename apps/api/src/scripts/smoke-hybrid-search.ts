import { eq, inArray } from "drizzle-orm";
import { createDatabase, dishes, restaurants } from "@twiggy/database";
import { loadRootEnvIfNeeded } from "../config/env.js";
import { isDishAllowedForDiet } from "../domain/diet.js";
import { DishSearchService } from "../services/dish-search.service.js";

loadRootEnvIfNeeded();

const QUERIES = [
  "Kadai Paneer",
  "Paneer Kadai",
  "paner kadai",
  "something creamy with paneer",
  "Bhai kuch kam teekha paneer chahiye",
  "crispy veg starter",
  "biryani under 300",
  "something like butter chicken but vegetarian",
  "bina pyaaz lehsun ka khana",
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL missing");

  const { db, close } = createDatabase(databaseUrl);
  const service = new DishSearchService(db);

  try {
    // Load open Bengaluru restaurants & their veg dishes to verify hard pre-filtering
    const blrRestaurants = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.city, "Bengaluru"));
    const blrIds = blrRestaurants.map((r) => r.id);

    const blrDishes = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, blrIds));
    const vegBlrDishes = blrDishes.filter((d) => isDishAllowedForDiet(d, "veg"));

    console.log(
      `Eligible pre-filtered pool: Bengaluru total=${blrDishes.length}, veg=${vegBlrDishes.length}`
    );

    for (const q of QUERIES) {
      const start = Date.now();
      const ranked = await service.rankDishes(vegBlrDishes, q);
      const elapsedMs = Date.now() - start;
      console.log(`\nQUERY: "${q}" (${elapsedMs}ms, matches=${ranked.length})`);
      for (const item of ranked.slice(0, 5)) {
        console.log(
          `  - [${item.sources.join(",")}] ${item.dish.id} (${item.dish.restaurantId}) ${item.dish.name} | ₹${item.dish.pricePaise / 100} | spice=${item.dish.spiceLevel} | jain=${item.dish.jainFriendly} | rrf=${item.score.toFixed(4)}`
        );
      }
    }

    console.log("\nMETRICS:", JSON.stringify(service.getMetrics()));
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
