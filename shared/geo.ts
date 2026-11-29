import type { Pole, WorkOrder } from './types';

const EARTH_RADIUS_M = 6371000;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine distance in meters between two WGS84 coordinates.
 */
export function metersBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_M * c * 100) / 100;
}

/**
 * Travel velocity in km/h between two GPS points separated by elapsedMs.
 */
export function kmhBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  elapsedMs: number
): number {
  if (elapsedMs <= 0) return 0;
  const distKm = metersBetween(lat1, lon1, lat2, lon2) / 1000;
  const hours = elapsedMs / 3600000;
  if (hours < 0.0005) return distKm > 0.05 ? 999 : 0;
  return Math.round((distKm / hours) * 10) / 10;
}

/**
 * Returns up to `limit` nearest poles within `maxRadiusM` sorted ascending by distance.
 */
export function findNearestPoles(
  lat: number,
  lon: number,
  poles: Pole[],
  maxRadiusM = 200,
  limit = 3
): Array<{ pole: Pole; distance_m: number }> {
  return poles
    .map((pole) => ({ pole, distance_m: metersBetween(lat, lon, pole.lat, pole.lon) }))
    .filter((item) => item.distance_m <= maxRadiusM)
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, limit);
}

/**
 * 15-meter clustering rule:
 * Only merges into an open WorkOrder if BOTH:
 * 1. It resolves to the exact same Pole ID (or falls strictly <= 15m from that pole), AND
 * 2. That WorkOrder is still open/active (not finalized/closed).
 * Adjacent poles > 15m away stay separate.
 */
export function findClusterableWorkOrder(
  pole: Pole,
  complaintLat: number | undefined,
  complaintLon: number | undefined,
  openOrders: WorkOrder[]
): WorkOrder | null {
  const closedStates = new Set([
    'CLOSED_VERIFIED',
    'PAYOUT_ELIGIBLE',
  ]);
  const distToPole =
    complaintLat !== undefined && complaintLon !== undefined
      ? metersBetween(complaintLat, complaintLon, pole.lat, pole.lon)
      : 0;

  if (distToPole > 15) {
    // Still assign to the resolved pole, but only bundle if the resolved pole itself already has an open order
  }

  return (
    openOrders.find(
      (wo) => wo.pole_id === pole.pole_id && !closedStates.has(wo.status)
    ) ?? null
  );
}

/**
 * Feeder Outage Guard:
 * Detects when >= 3 distinct poles on the same electrical feeder have active faults or reopens,
 * indicating a upstream DISCOM / CCMS feeder trip rather than isolated single-pole negligence.
 */
export function detectFeederOutage(
  targetFeederId: string,
  allPoles: Pole[],
  openOrders: WorkOrder[]
): { isFeederOutage: boolean; affectedPolesCount: number } {
  const feederPoleIds = new Set(
    allPoles.filter((p) => p.feeder_id === targetFeederId).map((p) => p.pole_id)
  );
  const activeStatuses = new Set([
    'ASSIGNED_WORK_ORDER',
    'FEEDER_DISCOM_CHECK',
    'REOPENED_ESCALATED',
    'FRAUD_HOLD',
  ]);
  const affectedPoleIds = new Set(
    openOrders
      .filter((wo) => feederPoleIds.has(wo.pole_id) && activeStatuses.has(wo.status))
      .map((wo) => wo.pole_id)
  );
  return {
    isFeederOutage: affectedPoleIds.size >= 3,
    affectedPolesCount: affectedPoleIds.size,
  };
}
