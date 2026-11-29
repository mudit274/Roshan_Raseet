import { describe, expect, it } from 'vitest';
import {
  detectFeederOutage,
  findClusterableWorkOrder,
  kmhBetween,
  metersBetween,
} from '../shared/geo';
import { resolvePoleFromGazetteer } from '../shared/poleFinder';
import {
  evaluateLqasBatch,
  evaluateRepairDecision,
  hammingDistanceHex64,
} from '../shared/workflow';
import {
  maskPhone,
  normalizeIndianPhone,
  signCaptureNonce,
  signStaffSession,
  verifyCaptureNonce,
  verifyStaffSession,
} from '../netlify/functions/_lib/auth';
import type { AIBreakdown, Pole, WorkOrder } from '../shared/types';

const TEST_POLES: Pole[] = [
  {
    pole_id: 'PAT-W12-P014',
    ward_id: 'PAT-W12',
    ward_name: 'Ward 12',
    city: 'Patna',
    stencil_code: 'P-14',
    feeder_id: 'FEEDER-PAT-A',
    lat: 25.6093,
    lon: 85.1376,
    landmark_names: ['Sharma Kirana Store', 'Sharma Store', 'शर्मा स्टोर'],
    contract_mode: 'AMC_ESCROW',
    assigned_contractor_id: 'CON-01',
    status: 'LIT',
  },
  {
    pole_id: 'PAT-W12-P015',
    ward_id: 'PAT-W12',
    ward_name: 'Ward 12',
    city: 'Patna',
    stencil_code: 'P-15',
    feeder_id: 'FEEDER-PAT-A',
    lat: 25.60947,
    lon: 85.13762,
    landmark_names: ['Sai Mandir Gate', 'साईं मंदिर गेट'],
    contract_mode: 'AMC_ESCROW',
    assigned_contractor_id: 'CON-01',
    status: 'LIT',
  },
  {
    pole_id: 'PAT-W12-P016',
    ward_id: 'PAT-W12',
    ward_name: 'Ward 12',
    city: 'Patna',
    stencil_code: 'P-16',
    feeder_id: 'FEEDER-PAT-A',
    lat: 25.60966,
    lon: 85.13764,
    landmark_names: ['Metro Pillar 42'],
    contract_mode: 'AMC_ESCROW',
    assigned_contractor_id: 'CON-01',
    status: 'LIT',
  },
];

const cleanBreakdown: AIBreakdown = {
  is_nighttime: true,
  night_confidence: 0.94,
  light_is_on: true,
  bloom_confidence: 0.91,
  detected_pole_text: 'P-14',
  ocr_match_score: 0.92,
  suspected_screen_replay: false,
  foliage_or_glare_obscured: false,
  gps_distance_m: 6,
  duplicate_phash_hit: false,
  travel_velocity_kmh: 18,
  velocity_anomaly: false,
  reasoning: 'Clear lit night pole.',
};

