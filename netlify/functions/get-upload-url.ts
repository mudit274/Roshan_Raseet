import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';
import { requireStaffRole, signCaptureNonce } from './_lib/auth';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['CONTRACTOR']);
  if (!session) {
    return jsonResponse(401, { error: 'Contractor authentication required.' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as { woId?: string };
    const woId = (body.woId || '').trim();
    if (!woId) return jsonResponse(400, { error: 'woId is required.' });

    const supabase = getSupabaseAdmin();
    const { data: wo, error: woErr } = await supabase
      .from('work_orders')
      .select('wo_id, contractor_id')
      .eq('wo_id', woId)
      .maybeSingle();

    if (woErr) return jsonResponse(500, { error: woErr.message });
    if (!wo) return jsonResponse(404, { error: 'Work order not found.' });
    if (wo.contractor_id !== session.account_id) {
      return jsonResponse(403, { error: 'Work order belongs to a different contractor.' });
    }

    const imagePath = `${woId}/${Date.now()}-${crypto.randomUUID().slice(0, 6)}.jpg`;
    const { data: signed, error: signErr } = await supabase.storage
      .from('repair-proofs')
      .createSignedUploadUrl(imagePath);

    if (signErr || !signed) {
      return jsonResponse(500, {
        error: `Storage signed URL failed: ${signErr?.message || 'unknown'}`,
      });
    }

    const { data: pub } = supabase.storage.from('repair-proofs').getPublicUrl(imagePath);
    const captureNonce = signCaptureNonce(woId, session.account_id);

    return jsonResponse(200, {
      ok: true,
      signedUrl: signed.signedUrl,
      token: signed.token,
      imagePath,
      publicUrl: pub.publicUrl,
      captureNonce,
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Failed to issue upload URL',
    });
  }
};
