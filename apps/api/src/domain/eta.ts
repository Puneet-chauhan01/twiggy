import type { EtaEstimate } from "@twiggy/shared";

export const DEFAULT_DELIVERY_SPEED_KMH = 25;
const EARTH_RADIUS_KM = 6371;

export interface Coordinates {
  lat: number;
  lng: number;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes straight-line (great-circle) Haversine distance in kilometers.
 * This is an approximation and NOT road navigation distance.
 */
export function haversineDistanceKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Computes deterministic city centroid coordinates from restaurant records.
 * Used as a fallback location when an evaluation or new user has no saved address.
 */
export function computeCentroid(coords: Coordinates[]): Coordinates | null {
  if (coords.length === 0) return null;
  let latSum = 0;
  let lngSum = 0;
  for (const c of coords) {
    latSum += c.lat;
    lngSum += c.lng;
  }
  return {
    lat: latSum / coords.length,
    lng: lngSum / coords.length,
  };
}

/**
 * Estimates delivery time as: prep_minutes + ceil((haversineKm / speedKmh) * 60).
 */
export function estimateDeliveryEta(params: {
  restaurantCoords: Coordinates;
  userCoords: Coordinates;
  prepMinutes: number;
  isFallbackLocation: boolean;
  speedKmh?: number;
}): EtaEstimate {
  const speedKmh = params.speedKmh ?? DEFAULT_DELIVERY_SPEED_KMH;
  const rawDistance = haversineDistanceKm(params.restaurantCoords, params.userCoords);
  const distanceKm = Number(rawDistance.toFixed(2));
  const travelMinutes = rawDistance === 0 ? 0 : Math.ceil((rawDistance / speedKmh) * 60);
  const totalMinutes = params.prepMinutes + travelMinutes;

  return {
    distanceKm,
    prepMinutes: params.prepMinutes,
    travelMinutes,
    totalMinutes,
    isFallbackLocation: params.isFallbackLocation,
    note: params.isFallbackLocation
      ? `Haversine estimate at ${speedKmh} km/h using city centroid fallback (not road distance).`
      : `Haversine estimate at ${speedKmh} km/h (not road distance).`,
  };
}
