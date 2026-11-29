import type { AIBreakdown, RoutingDecision } from './types';

export const AI_PASS_THRESHOLD = 0.8;
export const AI_REVIEW_MIN_THRESHOLD = 0.6;
export const MAX_VALID_GPS_M = 50;
export const GPS_REVIEW_M = 25;
export const MAX_TRAVEL_VELOCITY_KMH = 60;

/**
 * Deterministic routing gate implementing Policy Safeguard:
 * - Hard fraud triggers (daytime, duplicate pHash, >50m GPS, velocity >60 km/h on non-feeder poles, screen replay) -> FRAUD_REJECT
 * - Borderline score (0.60 - 0.80) or GPS 25-50m or foliage occlusion -> JE_REVIEW (never auto-rejected)
 * - >= 0.80 with clean checks -> PASS (starts 7-day citizen confirmation window)
 */
export function evaluateRepairDecision(
  breakdown: AIBreakdown,
  isFeederRepair = false
): { aiScore: number; decision: RoutingDecision; summary: string } {
  // Hard fraud checks
  if (breakdown.duplicate_phash_hit) {
    return {
      aiScore: 0.08,
      decision: 'FRAUD_REJECT',
      summary: 'Duplicate / recycled photo detected via 64-bit perceptual hash.',
    };
  }
  if (!breakdown.is_nighttime && breakdown.night_confidence >= 0.65) {
    return {
      aiScore: 0.14,
      decision: 'FRAUD_REJECT',
      summary: 'Daytime ambient lighting detected on a nighttime proof submission.',
    };
  }
  if (breakdown.suspected_screen_replay) {
    return {
      aiScore: 0.18,
      decision: 'FRAUD_REJECT',
      summary: 'Screen-replay / photo-of-monitor artifacts detected.',
    };
  }
  if (breakdown.gps_distance_m > MAX_VALID_GPS_M) {
    return {
      aiScore: 0.22,
      decision: 'FRAUD_REJECT',
      summary: `GPS mismatch: uploaded ${Math.round(breakdown.gps_distance_m)}m away from pole (limit ${MAX_VALID_GPS_M}m).`,
    };
  }
  if (!isFeederRepair && breakdown.velocity_anomaly && breakdown.travel_velocity_kmh > MAX_TRAVEL_VELOCITY_KMH) {
    return {
      aiScore: 0.25,
      decision: 'FRAUD_REJECT',
      summary: `Impossible travel velocity (${breakdown.travel_velocity_kmh} km/h between consecutive pole closures).`,
    };
  }
  if (!breakdown.light_is_on && breakdown.bloom_confidence >= 0.7) {
    return {
      aiScore: 0.29,
      decision: 'FRAUD_REJECT',
      summary: 'Nighttime scene confirmed, but streetlight luminaire appears unlit/dark.',
    };
  }

  // Weighted composite score
  const gpsScore =
    breakdown.gps_distance_m <= GPS_REVIEW_M
      ? 1.0
      : Math.max(0.4, 1 - (breakdown.gps_distance_m - GPS_REVIEW_M) / 50);

  const rawScore =
    (breakdown.is_nighttime ? 0.25 : 0) +
    (breakdown.light_is_on ? 0.35 * Math.max(0.6, breakdown.bloom_confidence) : 0.1) +
    0.2 * Math.max(0.4, breakdown.ocr_match_score) +
    0.2 * gpsScore;

  const clamped = Math.round(Math.min(0.99, Math.max(0.3, rawScore)) * 100) / 100;

  if (
    breakdown.foliage_or_glare_obscured ||
    breakdown.gps_distance_m > GPS_REVIEW_M ||
    (clamped >= AI_REVIEW_MIN_THRESHOLD && clamped < AI_PASS_THRESHOLD)
  ) {
    const safeReviewScore =
      clamped >= AI_PASS_THRESHOLD ? 0.72 : Math.max(AI_REVIEW_MIN_THRESHOLD, clamped);
    return {
      aiScore: safeReviewScore,
      decision: 'JE_REVIEW',
      summary:
        'Borderline confidence (foliage/glare/GPS drift). Routed to Junior Engineer human review.',
    };
  }

  if (clamped >= AI_PASS_THRESHOLD) {
    return {
      aiScore: clamped,
      decision: 'PASS',
      summary: 'Verified nighttime lit luminaire, pole match, and clean geofence.',
    };
  }

  return {
    aiScore: clamped,
    decision: 'FRAUD_REJECT',
    summary: breakdown.reasoning || 'Verification confidence below acceptable threshold (<0.60).',
  };
}

/**
 * 15% Lot-Quality Assurance Sampling (LQAS) batch evaluator:
 * - Minimum sample size = ceil(15% of silent tickets), minimum 1.
 * - If >= 1 sampled pole is found STILL_DARK on physical audit, the ENTIRE batch freezes (FROZEN_100PCT_AUDIT).
 * - Otherwise once sample_checked >= sample_required, batch releases cleanly (RELEASED).
 */
export function evaluateLqasBatch(
  ticketCount: number,
  sampleChecked: number,
  sampleFailed: number
): {
  sampleRequired: number;
  batchStatus: 'CONDITIONAL_14D' | 'SPOT_CHECKING' | 'RELEASED' | 'FROZEN_100PCT_AUDIT';
} {
  const sampleRequired = Math.max(1, Math.ceil(ticketCount * 0.15));
  if (sampleFailed >= 1) {
    return { sampleRequired, batchStatus: 'FROZEN_100PCT_AUDIT' };
  }
  if (sampleChecked >= sampleRequired && ticketCount > 0) {
    return { sampleRequired, batchStatus: 'RELEASED' };
  }
  if (sampleChecked > 0) {
    return { sampleRequired, batchStatus: 'SPOT_CHECKING' };
  }
  return { sampleRequired, batchStatus: 'CONDITIONAL_14D' };
}

/**
 * Computes Hamming distance between two 16-char hex 64-bit dHashes.
 */
export function hammingDistanceHex64(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    const xor = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    if (Number.isNaN(xor)) return 64;
    dist +=
      ((xor >> 0) & 1) + ((xor >> 1) & 1) + ((xor >> 2) & 1) + ((xor >> 3) & 1);
  }
  return dist;
}
