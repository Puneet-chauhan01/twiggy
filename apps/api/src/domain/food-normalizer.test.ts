import { describe, expect, it } from "vitest";
import { diceSimilarity, getAliasesForDishName, normalizeFoodQuery } from "./food-normalizer.js";

describe("FoodQueryNormalizer", () => {
  it("resolves Paneer Kadai, Kadhai Paneer, and Karahi Paneer to Kadai Paneer", () => {
    expect(normalizeFoodQuery("Paneer Kadai").canonicalConcept).toBe("kadai paneer");
    expect(normalizeFoodQuery("Kadhai Paneer").canonicalConcept).toBe("kadai paneer");
    expect(normalizeFoodQuery("Karahi Paneer").canonicalConcept).toBe("kadai paneer");
    expect(normalizeFoodQuery("Kadai Paneer").canonicalConcept).toBe("kadai paneer");
  });

  it("handles common food typos", () => {
    expect(normalizeFoodQuery("paner tikka").canonicalConcept).toBe("paneer tikka");
    expect(normalizeFoodQuery("chicken biriyani").normalized).toBe("chicken biryani");
  });

  it("expands curated aliases for real dish names", () => {
    const aliases = getAliasesForDishName("Kadai Paneer (Special)");
    expect(aliases).toContain("paneer kadai");
    expect(aliases).toContain("kadhai paneer");
    expect(aliases).toContain("karahi paneer");
  });

  it("computes high fuzzy similarity for minor misspellings", () => {
    expect(diceSimilarity("paner", "paneer")).toBeGreaterThan(0.6);
    expect(diceSimilarity("dosa", "biryani")).toBeLessThan(0.2);
  });
});
