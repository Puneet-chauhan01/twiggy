import { and, asc, desc, eq, gte, ilike, inArray, lte } from "drizzle-orm";
import {
  dishes,
  restaurants,
  userAddresses,
  userAllergens,
  userProfiles,
  type Database,
} from "@twiggy/database";
import type { UserDiet } from "@twiggy/shared";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

export interface UserCatalogueContext {
  diet: UserDiet;
  defaultCity: string | null;
  defaultBudgetPaise: number;
  allergens: string[];
  defaultAddress: {
    lat: number;
    lng: number;
    city: string;
  } | null;
}

export class CatalogueRepository {
  constructor(private readonly db: Database) {}

  getDb(): Database {
    return this.db;
  }

  async getUserContext(userId: string): Promise<UserCatalogueContext> {
    const [profileRows, allergenRows, addressRows] = await Promise.all([
      this.db
        .select({
          diet: userProfiles.diet,
          defaultCity: userProfiles.defaultCity,
          defaultBudgetPaise: userProfiles.defaultBudgetPaise,
        })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .limit(1),
      this.db
        .select({ allergen: userAllergens.allergen })
        .from(userAllergens)
        .where(eq(userAllergens.userId, userId)),
      this.db
        .select({
          lat: userAddresses.lat,
          lng: userAddresses.lng,
          city: userAddresses.city,
          isDefault: userAddresses.isDefault,
        })
        .from(userAddresses)
        .where(eq(userAddresses.userId, userId))
        .orderBy(desc(userAddresses.isDefault), asc(userAddresses.createdAt))
        .limit(1),
    ]);

    const profile = profileRows[0];
    const addr = addressRows[0];

    return {
      diet: profile?.diet ?? "veg",
      defaultCity: profile?.defaultCity ?? null,
      defaultBudgetPaise: profile?.defaultBudgetPaise ?? 50000,
      allergens: allergenRows.map((a) => a.allergen),
      defaultAddress: addr ? { lat: addr.lat, lng: addr.lng, city: addr.city } : null,
    };
  }

  async findRestaurants(filters: {
    city?: string;
    cuisine?: string;
    minRating?: number;
    includeClosed?: boolean;
  }): Promise<RestaurantRow[]> {
    const conditions = [];
    if (filters.city) {
      conditions.push(ilike(restaurants.city, filters.city));
    }
    if (filters.cuisine) {
      conditions.push(ilike(restaurants.cuisine, `%${filters.cuisine}%`));
    }
    if (filters.minRating !== undefined) {
      conditions.push(gte(restaurants.rating, filters.minRating));
    }
    if (!filters.includeClosed) {
      conditions.push(eq(restaurants.isOpen, true));
    }

    return this.db
      .select()
      .from(restaurants)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(restaurants.rating), asc(restaurants.id));
  }

  async findRestaurantById(restaurantId: string): Promise<RestaurantRow | null> {
    const rows = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    return rows[0] ?? null;
  }

  async findCityCoordinates(city: string): Promise<{ lat: number; lng: number }[]> {
    return this.db
      .select({ lat: restaurants.lat, lng: restaurants.lng })
      .from(restaurants)
      .where(ilike(restaurants.city, city));
  }

  async findDishesForRestaurants(
    restaurantIds: string[],
    filters?: {
      maxPricePaise?: number;
      maxSpiceLevel?: number;
    }
  ): Promise<DishRow[]> {
    if (restaurantIds.length === 0) return [];
    const conditions = [inArray(dishes.restaurantId, restaurantIds)];
    if (filters?.maxPricePaise !== undefined) {
      conditions.push(lte(dishes.pricePaise, filters.maxPricePaise));
    }
    if (filters?.maxSpiceLevel !== undefined) {
      conditions.push(lte(dishes.spiceLevel, filters.maxSpiceLevel));
    }

    return this.db
      .select()
      .from(dishes)
      .where(and(...conditions))
      .orderBy(asc(dishes.restaurantId), asc(dishes.pricePaise), asc(dishes.id));
  }

  async findDishById(dishId: string): Promise<DishRow | null> {
    const rows = await this.db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    return rows[0] ?? null;
  }
}
