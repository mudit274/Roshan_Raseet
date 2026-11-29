import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';
import { maskPhone, normalizeIndianPhone } from './_lib/auth';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      phone?: string;
      otp?: string;
    };

    const phoneE164 = normalizeIndianPhone(body.phone || '');
    if (process.env.VITE_REQUIRE_CITIZEN_OTP === 'true') {
      if ((body.otp || '').trim() !== '1234') {
        return jsonResponse(401, {
          error: 'Invalid demo OTP. Enter 1234 to continue.',
        });
      }
    }

    const supabase = getSupabaseAdmin();
    const { data: contactRows, error: cErr } = await supabase
      .from('citizen_contacts')
      .select('receipt_token')
      .eq('phone_e164', phoneE164);

    if (cErr) {
      return jsonResponse(500, { error: cErr.message });
    }

    const tokens = (contactRows ?? []).map((r) => r.receipt_token);
    if (tokens.length === 0) {
      return jsonResponse(200, {
        ok: true,
        phoneE164,
        phoneMasked: maskPhone(phoneE164),
        receipts: [],
      });
    }

    const { data: receipts, error: rErr } = await supabase
      .from('citizen_receipts')
      .select('*')
      .in('receipt_token', tokens)
      .order('created_at', { ascending: false });

    if (rErr) {
      return jsonResponse(500, { error: rErr.message });
    }

    return jsonResponse(200, {
      ok: true,
      phoneE164,
      phoneMasked: maskPhone(phoneE164),
      receipts: receipts ?? [],
    });
  } catch (err) {
    return jsonResponse(400, {
      error: err instanceof Error ? err.message : 'Invalid phone number',
    });
  }
};
