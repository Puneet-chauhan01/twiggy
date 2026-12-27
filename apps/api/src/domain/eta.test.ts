import { describe, expect, it } from "vitest";
import { computeCentroid, estimateDeliveryEta, haversineDistanceKm } from "./eta.js";

describe("ETA calculation", () => {
  it("computes zero distance for identical coordinates", () => {
    const pt = { lat: 12.9716, lng: 77.5946 };
    expect(haversineDistanceKm(pt, pt)).toBeCloseTo(0, 5);
  });

  it("computes reasonable distance between two Bengaluru points", () => {
    const a = { lat: 12.9716, lng: 77.5946 };
    const b = { lat: 13.0422, lng: 77.6135 };
    const km = haversineDistanceKm(a, b);
    expect(km).toBeGreaterThan(7);
    expect(km).toBeLessThan(9);
  });

  it("estimates ETA as prep_minutes + travel_minutes and marks fallback", () => {
    const eta = estimateDeliveryEta({
      restaurantCoords: { lat: 12.9716, lng: 77.5946 },
      userCoords: { lat: 13.0422, lng: 77.6135 },
      prepMinutes: 15,
      isFallbackLocation: true,
      speedKmh: 25,
    });
    expect(eta.prepMinutes).toBe(15);
    expect(eta.travelMinutes).toBeGreaterThan(0);
    expect(eta.totalMinutes).toBe(eta.prepMinutes + eta.travelMinutes);
    expect(eta.isFallbackLocation).toBe(true);
    expect(eta.note).toMatch(/fallback/i);
  });

  it("computes deterministic centroid", () => {
    const centroid = computeCentroid([
      { lat: 10, lng: 20 },
      { lat: 20, lng: 40 },
    ]);
    expect(centroid).toEqual({ lat: 15, lng: 30 });
    expect(computeCentroid([])).toBeNull();
  });
});