describe('Spatial clustering, Pole Finder & Feeder Guard', () => {
  it('keeps Pole 14 and Pole 15 > 15m apart so adjacent poles do not merge', () => {
    const dist = metersBetween(
      TEST_POLES[0].lat,
      TEST_POLES[0].lon,
      TEST_POLES[1].lat,
      TEST_POLES[1].lon
    );
    expect(dist).toBeGreaterThan(15);

    const openWo14: WorkOrder = {
      wo_id: 'WO-14',
      pole_id: 'PAT-W12-P014',
      contractor_id: 'CON-01',
      status: 'ASSIGNED_WORK_ORDER',
      complaint_count: 1,
      feeder_flag: false,
      day_repair_logged: false,
      payout_inr: 1200,
      escrow_batch_id: null,
      sim_days_elapsed: 0,
      sla_deadline: new Date().toISOString(),
      confirm_window_ends_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    expect(findClusterableWorkOrder(TEST_POLES[0], 25.6093, 85.1376, [openWo14])?.wo_id).toBe(
      'WO-14'
    );
    expect(findClusterableWorkOrder(TEST_POLES[1], 25.60947, 85.13762, [openWo14])).toBeNull();
  });

  it('resolves Hinglish, Hindi, and spoken Hindi numbers to exact pole', () => {
    expect(
      resolvePoleFromGazetteer({ complaintText: 'Sharma store ke paas light band hai' }, TEST_POLES)
        .pole.pole_id
    ).toBe('PAT-W12-P014');

    expect(
      resolvePoleFromGazetteer({ complaintText: 'शर्मा स्टोर के पास खंभा बंद है' }, TEST_POLES).pole
        .pole_id
    ).toBe('PAT-W12-P014');

    expect(
      resolvePoleFromGazetteer({ complaintText: 'pole chaudah nahi jal raha' }, TEST_POLES).pole
        .pole_id
    ).toBe('PAT-W12-P014');

    expect(
      resolvePoleFromGazetteer({ complaintText: 'Sai Mandir Gate dark' }, TEST_POLES).pole.pole_id
    ).toBe('PAT-W12-P015');
  });

  it('triggers Feeder Outage Guard only when >= 3 distinct poles on feeder fail', () => {
    const mkOrder = (wo_id: string, pole_id: string): WorkOrder => ({
      wo_id,
      pole_id,
      contractor_id: 'CON-01',
      status: 'ASSIGNED_WORK_ORDER',
      complaint_count: 1,
      feeder_flag: false,
      day_repair_logged: false,
      payout_inr: 1200,
      escrow_batch_id: null,
      sim_days_elapsed: 0,
      sla_deadline: new Date().toISOString(),
      confirm_window_ends_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    expect(
      detectFeederOutage('FEEDER-PAT-A', TEST_POLES, [
        mkOrder('W1', 'PAT-W12-P014'),
        mkOrder('W2', 'PAT-W12-P015'),
      ]).isFeederOutage
    ).toBe(false);

    expect(
      detectFeederOutage('FEEDER-PAT-A', TEST_POLES, [
        mkOrder('W1', 'PAT-W12-P014'),
        mkOrder('W2', 'PAT-W12-P015'),
        mkOrder('W3', 'PAT-W12-P016'),
      ]).isFeederOutage
    ).toBe(true);
  });
});

describe('AI Photo Checker, Safeguards & LQAS Escrow', () => {
  it('passes clean night proof and rejects daytime, duplicate dHash, GPS mismatch, and velocity spoofs', () => {
    expect(evaluateRepairDecision(cleanBreakdown).decision).toBe('PASS');

    expect(
      evaluateRepairDecision({ ...cleanBreakdown, is_nighttime: false, night_confidence: 0.9 })
        .decision
    ).toBe('FRAUD_REJECT');

    expect(
      evaluateRepairDecision({ ...cleanBreakdown, duplicate_phash_hit: true }).decision
    ).toBe('FRAUD_REJECT');

    expect(evaluateRepairDecision({ ...cleanBreakdown, gps_distance_m: 85 }).decision).toBe(
      'FRAUD_REJECT'
    );

    expect(
      evaluateRepairDecision(
        { ...cleanBreakdown, velocity_anomaly: true, travel_velocity_kmh: 145 },
        false
      ).decision
    ).toBe('FRAUD_REJECT');

    // Feeder repair exempts velocity flag
    expect(
      evaluateRepairDecision(
        { ...cleanBreakdown, velocity_anomaly: true, travel_velocity_kmh: 145 },
        true
      ).decision
    ).toBe('PASS');
  });

  it('routes borderline foliage/glare cases to JE human review rather than auto-rejecting', () => {
    const res = evaluateRepairDecision({
      ...cleanBreakdown,
      foliage_or_glare_obscured: true,
    });
    expect(res.decision).toBe('JE_REVIEW');
    expect(res.aiScore).toBeGreaterThanOrEqual(0.6);
    expect(res.aiScore).toBeLessThan(0.8);
  });

  it('evaluates 15% LQAS silent batches and freezes entire batch on 1 failed audit', () => {
    expect(evaluateLqasBatch(10, 0, 0)).toEqual({
      sampleRequired: 2,
      batchStatus: 'CONDITIONAL_14D',
    });
    expect(evaluateLqasBatch(10, 1, 0)).toEqual({
      sampleRequired: 2,
      batchStatus: 'SPOT_CHECKING',
    });
    expect(evaluateLqasBatch(10, 2, 0)).toEqual({
      sampleRequired: 2,
      batchStatus: 'RELEASED',
    });
    expect(evaluateLqasBatch(10, 1, 1)).toEqual({
      sampleRequired: 2,
      batchStatus: 'FROZEN_100PCT_AUDIT',
    });
  });

  it('computes velocity and 64-bit dHash distance accurately', () => {
    expect(kmhBetween(25.6093, 85.1376, 25.6183, 85.1376, 60000)).toBeGreaterThan(50);
    expect(hammingDistanceHex64('ffffffffffffffff', 'fffffffffffffffe')).toBe(1);
    expect(hammingDistanceHex64('0000000000000000', 'ffffffffffffffff')).toBe(64);
  });
});

describe('Auth, Nonces & Phone Masking', () => {
  it('signs and verifies staff JWTs and live capture nonces', async () => {
    const token = await signStaffSession({
      account_id: 'CON-01',
      role: 'CONTRACTOR',
      display_name: 'Surya Electricals',
      login_code: 'CON-01',
      assigned_ward: 'PAT-W12',
    });
    const decoded = await verifyStaffSession(token);
    expect(decoded?.account_id).toBe('CON-01');
    expect(decoded?.role).toBe('CONTRACTOR');

    const nonce = signCaptureNonce('WO-123', 'CON-01');
    expect(verifyCaptureNonce(nonce, 'WO-123', 'CON-01')).toBe(true);
    expect(verifyCaptureNonce(nonce, 'WO-999', 'CON-01')).toBe(false);
    expect(verifyCaptureNonce(`${nonce}tamper`, 'WO-123', 'CON-01')).toBe(false);
  });

  it('normalizes and masks Indian and international E.164 phone numbers', () => {
    const e164 = normalizeIndianPhone('9876543210');
    expect(e164).toBe('+919876543210');
    expect(maskPhone(e164)).toBe('+91 ••••••3210');

    expect(normalizeIndianPhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('+919876543210');
    expect(normalizeIndianPhone('+1 415 555 2671')).toBe('+14155552671');
    expect(maskPhone('+14155552671')).toBe('+1 ••••••2671');
  });
});
