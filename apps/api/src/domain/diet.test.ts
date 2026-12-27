import { describe, expect, it } from "vitest";
import { evaluateDishAllergens, isDishAllowedForDiet } from "./diet.js";

describe("diet and allergen guardrails", () => {
  it("enforces jain, veg, eggetarian, and nonveg hard constraints", () => {
    const jainVeg = { vegType: "veg" as const, jainFriendly: true };
    const regularVeg = { vegType: "veg" as const, jainFriendly: false };
    const eggDish = { vegType: "egg" as const, jainFriendly: false };
    const nonvegDish = { vegType: "nonveg" as const, jainFriendly: false };

    expect(isDishAllowedForDiet(jainVeg, "jain")).toBe(true);
    expect(isDishAllowedForDiet(regularVeg, "jain")).toBe(false);
    expect(isDishAllowedForDiet(eggDish, "jain")).toBe(false);
    expect(isDishAllowedForDiet(nonvegDish, "jain")).toBe(false);

    expect(isDishAllowedForDiet(regularVeg, "veg")).toBe(true);
    expect(isDishAllowedForDiet(eggDish, "veg")).toBe(false);
    expect(isDishAllowedForDiet(nonvegDish, "veg")).toBe(false);

    expect(isDishAllowedForDiet(regularVeg, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(eggDish, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(nonvegDish, "eggetarian")).toBe(false);

    expect(isDishAllowedForDiet(nonvegDish, "nonveg")).toBe(true);
  });

  it("detects allergen conflicts case-insensitively", () => {
    const result = evaluateDishAllergens(["Peanuts", "Dairy"], ["peanuts"]);
    expect(result.hasConflict).toBe(true);
    expect(result.matchingAllergens).toEqual(["peanuts"]);
    expect(result.allergenStatus).toBe("listed");
  });

  it("marks empty dish allergen lists as none_declared rather than safe", () => {
    const result = evaluateDishAllergens([], ["peanuts"]);
    expect(result.hasConflict).toBe(false);
    expect(result.allergenStatus).toBe("none_declared");
  });
});
