import { describe, expect, it } from "vitest";
import type { DishRow } from "../repositories/catalogue.repository.js";
import { DishSearchService } from "./dish-search.service.js";

function makeDish(overrides: Partial<DishRow> & { id: string; name: string }): DishRow {
  return {
    restaurantId: "R001",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    pricePaise: 25000,
    prepMinutes: 15,
    rating: 4.2,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("DishSearchService (hybrid lexical + alias + fuzzy + RRF)", () => {
  const service = new DishSearchService();
  const sampleCatalog: DishRow[] = [
    makeDish({ id: "D0407", name: "Kadai Paneer", spiceLevel: 4, rating: 4.3 }),
    makeDish({ id: "D0215", name: "Kadai Paneer (Combo)", spiceLevel: 4, rating: 4.5 }),
    makeDish({ id: "D0001", name: "Mysore Masala Dosa", spiceLevel: 4, rating: 4.8 }),
    makeDish({ id: "D0050", name: "Paneer Butter Masala", spiceLevel: 2, rating: 4.4 }),
  ];

  it("matches Paneer Kadai, Kadhai Paneer, and Karahi Paneer to Kadai Paneer", async () => {
    for (const q of ["Paneer Kadai", "Kadhai Paneer", "Karahi Paneer", "Kadai Paneer"]) {
      const ranked = await service.rankDishes(sampleCatalog, q);
      expect(ranked.length).toBeGreaterThan(0);
      expect(ranked[0]?.dish.id).toBe("D0407");
      expect(["exact", "alias"]).toContain(ranked[0]?.confidence);
    }
  });

  it("retrieves paneer dishes on typo 'paner'", async () => {
    const ranked = await service.rankDishes(sampleCatalog, "paner butter");
    expect(ranked[0]?.dish.id).toBe("D0050");
  });

  it("does not allow a higher-rated unrelated dish to outrank an exact match", async () => {
    const ranked = await service.rankDishes(sampleCatalog, "Kadai Paneer");
    expect(ranked[0]?.dish.name).toBe("Kadai Paneer");
  });
});
