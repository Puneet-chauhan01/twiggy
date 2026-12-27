import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import {
  cartItems,
  carts,
  dishes,
  orderConfirmations,
  orderEvents,
  orderItems,
  orders,
  restaurants,
  userAddresses,
  type Database,
} from "@twiggy/database";
import { evaluateDishAllergens, isDishAllowedForDiet } from "../domain/diet.js";
import { computeCentroid, estimateDeliveryEta } from "../domain/eta.js";
import { canCancelOrder } from "../domain/order-lifecycle.js";
import { AppError } from "../plugins/error-handler.js";
import { CatalogueRepository } from "../repositories/catalogue.repository.js";
import { hashToken } from "../utils/crypto.js";

export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const DELIVERY_FEE_PAISE = 3000; // ₹30 flat fee
export const HIGH_VALUE_APPROVAL_THRESHOLD_PAISE = 200000; // ₹2,000

function toRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export class CommerceService {
  private readonly catalogueRepo: CatalogueRepository;

  constructor(private readonly db: Database) {
    this.catalogueRepo = new CatalogueRepository(db);
  }

  private async getActiveCartRow(userId: string) {
    const rows = await this.db
      .select()
      .from(carts)
      .where(and(eq(carts.userId, userId), eq(carts.isActive, true)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getCart(userId: string) {
    const cart = await this.getActiveCartRow(userId);
    if (!cart) {
      return { cart: null };
    }

    const [restaurantRows, itemRows] = await Promise.all([
      this.db
        .select({
          id: restaurants.id,
          name: restaurants.name,
          city: restaurants.city,
          isOpen: restaurants.isOpen,
        })
        .from(restaurants)
        .where(eq(restaurants.id, cart.restaurantId))
        .limit(1),
      this.db
        .select({
          id: cartItems.id,
          dishId: cartItems.dishId,
          quantity: cartItems.quantity,
          unitPricePaise: cartItems.unitPricePaise,
          specialInstructions: cartItems.specialInstructions,
          dishName: dishes.name,
          vegType: dishes.vegType,
          jainFriendly: dishes.jainFriendly,
          allergens: dishes.allergens,
          prepMinutes: dishes.prepMinutes,
        })
        .from(cartItems)
        .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
        .where(eq(cartItems.cartId, cart.id))
        .orderBy(asc(cartItems.createdAt)),
    ]);

    const subtotalPaise = itemRows.reduce(
      (sum, item) => sum + item.unitPricePaise * item.quantity,
      0
    );

    return {
      cart: {
        id: cart.id,
        userId: cart.userId,
        restaurant: restaurantRows[0] ?? null,
        version: cart.version,
        items: itemRows.map((item) => ({
          id: item.id,
          dishId: item.dishId,
          dishName: item.dishName,
          vegType: item.vegType,
          jainFriendly: item.jainFriendly,
          allergens: item.allergens,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          unitPriceRupees: toRupees(item.unitPricePaise),
          lineTotalPaise: item.unitPricePaise * item.quantity,
          lineTotalRupees: toRupees(item.unitPricePaise * item.quantity),
          specialInstructions: item.specialInstructions,
        })),
        subtotalPaise,
        subtotalRupees: toRupees(subtotalPaise),
        deliveryFeePaise: itemRows.length > 0 ? DELIVERY_FEE_PAISE : 0,
        deliveryFeeRupees: toRupees(itemRows.length > 0 ? DELIVERY_FEE_PAISE : 0),
        totalPaise: itemRows.length > 0 ? subtotalPaise + DELIVERY_FEE_PAISE : 0,
        totalRupees: toRupees(itemRows.length > 0 ? subtotalPaise + DELIVERY_FEE_PAISE : 0),
      },
    };
  }

  private async assertDishEligibleForUser(userId: string, dishId: string) {
    const context = await this.catalogueRepo.getUserContext(userId);
    const dishRows = await this.db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    const dish = dishRows[0];
    if (!dish) {
      throw new AppError(404, "DISH_NOT_FOUND", `Dish ${dishId} not found`);
    }

    const restaurantRows = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);
    const restaurant = restaurantRows[0];
    if (!restaurant) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${dish.restaurantId} not found`);
    }

    if (!restaurant.isOpen) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `Restaurant ${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders`
      );
    }

    if (!isDishAllowedForDiet(dish, context.diet)) {
      throw new AppError(
        422,
        "DIET_VIOLATION",
        `Dish "${dish.name}" (${dish.vegType}, jainFriendly=${dish.jainFriendly}) is not allowed for your diet (${context.diet})`
      );
    }

    const allergenCheck = evaluateDishAllergens(dish.allergens, context.allergens);
    if (allergenCheck.hasConflict) {
      throw new AppError(
        422,
        "ALLERGEN_CONFLICT",
        `Dish "${dish.name}" contains restricted allergen(s): ${allergenCheck.matchingAllergens.join(", ")}`,
        { matchingAllergens: allergenCheck.matchingAllergens }
      );
    }

    return { dish, restaurant, context };
  }

  async addItem(
    userId: string,
    input: {
      dishId: string;
      quantity: number;
      specialInstructions?: string;
      replaceQuantity?: boolean;
      clearExistingCart?: boolean;
    }
  ) {
    const { dish, restaurant } = await this.assertDishEligibleForUser(userId, input.dishId);

    await this.db.transaction(async (tx) => {
      let [cart] = await tx
        .select()
        .from(carts)
        .where(and(eq(carts.userId, userId), eq(carts.isActive, true)))
        .limit(1);

      if (cart && input.clearExistingCart) {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
        await tx
          .update(carts)
          .set({ isActive: false, version: sql`${carts.version} + 1`, updatedAt: new Date() })
          .where(eq(carts.id, cart.id));
        cart = undefined;
      }

      if (cart && cart.restaurantId !== restaurant.id) {
        throw new AppError(
          409,
          "DIFFERENT_RESTAURANT",
          `Your active cart contains items from restaurant ${cart.restaurantId}. Clear your cart before adding items from ${restaurant.id}.`
        );
      }

      if (!cart) {
        [cart] = await tx
          .insert(carts)
          .values({
            userId,
            restaurantId: restaurant.id,
            version: 1,
            isActive: true,
          })
          .returning();
      } else {
        await tx
          .update(carts)
          .set({ version: sql`${carts.version} + 1`, updatedAt: new Date() })
          .where(eq(carts.id, cart.id));
      }

      if (!cart) {
        throw new AppError(500, "CART_CREATE_FAILED", "Failed to create cart");
      }

      const [existingItem] = await tx
        .select()
        .from(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)))
        .limit(1);

      if (existingItem) {
        const nextQty = input.replaceQuantity ? input.quantity : existingItem.quantity + input.quantity;
        await tx
          .update(cartItems)
          .set({
            quantity: nextQty,
            unitPricePaise: dish.pricePaise,
            ...(input.specialInstructions !== undefined
              ? { specialInstructions: input.specialInstructions }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(cartItems.id, existingItem.id));
      } else {
        await tx.insert(cartItems).values({
          cartId: cart.id,
          dishId: dish.id,
          quantity: input.quantity,
          unitPricePaise: dish.pricePaise,
          specialInstructions: input.specialInstructions ?? null,
        });
      }
    });

    return this.getCart(userId);
  }

  async updateItemQuantity(userId: string, itemId: string, quantity: number) {
    const cart = await this.getActiveCartRow(userId);
    if (!cart) {
      throw new AppError(404, "CART_NOT_FOUND", "Active cart not found");
    }

    const [item] = await this.db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)))
      .limit(1);

    if (!item) {
      throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
    }

    // Revalidate diet, allergen, and restaurant open status
    const { dish } = await this.assertDishEligibleForUser(userId, item.dishId);

    await this.db.transaction(async (tx) => {
      await tx
        .update(cartItems)
        .set({ quantity, unitPricePaise: dish.pricePaise, updatedAt: new Date() })
        .where(and(eq(cartItems.id, item.id), eq(cartItems.cartId, cart.id)));

      await tx
        .update(carts)
        .set({ version: sql`${carts.version} + 1`, updatedAt: new Date() })
        .where(eq(carts.id, cart.id));
    });

    return this.getCart(userId);
  }

  async removeItem(userId: string, itemId: string) {
    const cart = await this.getActiveCartRow(userId);
    if (!cart) {
      throw new AppError(404, "CART_NOT_FOUND", "Active cart not found");
    }

    const deleted = await this.db.transaction(async (tx) => {
      const rows = await tx
        .delete(cartItems)
        .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)))
        .returning({ id: cartItems.id });

      if (rows.length > 0) {
        await tx
          .update(carts)
          .set({ version: sql`${carts.version} + 1`, updatedAt: new Date() })
          .where(eq(carts.id, cart.id));
      }
      return rows;
    });

    if (deleted.length === 0) {
      throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
    }

    return this.getCart(userId);
  }

  async clearCart(userId: string) {
    const cart = await this.getActiveCartRow(userId);
    if (!cart) {
      return { ok: true, cart: null };
    }

    await this.db.transaction(async (tx) => {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({ isActive: false, version: sql`${carts.version} + 1`, updatedAt: new Date() })
        .where(eq(carts.id, cart.id));
    });

    return { ok: true, cart: null };
  }

  async previewCheckout(userId: string, options?: { addressId?: string }) {
    const cart = await this.getActiveCartRow(userId);
    if (!cart) {
      throw new AppError(400, "EMPTY_CART", "Your cart is empty");
    }

    const items = await this.db
      .select({
        cartItemId: cartItems.id,
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        dishName: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        pricePaise: dishes.pricePaise,
        prepMinutes: dishes.prepMinutes,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id));

    if (items.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Your cart is empty");
    }

    const context = await this.catalogueRepo.getUserContext(userId);
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (!restaurant || !restaurant.isOpen) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        "This restaurant is closed and cannot accept orders"
      );
    }

    // Revalidate every item against current user profile & catalogue
    let subtotalPaise = 0;
    let maxPrepMinutes = 0;
    for (const item of items) {
      if (!isDishAllowedForDiet(item, context.diet)) {
        throw new AppError(
          422,
          "DIET_VIOLATION",
          `Item "${item.dishName}" violates your diet preference (${context.diet})`
        );
      }
      const allergenCheck = evaluateDishAllergens(item.allergens, context.allergens);
      if (allergenCheck.hasConflict) {
        throw new AppError(
          422,
          "ALLERGEN_CONFLICT",
          `Item "${item.dishName}" contains restricted allergen(s): ${allergenCheck.matchingAllergens.join(", ")}`
        );
      }
      subtotalPaise += item.pricePaise * item.quantity;
      maxPrepMinutes = Math.max(maxPrepMinutes, item.prepMinutes);
    }

    const deliveryFeePaise = DELIVERY_FEE_PAISE;
    const totalPaise = subtotalPaise + deliveryFeePaise;
    const requiresBudgetAck = totalPaise > context.defaultBudgetPaise;
    const requiresHighValueApproval = totalPaise > HIGH_VALUE_APPROVAL_THRESHOLD_PAISE;

    // Resolve ETA
    let userCoords = context.defaultAddress
      ? { lat: context.defaultAddress.lat, lng: context.defaultAddress.lng }
      : null;
    let isFallbackLocation = false;
    if (options?.addressId) {
      const [addr] = await this.db
        .select({ lat: userAddresses.lat, lng: userAddresses.lng })
        .from(userAddresses)
        .where(and(eq(userAddresses.id, options.addressId), eq(userAddresses.userId, userId)))
        .limit(1);
      if (!addr) {
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Selected delivery address not found");
      }
      userCoords = { lat: addr.lat, lng: addr.lng };
    }
    if (!userCoords) {
      const cityCoords = await this.catalogueRepo.findCityCoordinates(restaurant.city);
      userCoords = computeCentroid(cityCoords);
      isFallbackLocation = true;
    }

    const eta = userCoords
      ? estimateDeliveryEta({
          restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
          userCoords,
          prepMinutes: maxPrepMinutes,
          isFallbackLocation,
        })
      : null;

    const confirmationId = `cfm_${randomBytes(24).toString("hex")}`;
    const tokenHash = hashToken(confirmationId);
    const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

    await this.db.insert(orderConfirmations).values({
      userId,
      cartId: cart.id,
      tokenHash,
      cartVersion: cart.version,
      totalPaise,
      requiresBudgetAck,
      requiresHighValueApproval,
      approvedAt: requiresBudgetAck || requiresHighValueApproval ? null : new Date(),
      expiresAt,
    });

    const summaryLines = items.map(
      (i) => `${i.quantity}x ${i.dishName} (₹${toRupees(i.pricePaise * i.quantity)})`
    );

    return {
      confirmationId,
      expiresAt: expiresAt.toISOString(),
      cartVersion: cart.version,
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
      },
      items: items.map((i) => ({
        dishId: i.dishId,
        dishName: i.dishName,
        quantity: i.quantity,
        unitPricePaise: i.pricePaise,
        unitPriceRupees: toRupees(i.pricePaise),
        lineTotalPaise: i.pricePaise * i.quantity,
        lineTotalRupees: toRupees(i.pricePaise * i.quantity),
      })),
      subtotalPaise,
      subtotalRupees: toRupees(subtotalPaise),
      deliveryFeePaise,
      deliveryFeeRupees: toRupees(deliveryFeePaise),
      totalPaise,
      totalRupees: toRupees(totalPaise),
      defaultBudgetPaise: context.defaultBudgetPaise,
      defaultBudgetRupees: toRupees(context.defaultBudgetPaise),
      requiresBudgetAck,
      requiresHighValueApproval,
      approvalRequired: requiresBudgetAck || requiresHighValueApproval,
      eta,
      summary: `Order from ${restaurant.name}: ${summaryLines.join(", ")}. Total: ₹${toRupees(totalPaise)} (incl. ₹${toRupees(deliveryFeePaise)} delivery).`,
    };
  }

  async approveCheckout(
    userId: string,
    input: { confirmationId: string; acknowledgeOverBudget?: boolean; acknowledgeHighValue?: boolean }
  ) {
    const tokenHash = hashToken(input.confirmationId);
    const [confirmation] = await this.db
      .select()
      .from(orderConfirmations)
      .where(
        and(eq(orderConfirmations.tokenHash, tokenHash), eq(orderConfirmations.userId, userId))
      )
      .limit(1);

    if (!confirmation) {
      throw new AppError(404, "CONFIRMATION_NOT_FOUND", "Checkout confirmation not found");
    }
    if (confirmation.consumedAt) {
      throw new AppError(409, "CONFIRMATION_ALREADY_USED", "This confirmation has already been used");
    }
    if (confirmation.expiresAt.getTime() < Date.now()) {
      throw new AppError(410, "CONFIRMATION_EXPIRED", "This confirmation has expired");
    }

    const [cart] = await this.db
      .select()
      .from(carts)
      .where(and(eq(carts.id, confirmation.cartId), eq(carts.userId, userId)))
      .limit(1);

    if (!cart || !cart.isActive || cart.version !== confirmation.cartVersion) {
      throw new AppError(
        409,
        "CART_CHANGED",
        "Your cart has changed since preview. Please preview again."
      );
    }

    if (confirmation.requiresBudgetAck && !input.acknowledgeOverBudget) {
      throw new AppError(
        422,
        "BUDGET_ACK_REQUIRED",
        "Explicit acknowledgement is required for an over-budget order"
      );
    }
    if (confirmation.requiresHighValueApproval && !input.acknowledgeHighValue) {
      throw new AppError(
        422,
        "HIGH_VALUE_APPROVAL_REQUIRED",
        "Explicit approval is required for orders exceeding ₹2,000"
      );
    }

    const approvedAt = new Date();
    await this.db
      .update(orderConfirmations)
      .set({ approvedAt })
      .where(eq(orderConfirmations.id, confirmation.id));

    return {
      ok: true,
      approvedAt: approvedAt.toISOString(),
    };
  }

  async placeOrder(userId: string, input: { confirmationId: string; addressId?: string }) {
    const tokenHash = hashToken(input.confirmationId);

    const createdOrder = await this.db.transaction(async (tx) => {
      // Atomically lock and consume the confirmation only if unused, unexpired, and owned by user
      const [confirmation] = await tx
        .select()
        .from(orderConfirmations)
        .where(
          and(eq(orderConfirmations.tokenHash, tokenHash), eq(orderConfirmations.userId, userId))
        )
        .limit(1);

      if (!confirmation) {
        throw new AppError(404, "CONFIRMATION_NOT_FOUND", "Checkout confirmation not found");
      }
      if (confirmation.consumedAt) {
        throw new AppError(
          409,
          "CONFIRMATION_ALREADY_USED",
          "This confirmation has already been used"
        );
      }
      if (confirmation.expiresAt.getTime() < Date.now()) {
        throw new AppError(410, "CONFIRMATION_EXPIRED", "This confirmation has expired");
      }

      if (
        (confirmation.requiresBudgetAck || confirmation.requiresHighValueApproval) &&
        !confirmation.approvedAt
      ) {
        throw new AppError(
          422,
          "APPROVAL_REQUIRED",
          "Explicit approval is required before placing this order"
        );
      }

      const [cart] = await tx
        .select()
        .from(carts)
        .where(and(eq(carts.id, confirmation.cartId), eq(carts.userId, userId)))
        .limit(1);

      if (!cart || !cart.isActive || cart.version !== confirmation.cartVersion) {
        throw new AppError(
          409,
          "CART_CHANGED",
          "Your cart has changed since preview. Please preview again."
        );
      }

      const items = await tx
        .select({
          dishId: cartItems.dishId,
          quantity: cartItems.quantity,
          dishName: dishes.name,
          vegType: dishes.vegType,
          jainFriendly: dishes.jainFriendly,
          allergens: dishes.allergens,
          pricePaise: dishes.pricePaise,
          prepMinutes: dishes.prepMinutes,
        })
        .from(cartItems)
        .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
        .where(eq(cartItems.cartId, cart.id));

      if (items.length === 0) {
        throw new AppError(400, "EMPTY_CART", "Cannot place an order with an empty cart");
      }

      const [restaurant] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, cart.restaurantId))
        .limit(1);

      if (!restaurant || !restaurant.isOpen) {
        throw new AppError(
          409,
          "RESTAURANT_CLOSED",
          "This restaurant is closed and cannot accept orders"
        );
      }

      const subtotalPaise = items.reduce((sum, i) => sum + i.pricePaise * i.quantity, 0);
      const totalPaise = subtotalPaise + DELIVERY_FEE_PAISE;
      if (totalPaise !== confirmation.totalPaise) {
        throw new AppError(
          409,
          "TOTAL_MISMATCH",
          "Order total changed since preview. Please preview again."
        );
      }

      // Resolve delivery address snapshot
      let deliverySnapshot: Record<string, unknown>;
      let deliveryLat = restaurant.lat;
      let deliveryLng = restaurant.lng;

      if (input.addressId) {
        const [addr] = await tx
          .select()
          .from(userAddresses)
          .where(and(eq(userAddresses.id, input.addressId), eq(userAddresses.userId, userId)))
          .limit(1);
        if (!addr) {
          throw new AppError(404, "ADDRESS_NOT_FOUND", "Selected delivery address not found");
        }
        deliveryLat = addr.lat;
        deliveryLng = addr.lng;
        deliverySnapshot = {
          label: addr.label,
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          city: addr.city,
          postalCode: addr.postalCode,
        };
      } else {
        const [defaultAddr] = await tx
          .select()
          .from(userAddresses)
          .where(eq(userAddresses.userId, userId))
          .orderBy(desc(userAddresses.isDefault), asc(userAddresses.createdAt))
          .limit(1);
        if (defaultAddr) {
          deliveryLat = defaultAddr.lat;
          deliveryLng = defaultAddr.lng;
          deliverySnapshot = {
            label: defaultAddr.label,
            addressLine1: defaultAddr.addressLine1,
            addressLine2: defaultAddr.addressLine2,
            city: defaultAddr.city,
            postalCode: defaultAddr.postalCode,
          };
        } else {
          deliverySnapshot = {
            label: "City fallback",
            city: restaurant.city,
            isFallback: true,
          };
        }
      }

      // Conditional atomic consumption to prevent concurrent double-placement
      const consumedRows = await tx
        .update(orderConfirmations)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(orderConfirmations.id, confirmation.id),
            isNull(orderConfirmations.consumedAt)
          )
        )
        .returning({ id: orderConfirmations.id });

      if (consumedRows.length === 0) {
        throw new AppError(
          409,
          "CONFIRMATION_ALREADY_USED",
          "This confirmation has already been used"
        );
      }

      const maxPrepMinutes = Math.max(...items.map((i) => i.prepMinutes));
      const eta = estimateDeliveryEta({
        restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
        userCoords: { lat: deliveryLat, lng: deliveryLng },
        prepMinutes: maxPrepMinutes,
        isFallbackLocation: Boolean(deliverySnapshot.isFallback),
      });

      const [order] = await tx
        .insert(orders)
        .values({
          userId,
          restaurantId: restaurant.id,
          confirmationId: confirmation.id,
          status: "placed",
          subtotalPaise,
          deliveryFeePaise: DELIVERY_FEE_PAISE,
          totalPaise,
          deliveryAddressSnapshot: deliverySnapshot,
          deliveryLat,
          deliveryLng,
          estimatedDeliveryMinutes: eta.totalMinutes,
        })
        .returning();

      if (!order) {
        throw new AppError(500, "ORDER_CREATE_FAILED", "Failed to create order");
      }

      await tx.insert(orderItems).values(
        items.map((i) => ({
          orderId: order.id,
          dishId: i.dishId,
          dishNameSnapshot: i.dishName,
          vegTypeSnapshot: i.vegType,
          quantity: i.quantity,
          unitPricePaise: i.pricePaise,
          lineTotalPaise: i.pricePaise * i.quantity,
        }))
      );

      await tx.insert(orderEvents).values({
        orderId: order.id,
        fromStatus: null,
        toStatus: "placed",
        note: "Order placed",
      });

      // Close active cart only after successful order creation
      await tx
        .update(carts)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(carts.id, cart.id));

      return order;
    });

    return this.getOrderById(userId, createdOrder.id);
  }

  async listOrders(userId: string) {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt));

    return {
      orders: rows.map((o) => ({
        ...o,
        subtotalRupees: toRupees(o.subtotalPaise),
        deliveryFeeRupees: toRupees(o.deliveryFeePaise),
        totalRupees: toRupees(o.totalPaise),
      })),
    };
  }

  async getOrderById(userId: string, orderId: string) {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);

    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    const [items, events] = await Promise.all([
      this.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
      this.db
        .select()
        .from(orderEvents)
        .where(eq(orderEvents.orderId, order.id))
        .orderBy(asc(orderEvents.createdAt)),
    ]);

    return {
      order: {
        ...order,
        subtotalRupees: toRupees(order.subtotalPaise),
        deliveryFeeRupees: toRupees(order.deliveryFeePaise),
        totalRupees: toRupees(order.totalPaise),
        items: items.map((i) => ({
          ...i,
          unitPriceRupees: toRupees(i.unitPricePaise),
          lineTotalRupees: toRupees(i.lineTotalPaise),
        })),
        events,
      },
    };
  }

  async cancelOrder(userId: string, orderId: string, reason?: string) {
    await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
        .limit(1);

      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      if (!canCancelOrder(order.status)) {
        throw new AppError(
          409,
          "ORDER_CANNOT_CANCEL",
          `Order in status "${order.status}" cannot be cancelled`
        );
      }

      await tx
        .update(orders)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(orders.id, order.id));

      await tx.insert(orderEvents).values({
        orderId: order.id,
        fromStatus: order.status,
        toStatus: "cancelled",
        note: reason ?? "Cancelled by user",
      });
    });

    return this.getOrderById(userId, orderId);
  }
}
