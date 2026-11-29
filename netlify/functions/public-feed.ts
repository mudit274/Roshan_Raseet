import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';

/**
 * Public non-PII live feed (poles, open/active work orders, and masked SMS logs)
 * so Citizen UI and WardMap work reliably even if browser extensions block *.supabase.co.
 */
export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const supabase = getSupabaseAdmin();
    const phoneMasked = event.queryStringParameters?.phoneMasked;
    const receiptToken = event.queryStringParameters?.receiptToken?.trim().toUpperCase();

    const [
      { data: poles, error: pErr },
      { data: workOrders, error: wErr },
      smsRes,
      recRes,
      proofRes,
      auditRes,
      lookupRes,
    ] = await Promise.all([
      supabase.from('poles').select('*').order('pole_id'),
      supabase.from('work_orders').select('*').order('updated_at', { ascending: false }),
      phoneMasked
        ? supabase
            .from('sms_logs')
            .select('*')
            .eq('phone_masked', phoneMasked)
            .order('created_at', { ascending: true })
        : supabase
            .from('sms_logs')
            .select('*')
            .order('created_at', { ascending: true })
            .limit(15),
      supabase
        .from('citizen_receipts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('repair_proofs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(24),
      supabase
        .from('audit_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(12),
      receiptToken
        ? supabase
            .from('citizen_receipts')
            .select('*')
            .eq('receipt_token', receiptToken)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (pErr || wErr || smsRes.error) {
      return jsonResponse(500, {
        error: pErr?.message || wErr?.message || smsRes.error?.message,
      });
    }

    return jsonResponse(200, {
      ok: true,
      poles: poles ?? [],
      workOrders: workOrders ?? [],
      smsLogs: smsRes.data ?? [],
      recentReceipts: recRes.data ?? [],
      repairProofs: proofRes.data ?? [],
      auditEvents: auditRes.data ?? [],
      trackedReceipt: lookupRes.data ?? null,
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Failed to load public feed',
    });
  }
};
