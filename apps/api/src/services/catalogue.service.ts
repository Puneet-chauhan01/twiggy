import type { MenuQuery, RestaurantSearchQuery } from "@twiggy/shared";
import { evaluateDishAllergens, isDishAllowedForDiet } from "../domain/diet.js";
import { computeCentroid, estimateDeliveryEta, type Coordinates } from "../domain/eta.js";
import { AppError } from "../plugins/error-handler.js";
import type {
  CatalogueRepository,
  DishRow,
  RestaurantRow,
  UserCatalogueContext,
} from "../repositories/catalogue.repository.js";
import { DishSearchService } from "./dish-search.service.js";

function formatDish(dish: DishRow, userAllergens: string[]) {
  const allergenCheck = evaluateDishAllergens(dish.allergens, userAllergens);
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens: dish.allergens,
    allergenStatus: allergenCheck.allergenStatus,
    pricePaise: dish.pricePaise,
    priceRupees: Number((dish.pricePaise / 100).toFixed(2)),
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
  };
}

function formatRestaurant(
  restaurant: RestaurantRow,
  eta: ReturnType<typeof estimateDeliveryEta> | null
) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    orderable: restaurant.isOpen,
    priceBand: restaurant.priceBand,
    eta,
  };
}

export class CatalogueService {
  private readonly dishSearch: DishSearchService;

  constructor(private readonly repo: CatalogueRepository) {
    this.dishSearch = new DishSearchService(this.repo.getDb());
  }

  private async resolveUserLocation(
    context: UserCatalogueContext,
    targetCity?: string
  ): Promise<{ coords: Coordinates; isFallbackLocation: boolean } | null> {
    if (context.defaultAddress) {
      return {
        coords: { lat: context.defaultAddress.lat, lng: context.defaultAddress.lng },
        isFallbackLocation: false,
      };
    }

    const fallbackCity = targetCity ?? context.defaultCity;
    if (!fallbackCity) return null;

    const cityCoords = await this.repo.findCityCoordinates(fallbackCity);
    const centroid = computeCentroid(cityCoords);
    if (!centroid) return null;

    return {
      coords: centroid,
      isFallbackLocation: true,
    };
  }

  async searchRestaurants(userId: string, query: RestaurantSearchQuery) {
    const context = await this.repo.getUserContext(userId);
    const effectiveCity = query.city ?? context.defaultCity ?? undefined;

    const restaurants = await this.repo.findRestaurants({
      city: effectiveCity,
      cuisine: query.cuisine,
      minRating: query.minRating,
      includeClosed: query.includeClosed ?? false,
    });

    const maxPricePaise =
      query.maxPriceRupees !== undefined ? Math.round(query.maxPriceRupees * 100) : undefined;

    const dishes = await this.repo.findDishesForRestaurants(
      restaurants.map((r) => r.id),
      { maxPricePaise }
    );

    const dishesByRestaurant = new Map<string, DishRow[]>();
    for (const dish of dishes) {
      // Hard diet & allergen constraints enforced in code
      if (!isDishAllowedForDiet(dish, context.diet)) continue;
      if (query.vegOnly && dish.vegType !== "veg") continue;
      const allergenCheck = evaluateDishAllergens(dish.allergens, context.allergens);
      if (allergenCheck.hasConflict) continue;

      const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
      list.push(dish);
      dishesByRestaurant.set(dish.restaurantId, list);
    }

    const userLocation = await this.resolveUserLocation(context, effectiveCity);
    const searchTerm = query.query?.toLowerCase();

    const results = [];
    for (const restaurant of restaurants) {
      const safeDishes = dishesByRestaurant.get(restaurant.id) ?? [];
      if (safeDishes.length === 0) continue;

      const rankedMatches = searchTerm
        ? await this.dishSearch.rankDishes(safeDishes, query.query!)
        : safeDishes.map((dish) => ({ dish, score: 1, confidence: "broad" as const }));
      const matchingDishes = rankedMatches.map((r) => r.dish);

      const restaurantNameMatches = searchTerm
        ? restaurant.name.toLowerCase().includes(searchTerm) ||
          restaurant.cuisine.toLowerCase().includes(searchTerm)
        : true;

      if (searchTerm && !restaurantNameMatches && matchingDishes.length === 0) continue;

      const candidateDishes = matchingDishes.length > 0 ? matchingDishes : safeDishes;
      const minPrepMinutes = Math.min(...candidateDishes.map((d) => d.prepMinutes));

      const eta = userLocation
        ? estimateDeliveryEta({
            restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
            userCoords: userLocation.coords,
            prepMinutes: minPrepMinutes,
            isFallbackLocation: userLocation.isFallbackLocation,
          })
        : null;

      if (query.maxEtaMinutes !== undefined && eta && eta.totalMinutes > query.maxEtaMinutes) {
        continue;
      }

      results.push({
        ...formatRestaurant(restaurant, eta),
        matchingDishCount: candidateDishes.length,
        matchingDishes: candidateDishes.slice(0, 3).map((d) => formatDish(d, context.allergens)),
        minDishPricePaise: Math.min(...candidateDishes.map((d) => d.pricePaise)),
        minDishPriceRupees: Number(
          (Math.min(...candidateDishes.map((d) => d.pricePaise)) / 100).toFixed(2)
        ),
      });
    }

    results.sort((a, b) => {
      switch (query.sortBy) {
        case "eta":
          return (
            (a.eta?.totalMinutes ?? Number.MAX_SAFE_INTEGER) -
              (b.eta?.totalMinutes ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id)
          );
        case "name":
          return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
        case "price_band":
          return a.priceBand - b.priceBand || b.rating - a.rating || a.id.localeCompare(b.id);
        case "rating":
        default:
          return b.rating - a.rating || a.id.localeCompare(b.id);
      }
    });

    const total = results.length;
    const offset = (query.page - 1) * query.pageSize;
    const items = results.slice(offset, offset + query.pageSize);

    return {
      items,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
      appliedConstraints: {
        diet: context.diet,
        allergens: context.allergens,
        city: effectiveCity ?? null,
        includeClosed: query.includeClosed ?? false,
        defaultBudgetPaise: context.defaultBudgetPaise,
        defaultBudgetRupees: Number((context.defaultBudgetPaise / 100).toFixed(2)),
      },
    };
  }

