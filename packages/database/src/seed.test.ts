import { describe, expect, it } from "vitest";
import { loadDatasetFromDisk, validateDataset } from "./seed.js";

describe("dataset validation & seeding", () => {
  it("loads and validates all 120 restaurants and 3,000 dishes from data/source", () => {
    const data = loadDatasetFromDisk();
    expect(data.restaurants).toHaveLength(120);
    expect(data.dishes).toHaveLength(3000);

    const firstRestaurant = data.restaurants[0];
    const firstDish = data.dishes[0];
    expect(firstRestaurant?.id).toBe("R001");
    expect(firstDish?.id).toBe("D0001");
    expect(Number.isInteger(firstDish?.pricePaise)).toBe(true);
  });

  it("rejects dishes referencing a nonexistent restaurant_id", () => {
    expect(() =>
      validateDataset(
        [
          {
            id: "R001",
            name: "Test",
            city: "Bengaluru",
            cuisine: "South Indian",
            description: "Desc",
            lat: 12.97,
            lng: 77.59,
            rating: 4.5,
            open_hours: "10:00-22:00",
            is_open: true,
            price_band: 2,
          },
        ],
        [
          {
            id: "D0001",
            restaurant_id: "R999",
            name: "Orphan Dish",
            veg_type: "veg",
            jain_friendly: false,
            spice_level: 2,
            allergens: [],
            price: 100,
            prep_minutes: 15,
            rating: 4.0,
          },
        ]
      )
    ).toThrow(/unknown restaurant_id: R999/);
  });

  it("converts rupee prices to integer paise accurately", () => {
    const data = validateDataset(
      [
        {
          id: "R001",
          name: "Test",
          city: "Mumbai",
          cuisine: "North Indian",
          description: "Desc",
          lat: 19.07,
          lng: 72.87,
          rating: 4.2,
          open_hours: "09:00-23:00",
          is_open: true,
          price_band: 3,
        },
      ],
      [
        {
          id: "D0001",
          restaurant_id: "R001",
          name: "Paneer Tikka",
          veg_type: "veg",
          jain_friendly: true,
          spice_level: 3,
          allergens: ["dairy"],
          price: 299.5,
          prep_minutes: 20,
          rating: 4.8,
        },
      ]
    );
    expect(data.dishes[0]?.pricePaise).toBe(29950);
  });
});
