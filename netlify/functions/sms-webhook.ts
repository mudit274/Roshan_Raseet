import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { maskPhone, normalizeIndianPhone } from './_lib/auth';
import { dispatchSms } from './_lib/smsGateway';

/**
 * Inbound SMS webhook compatible with TextBee (https://textbee.dev)
 * Parses "1" (FIXED) or "2" (STILL_DARK) from a real mobile SMS reply.
 */
export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const secret = process.env.TEXTBEE_WEBHOOK_SECRET;
  if (secret) {
    const provided =
      event.headers['x-webhook-secret'] ||
      event.headers['x-textbee-secret'] ||
      event.queryStringParameters?.secret;
    if (provided !== secret) {
      return jsonResponse(401, { error: 'Invalid webhook secret.' });
    }
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      sender?: string;
      from?: string;
      message?: string;
      text?: string;
    };

    const rawSender = body.sender || body.from || '';
    const msg = (body.message || body.text || '').trim();
    if (!rawSender || !msg) {
      return jsonResponse(400, { error: 'Missing sender or message body.' });
    }

    const phoneE164 = normalizeIndianPhone(rawSender);
    const phoneMasked = maskPhone(phoneE164);
    const supabase = getSupabaseAdmin();

    // Find most recent pending receipt for this sender
    const { data: contacts } = await supabase
      .from('citizen_contacts')
      .select('receipt_token')
      .eq('phone_e164', phoneE164);

    const tokens = (contacts ?? []).map((c) => c.receipt_token);
    if (tokens.length === 0) {
      return jsonResponse(404, { error: 'No receipt found for sender phone.' });
    }

    const { data: receipt } = await supabase
      .from('citizen_receipts')
      .select('*')
      .in('receipt_token', tokens)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!receipt) {
      return jsonResponse(404, { error: 'No matching receipt.' });
    }

    await supabase.from('sms_logs').insert({
      sms_id: `SMS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      receipt_token: receipt.receipt_token,
      direction: 'INBOUND',
      phone_masked: phoneMasked,
      message_body: msg,
      provider: 'TEXTBEE',
      delivery_status: 'RECEIVED_WEBHOOK',
    });

    const trimmedDigit = msg.match(/\b([12])\b/)?.[1];
    if (!trimmedDigit) {
      await dispatchSms({
        phoneE164,
        receiptToken: receipt.receipt_token,
        messageBody: `Roshni Raseed: Please reply with 1 (Fixed) or 2 (Still Dark) for ${receipt.receipt_token}.`,
      });
      return jsonResponse(200, { ok: true, parsed: null });
    }

    const verdict = trimmedDigit === '1' ? 'FIXED' : 'STILL_DARK';
    const nextWoStatus = verdict === 'FIXED' ? 'CLOSED_VERIFIED' : 'REOPENED_ESCALATED';

    await supabase
      .from('citizen_receipts')
      .update({ citizen_verdict: verdict, updated_at: new Date().toISOString() })
      .eq('receipt_token', receipt.receipt_token);

    await supabase
      .from('work_orders')
      .update({ status: nextWoStatus, updated_at: new Date().toISOString() })
      .eq('wo_id', receipt.wo_id);

    await supabase
      .from('poles')
      .update({ status: verdict === 'FIXED' ? 'LIT' : 'FAULT_REPORTED' })
      .eq('pole_id', receipt.pole_id);

    await logAuditEvent({
      actor_role: 'CITIZEN',
      actor_id: phoneMasked,
      entity_type: 'work_orders',
      entity_id: receipt.wo_id,
      action: 'INBOUND_SMS_REPLY',
      summary: `Real inbound SMS "${trimmedDigit}" processed for ${receipt.receipt_token} -> ${nextWoStatus}.`,
    });

    return jsonResponse(200, { ok: true, receiptToken: receipt.receipt_token, verdict, nextWoStatus });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'SMS webhook failed',
    });
  }
};
