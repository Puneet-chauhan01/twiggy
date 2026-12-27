import type { AllergenStatus, DishVegType, UserDiet } from "@twiggy/shared";

/**
 * Hard diet constraint check.
 * Respects dataset fields `veg_type` ("veg" | "nonveg" | "egg") and `jain_friendly`.
 */
export function isDishAllowedForDiet(
  dish: { vegType: DishVegType; jainFriendly: boolean },
  diet: UserDiet
): boolean {
  switch (diet) {
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

/**
 * Hard allergen exclusion check (case-insensitive).
 * Returns `hasConflict: true` if any dish allergen matches a user allergen.
 * Empty `allergens` is reported as `"none_declared"` — NOT proof of allergen-free status.
 */
export function evaluateDishAllergens(
  dishAllergens: string[],
  userAllergens: string[]
): { hasConflict: boolean; matchingAllergens: string[]; allergenStatus: AllergenStatus } {
  const normalizedUser = new Set(userAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const normalizedDish = dishAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean);

  const matchingAllergens = normalizedDish.filter((a) => normalizedUser.has(a));
  const allergenStatus: AllergenStatus = normalizedDish.length > 0 ? "listed" : "none_declared";

  return {
    hasConflict: matchingAllergens.length > 0,
    matchingAllergens,
    allergenStatus,
  };
}