  async getRestaurantById(userId: string, restaurantId: string) {
    const context = await this.repo.getUserContext(userId);
    const restaurant = await this.repo.findRestaurantById(restaurantId);
    if (!restaurant) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${restaurantId} not found`);
    }

    const userLocation = await this.resolveUserLocation(context, restaurant.city);
    const eta = userLocation
      ? estimateDeliveryEta({
          restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
          userCoords: userLocation.coords,
          prepMinutes: 0,
          isFallbackLocation: userLocation.isFallbackLocation,
        })
      : null;

    return {
      restaurant: formatRestaurant(restaurant, eta),
    };
  }

  async getMenu(userId: string, restaurantId: string, query: MenuQuery) {
    const context = await this.repo.getUserContext(userId);
    const restaurant = await this.repo.findRestaurantById(restaurantId);
    if (!restaurant) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${restaurantId} not found`);
    }

    const maxPricePaise =
      query.maxPriceRupees !== undefined ? Math.round(query.maxPriceRupees * 100) : undefined;

    const rawDishes = await this.repo.findDishesForRestaurants([restaurantId], {
      maxPricePaise,
      maxSpiceLevel: query.maxSpiceLevel,
    });

    const eligibleDishes = rawDishes.filter((dish) => {
      if (!isDishAllowedForDiet(dish, context.diet)) return false;
      if (query.vegOnly && dish.vegType !== "veg") return false;
      if (evaluateDishAllergens(dish.allergens, context.allergens).hasConflict) return false;
      return true;
    });

    const safeDishes = query.query
      ? (await this.dishSearch.rankDishes(eligibleDishes, query.query)).map((r) => r.dish)
      : eligibleDishes;

    const userLocation = await this.resolveUserLocation(context, restaurant.city);

    return {
      restaurant: formatRestaurant(
        restaurant,
        userLocation
          ? estimateDeliveryEta({
              restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
              userCoords: userLocation.coords,
              prepMinutes:
                safeDishes.length > 0 ? Math.min(...safeDishes.map((d) => d.prepMinutes)) : 0,
              isFallbackLocation: userLocation.isFallbackLocation,
            })
          : null
      ),
      dishes: safeDishes.map((d) => formatDish(d, context.allergens)),
      filteredOutCount: rawDishes.length - safeDishes.length,
      appliedConstraints: {
        diet: context.diet,
        allergens: context.allergens,
      },
    };
  }

  async getDishById(userId: string, dishId: string) {
    const context = await this.repo.getUserContext(userId);
    const dish = await this.repo.findDishById(dishId);
    if (!dish) {
      throw new AppError(404, "DISH_NOT_FOUND", `Dish ${dishId} not found`);
    }

    const restaurant = await this.repo.findRestaurantById(dish.restaurantId);
    const allergenCheck = evaluateDishAllergens(dish.allergens, context.allergens);
    const dietAllowed = isDishAllowedForDiet(dish, context.diet);

    return {
      dish: {
        ...formatDish(dish, context.allergens),
        eligibleForUser: dietAllowed && !allergenCheck.hasConflict && (restaurant?.isOpen ?? false),
        dietAllowed,
        allergenConflict: allergenCheck.hasConflict,
        matchingAllergens: allergenCheck.matchingAllergens,
        restaurantOrderable: restaurant?.isOpen ?? false,
      },
    };
  }
}
