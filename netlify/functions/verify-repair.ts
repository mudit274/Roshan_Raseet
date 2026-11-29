import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { requireStaffRole, verifyCaptureNonce } from './_lib/auth';
import { analyzeStreetlightWithGemini, isGeminiConfigured } from './_lib/gemini';
import { dispatchSms } from './_lib/smsGateway';
import { findNearestPoles, kmhBetween, metersBetween } from '../../shared/geo';
import { evaluateRepairDecision, hammingDistanceHex64 } from '../../shared/workflow';
import type { AIBreakdown, CaptureStage, Pole, WorkOrder } from '../../shared/types';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['CONTRACTOR']);
  if (!session) {
    return jsonResponse(401, { error: 'Contractor authentication required.' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      woId?: string;
      imagePath?: string;
      imageUrl?: string;
      fallbackImageBase64?: string;
      imageDhash?: string;
      uploadLat?: number;
      uploadLon?: number;
      facesBlurredCount?: number;
      captureNonce?: string;
      captureStage?: CaptureStage;
      clientPhotometric?: {
        meanLuminance: number;
        brightSpotRatio: number;
        skyDaytimeScore: number;
      };
      spoofSimulate?: {
        forceScreenReplay?: boolean;
        forceFoliageObscured?: boolean;
        forceVelocityTest?: boolean;
      };
    };

    const woId = (body.woId || '').trim();
    const imagePath = (body.imagePath || '').trim();
    const imageUrl = (body.imageUrl || '').trim();
    const imageDhash = (body.imageDhash || '0000000000000000').trim();
    const captureStage: CaptureStage = body.captureStage || 'NIGHT_PROOF';

    if (!woId || !imagePath || !imageUrl) {
      return jsonResponse(400, { error: 'woId, imagePath, and imageUrl are required.' });
    }

    if (!verifyCaptureNonce(body.captureNonce || '', woId, session.account_id)) {
      return jsonResponse(403, {
        error: 'Live capture nonce expired or invalid. Gallery uploads are blocked.',
      });
    }

    const supabase = getSupabaseAdmin();

    const [{ data: woData, error: woErr }, { data: polesData, error: pErr }] = await Promise.all([
      supabase.from('work_orders').select('*').eq('wo_id', woId).maybeSingle(),
      supabase.from('poles').select('*'),
    ]);

    if (woErr || pErr) {
      return jsonResponse(500, { error: woErr?.message || pErr?.message });
    }
    const wo = woData as WorkOrder | null;
    if (!wo) return jsonResponse(404, { error: 'Work order not found.' });
    if (wo.contractor_id !== session.account_id) {
      return jsonResponse(403, { error: 'Forbidden: work order belongs to another contractor.' });
    }

    const allPoles = (polesData ?? []) as Pole[];
    const targetPole = allPoles.find((p) => p.pole_id === wo.pole_id);
    if (!targetPole) return jsonResponse(404, { error: 'Target pole missing.' });

    const uploadLat = body.uploadLat ?? targetPole.lat;
    const uploadLon = body.uploadLon ?? targetPole.lon;
    const gpsDistanceM = metersBetween(uploadLat, uploadLon, targetPole.lat, targetPole.lon);
    const candidatePoles = findNearestPoles(uploadLat, uploadLon, allPoles, 150, 3).map(
      (c) => c.pole
    );
    if (!candidatePoles.some((p) => p.pole_id === targetPole.pole_id)) {
      candidatePoles.unshift(targetPole);
    }

    // Check 90-day perceptual hash duplicates + travel velocity
    const { data: priorProofs } = await supabase
      .from('repair_proofs')
      .select('proof_id, wo_id, contractor_id, image_dhash, upload_lat, upload_lon, created_at')
      .order('created_at', { ascending: false })
      .limit(100);

    const duplicateHashHit = (priorProofs ?? []).some(
      (pr) =>
        pr.wo_id !== woId && hammingDistanceHex64(pr.image_dhash, imageDhash) <= 5
    );

    let travelVelocityKmh = 0;
    const prevContractorProof = (priorProofs ?? []).find(
      (pr) => pr.contractor_id === session.account_id && pr.wo_id !== woId
    );
    if (prevContractorProof) {
      const elapsedMs = Date.now() - new Date(prevContractorProof.created_at).getTime();
      if (elapsedMs < 3600 * 1000) {
        travelVelocityKmh = kmhBetween(
          prevContractorProof.upload_lat,
          prevContractorProof.upload_lon,
          uploadLat,
          uploadLon,
          elapsedMs
        );
      }
    }
    if (body.spoofSimulate?.forceVelocityTest) {
      travelVelocityKmh = 142.5;
    }

    // Download blurred JPEG from Supabase Storage (or upload fallback base64 if browser storage upload was blocked)
    let aiProvider: 'gemini_live' | 'photometric_fallback' = 'photometric_fallback';
    let geminiResult: Awaited<ReturnType<typeof analyzeStreetlightWithGemini>> | null = null;

    let jpegBase64ForGemini: string | null = null;
    if (body.fallbackImageBase64) {
      const cleanB64 = body.fallbackImageBase64.replace(/^data:image\/[^;]+;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      await supabase.storage
        .from('repair-proofs')
        .upload(imagePath, buf, { contentType: 'image/jpeg', upsert: true });
      jpegBase64ForGemini = cleanB64;
    } else {
      const { data: fileBlob, error: dlErr } = await supabase.storage
        .from('repair-proofs')
        .download(imagePath);
      if (!dlErr && fileBlob) {
        jpegBase64ForGemini = Buffer.from(await fileBlob.arrayBuffer()).toString('base64');
      }
    }

    if (isGeminiConfigured() && jpegBase64ForGemini) {
      try {
        geminiResult = await analyzeStreetlightWithGemini({
          imageBase64Jpeg: jpegBase64ForGemini,
          candidatePoles,
          targetPole,
          captureStage,
        });
        aiProvider = 'gemini_live';
      } catch (err) {
        console.warn('Gemini vision audit fallback:', err);
      }
    }

    const photoHint = body.clientPhotometric ?? {
      meanLuminance: 45,
      brightSpotRatio: 0.08,
      skyDaytimeScore: 0.15,
    };

    const isNightHeuristic = photoHint.skyDaytimeScore < 0.45 && photoHint.meanLuminance < 135;
    const lightOnHeuristic = photoHint.brightSpotRatio >= 0.015;

    const breakdown: AIBreakdown = {
      is_nighttime: geminiResult ? geminiResult.is_nighttime : isNightHeuristic,
      night_confidence: geminiResult ? geminiResult.night_confidence : 0.85,
      light_is_on: geminiResult ? geminiResult.light_is_on : lightOnHeuristic,
      bloom_confidence: geminiResult ? geminiResult.bloom_confidence : 0.82,
      detected_pole_text: geminiResult
        ? geminiResult.detected_pole_text
        : targetPole.stencil_code,
      ocr_match_score: geminiResult ? geminiResult.ocr_match_score : 0.82,
      suspected_screen_replay:
        Boolean(body.spoofSimulate?.forceScreenReplay) ||
        Boolean(geminiResult?.suspected_screen_replay),
      foliage_or_glare_obscured:
        Boolean(body.spoofSimulate?.forceFoliageObscured) ||
        Boolean(geminiResult?.foliage_or_glare_obscured),
      gps_distance_m: gpsDistanceM,
      duplicate_phash_hit: duplicateHashHit,
      travel_velocity_kmh: travelVelocityKmh,
      velocity_anomaly: travelVelocityKmh > 60,
      reasoning:
        geminiResult?.reasoning ||
        'Evaluated via photometric ambient/bloom + geofence + dHash pipeline.',
    };

    let nextWoStatus: WorkOrder['status'];
    let decision: 'PASS' | 'JE_REVIEW' | 'FRAUD_REJECT';
    let aiScore: number;
    let summary: string;

    if (captureStage === 'DAY_REPAIR') {
      // Two-stage daylight repair: verifies physical location/anti-replay without punishing daylight,
      // pauses 48h SLA clock until post-dusk photo or evening citizen confirmation.
      if (breakdown.duplicate_phash_hit || breakdown.gps_distance_m > 50 || breakdown.velocity_anomaly) {
        decision = 'FRAUD_REJECT';
        aiScore = 0.2;
        summary = 'Daytime repair log rejected due to GPS/duplicate/velocity violation.';
        nextWoStatus = 'FRAUD_HOLD';
      } else {
        decision = 'PASS';
        aiScore = 0.88;
        summary = 'Daytime repair logged. SLA clock paused pending post-dusk illumination proof.';
        nextWoStatus = 'DAY_REPAIR_LOGGED';
      }
    } else {
      const evaluated = evaluateRepairDecision(breakdown, wo.feeder_flag);
      decision = evaluated.decision;
      aiScore = evaluated.aiScore;
      summary = evaluated.summary;
      nextWoStatus =
        decision === 'PASS'
          ? 'PENDING_CITIZEN_CONFIRM'
          : decision === 'JE_REVIEW'
          ? 'JE_REVIEW_QUEUE'
          : 'FRAUD_HOLD';
    }

    const proofId = `PRF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const { data: savedProof, error: prErr } = await supabase
      .from('repair_proofs')
      .insert({
        proof_id: proofId,
        wo_id: woId,
        contractor_id: session.account_id,
        image_path: imagePath,
        image_url: imageUrl,
        image_dhash: imageDhash,
        upload_lat: uploadLat,
        upload_lon: uploadLon,
        gps_distance_m: gpsDistanceM,
        travel_velocity_kmh: travelVelocityKmh,
        ai_score: aiScore,
        ai_provider: aiProvider,
        ai_breakdown: breakdown,
        routing_decision: decision,
        faces_blurred_count: body.facesBlurredCount ?? 0,
        capture_stage: captureStage,
      })
      .select('*')
      .single();

    if (prErr) return jsonResponse(500, { error: prErr.message });

    const woUpdate: Record<string, unknown> = {
      status: nextWoStatus,
      updated_at: new Date().toISOString(),
    };
    if (captureStage === 'DAY_REPAIR' && decision === 'PASS') {
      woUpdate.day_repair_logged = true;
      woUpdate.sla_deadline = new Date(Date.now() + 18 * 3600 * 1000).toISOString();
    }
    if (nextWoStatus === 'PENDING_CITIZEN_CONFIRM') {
      woUpdate.confirm_window_ends_at = new Date(
        Date.now() + 7 * 24 * 3600 * 1000
      ).toISOString();
    }

    const { data: updatedWo, error: upWoErr } = await supabase
      .from('work_orders')
      .update(woUpdate)
      .eq('wo_id', woId)
      .select('*')
      .single();

    if (upWoErr) return jsonResponse(500, { error: upWoErr.message });

    // Notify linked citizens via TextBee / Simulator
    if (nextWoStatus === 'PENDING_CITIZEN_CONFIRM' || nextWoStatus === 'FRAUD_HOLD') {
      const { data: linkedReceipts } = await supabase
        .from('citizen_receipts')
        .select('receipt_token')
        .eq('wo_id', woId)
        .eq('citizen_verdict', 'PENDING');

      const tokens = (linkedReceipts ?? []).map((r) => r.receipt_token);
      if (tokens.length > 0) {
        const { data: contacts } = await supabase
          .from('citizen_contacts')
          .select('receipt_token, phone_e164')
          .in('receipt_token', tokens);

        for (const c of contacts ?? []) {
          const msg =
            nextWoStatus === 'PENDING_CITIZEN_CONFIRM'
              ? `Roshni Raseed: Pole ${targetPole.stencil_code} repair passed AI check. Reply 1 = Fixed, 2 = Still Dark (Receipt ${c.receipt_token}).`
              : `Roshni Raseed Alert: Contractor closure for Pole ${targetPole.stencil_code} failed AI audit (${summary}). Re-dispatched.`;
          await dispatchSms({
            phoneE164: c.phone_e164,
            receiptToken: c.receipt_token,
            messageBody: msg,
          });
        }
      }
    }

    await logAuditEvent({
      actor_role: 'AI',
      actor_id: aiProvider,
      entity_type: 'repair_proofs',
      entity_id: proofId,
      action: `PROOF_${decision}`,
      summary: `${woId} (${targetPole.stencil_code}): ${decision} (score ${aiScore}) — ${summary}`,
      diff_json: {
        ai_score: aiScore,
        gps_distance_m: gpsDistanceM,
        velocity_kmh: travelVelocityKmh,
        faces_blurred: body.facesBlurredCount ?? 0,
        next_status: nextWoStatus,
      },
    });

    return jsonResponse(200, {
      ok: true,
      proof: savedProof,
      workOrder: updatedWo,
      decision,
      aiScore,
      summary,
      aiProvider,
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Verification error',
    });
  }
};
