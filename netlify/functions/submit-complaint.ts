import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { maskPhone, normalizeIndianPhone } from './_lib/auth';
import { isBhashiniConfigured, runBhashiniTextTranslate } from './_lib/bhashini';
import { extractLandmarkWithGemini, isGeminiConfigured } from './_lib/gemini';
import { dispatchSms } from './_lib/smsGateway';
import { detectFeederOutage, findClusterableWorkOrder } from '../../shared/geo';
import { resolvePoleFromGazetteer } from '../../shared/poleFinder';
import type { CitizenReceipt, Pole, WorkOrder } from '../../shared/types';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      phone?: string;
      complaintText?: string;
      translatedText?: string;
      nlpProvider?: CitizenReceipt['nlp_provider'];
      language?: string;
      channel?: CitizenReceipt['channel'];
      wardId?: string;
      lat?: number;
      lon?: number;
      poleIdOverride?: string;
    };

    const phoneE164 = normalizeIndianPhone(body.phone || '');
    const phoneMasked = maskPhone(phoneE164);
    const rawComplaint = (body.complaintText || '').trim();
    if (!rawComplaint) {
      return jsonResponse(400, { error: 'Please describe the dark streetlight or location.' });
    }

    const supabase = getSupabaseAdmin();
    const { data: polesData, error: polesErr } = await supabase.from('poles').select('*');
    if (polesErr) return jsonResponse(500, { error: polesErr.message });
    const allPoles = (polesData ?? []) as Pole[];
    if (allPoles.length === 0) {
      return jsonResponse(500, { error: 'No GIS poles found. Run supabase/schema.sql first.' });
    }

    const { data: openOrdersData, error: woErr } = await supabase
      .from('work_orders')
      .select('*')
      .not('status', 'in', '("CLOSED_VERIFIED","PAYOUT_ELIGIBLE")');
    if (woErr) return jsonResponse(500, { error: woErr.message });
    const openOrders = (openOrdersData ?? []) as WorkOrder[];

    // 1. Language & Landmark Triangulation (Pole Finder)
    let translatedComplaint = (body.translatedText || '').trim();
    let nlpProvider: CitizenReceipt['nlp_provider'] = body.nlpProvider || 'local_gazetteer';
    let extractedLandmark: string | undefined;
    let spokenPoleHint: string | undefined;
    const lang = body.language || 'hi';

    if (!translatedComplaint && isBhashiniConfigured() && lang !== 'en') {
      try {
        const res = await runBhashiniTextTranslate({
          text: rawComplaint,
          sourceLanguage: lang,
          targetLanguage: 'en',
        });
        translatedComplaint = res.translatedText;
        nlpProvider = 'bhashini_live';
      } catch (err) {
        console.warn('Bhashini text translate fallback:', err);
      }
    }

    if (isGeminiConfigured()) {
      try {
        const wardPoles = body.wardId
          ? allPoles.filter((p) => p.ward_id === body.wardId)
          : allPoles;
        const gem = await extractLandmarkWithGemini({
          complaintText: translatedComplaint || rawComplaint,
          wardPoles,
        });
        if (!translatedComplaint) {
          translatedComplaint = gem.translated_english;
          if (nlpProvider === 'local_gazetteer') nlpProvider = 'gemini_fallback';
        }
        extractedLandmark = gem.extracted_landmark || undefined;
        spokenPoleHint = gem.spoken_pole_hint || undefined;
      } catch (err) {
        console.warn('Gemini landmark extract fallback:', err);
      }
    }

    if (!translatedComplaint) {
      translatedComplaint = rawComplaint;
    }

    let resolvedPole: Pole | undefined;
    let matchedBy = 'MAP_PIN';
    if (body.poleIdOverride) {
      resolvedPole = allPoles.find((p) => p.pole_id === body.poleIdOverride);
    }
    if (!resolvedPole) {
      const resolution = resolvePoleFromGazetteer(
        {
          complaintText: `${rawComplaint} ${translatedComplaint}`,
          extractedLandmark,
          spokenPoleHint,
          lat: body.lat,
          lon: body.lon,
          wardId: body.wardId,
        },
        allPoles
      );
      resolvedPole = resolution.pole;
      matchedBy = resolution.matchedBy;
    }

    // 2. 15m Spatial Clustering into 1 WorkOrder + Independent CitizenReceipt
    let workOrder = findClusterableWorkOrder(resolvedPole, body.lat, body.lon, openOrders);
    let isClustered = false;

    if (workOrder) {
      isClustered = true;
      const { data: updatedWo, error: upErr } = await supabase
        .from('work_orders')
        .update({
          complaint_count: workOrder.complaint_count + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('wo_id', workOrder.wo_id)
        .select('*')
        .single();
      if (upErr) return jsonResponse(500, { error: upErr.message });
      workOrder = updatedWo as WorkOrder;
    } else {
      const woId = `WO-${resolvedPole.city.slice(0, 3).toUpperCase()}-${crypto
        .randomUUID()
        .slice(0, 6)
        .toUpperCase()}`;
      const newWo = {
        wo_id: woId,
        pole_id: resolvedPole.pole_id,
        contractor_id: resolvedPole.assigned_contractor_id,
        status: 'ASSIGNED_WORK_ORDER',
        complaint_count: 1,
        feeder_flag: false,
        day_repair_logged: false,
        payout_inr: resolvedPole.contract_mode === 'AMC_ESCROW' ? 1200 : 850,
        sla_deadline: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      };
      const { data: insertedWo, error: insWoErr } = await supabase
        .from('work_orders')
        .insert(newWo)
        .select('*')
        .single();
      if (insWoErr) return jsonResponse(500, { error: insWoErr.message });
      workOrder = insertedWo as WorkOrder;
      openOrders.push(workOrder);

      await supabase
        .from('poles')
        .update({ status: 'FAULT_REPORTED' })
        .eq('pole_id', resolvedPole.pole_id);
    }

    // 3. Feeder Outage Guard (>= 3 active faulty poles on same feeder)
    const feederCheck = detectFeederOutage(resolvedPole.feeder_id, allPoles, openOrders);
    if (feederCheck.isFeederOutage) {
      const feederPoleIds = allPoles
        .filter((p) => p.feeder_id === resolvedPole.feeder_id)
        .map((p) => p.pole_id);
      await supabase
        .from('work_orders')
        .update({
          feeder_flag: true,
          status: 'FEEDER_DISCOM_CHECK',
          updated_at: new Date().toISOString(),
        })
        .in('pole_id', feederPoleIds)
        .in('status', ['ASSIGNED_WORK_ORDER', 'REOPENED_ESCALATED']);

      await supabase
        .from('poles')
        .update({ status: 'FEEDER_OUTAGE' })
        .eq('feeder_id', resolvedPole.feeder_id);

      workOrder.feeder_flag = true;
      workOrder.status = 'FEEDER_DISCOM_CHECK';
    }

    // 4. Issue Independent Citizen Receipt + Locked Contact Row
    const receiptToken = `RR-${resolvedPole.city.slice(0, 3).toUpperCase()}-${crypto
      .randomUUID()
      .slice(0, 6)
      .toUpperCase()}`;

    const { data: receipt, error: recErr } = await supabase
      .from('citizen_receipts')
      .insert({
        receipt_token: receiptToken,
        wo_id: workOrder.wo_id,
        pole_id: resolvedPole.pole_id,
        channel: body.channel || 'APP',
        language: lang,
        raw_complaint: rawComplaint,
        translated_complaint: translatedComplaint,
        nlp_provider: nlpProvider,
        phone_masked: phoneMasked,
        citizen_verdict: 'PENDING',
      })
      .select('*')
      .single();

    if (recErr) return jsonResponse(500, { error: recErr.message });

    const { error: contactErr } = await supabase.from('citizen_contacts').insert({
      receipt_token: receiptToken,
      phone_e164: phoneE164,
      phone_masked: phoneMasked,
    });
    if (contactErr) return jsonResponse(500, { error: contactErr.message });

    // 5. SMS Acknowledgement & Live Audit Log
    const smsResult = await dispatchSms({
      phoneE164,
      receiptToken,
      messageBody: `Roshni Raseed: Complaint logged for Pole ${resolvedPole.stencil_code} (${resolvedPole.landmark_names[0]}). Receipt ID: ${receiptToken}. You will confirm after repair.`,
    });

    await logAuditEvent({
      actor_role: 'CITIZEN',
      actor_id: phoneMasked,
      entity_type: 'citizen_receipts',
      entity_id: receiptToken,
      action: isClustered ? 'COMPLAINT_CLUSTERED' : 'COMPLAINT_CREATED',
      summary: `${receiptToken} mapped via ${matchedBy} (${nlpProvider}) to ${resolvedPole.pole_id} (${workOrder.wo_id}).`,
      diff_json: {
        pole_id: resolvedPole.pole_id,
        wo_id: workOrder.wo_id,
        clustered: isClustered,
        feeder_outage: feederCheck.isFeederOutage,
        sms_provider: smsResult.provider,
      },
    });

    return jsonResponse(201, {
      ok: true,
      receipt,
      workOrder,
      pole: resolvedPole,
      clusteredIntoExistingWo: isClustered,
      feederOutageDetected: feederCheck.isFeederOutage,
      matchedBy,
      sms: smsResult,
    });
  } catch (err) {
    return jsonResponse(400, {
      error: err instanceof Error ? err.message : 'Failed to submit complaint',
    });
  }
};
