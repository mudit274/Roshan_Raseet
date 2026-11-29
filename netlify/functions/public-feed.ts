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

    const [{ data: poles, error: pErr }, { data: workOrders, error: wErr }, smsRes] =
      await Promise.all([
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
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Failed to load public feed',
    });
  }
};
