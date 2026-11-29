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

  const secret = (process.env.TEXTBEE_WEBHOOK_SECRET || '').trim();
  if (secret) {
    const directSecret =
      event.headers['x-webhook-secret'] ||
      event.headers['x-textbee-secret'] ||
      event.queryStringParameters?.secret;
    const rawSig = (
      event.headers['x-textbee-signature'] ||
      event.headers['X-Textbee-Signature'] ||
      ''
    )
      .trim()
      .replace(/^sha256=/i, '');
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(event.body || '')
      .digest('hex');

    const directOk = directSecret === secret;
    const hmacOk =
      Boolean(rawSig) &&
      rawSig.length === expectedHmac.length &&
      crypto.timingSafeEqual(Buffer.from(rawSig, 'utf8'), Buffer.from(expectedHmac, 'utf8'));

    if (!directOk && !hmacOk) {
      return jsonResponse(401, { error: 'Invalid webhook secret or signature.' });
    }
  }

  try {
    const rawBody = event.body || '{}';
    const contentType = event.headers['content-type'] || event.headers['Content-Type'] || '';
    let body: {
      sender?: string;
      from?: string;
      From?: string;
      message?: string;
      text?: string;
      Body?: string;
      webhookEvent?: string;
    };

    if (contentType.includes('application/x-www-form-urlencoded')) {
      const params = new URLSearchParams(rawBody);
      body = {
        sender: params.get('From') || params.get('sender') || undefined,
        message: params.get('Body') || params.get('message') || undefined,
      };
    } else {
      body = JSON.parse(rawBody) as typeof body;
    }

    if (body.webhookEvent && body.webhookEvent !== 'MESSAGE_RECEIVED') {
      return jsonResponse(200, { ok: true, ignored: true, event: body.webhookEvent });
    }

    const rawSender = body.sender || body.from || body.From || '';
    const msg = (body.message || body.text || body.Body || '').trim();
    if (!rawSender || !msg) {
      return jsonResponse(400, { error: 'Missing sender or message body.' });
    }

    const phoneE164 = normalizeIndianPhone(rawSender);
    const phoneMasked = maskPhone(phoneE164);
    const supabase = getSupabaseAdmin();

    // Find matching receipt (prefer explicit receipt token in message, else most recent receipt)
    const { data: contacts } = await supabase
      .from('citizen_contacts')
      .select('receipt_token')
      .eq('phone_e164', phoneE164);

    const tokens = (contacts ?? []).map((c) => c.receipt_token);
    if (tokens.length === 0) {
      return jsonResponse(404, { error: 'No receipt found for sender phone.' });
    }

    const explicitToken = msg.match(/\bRR-[A-Z0-9-]+\b/i)?.[0]?.toUpperCase();
    const targetTokens =
      explicitToken && tokens.includes(explicitToken) ? [explicitToken] : tokens;

    const { data: receipt } = await supabase
      .from('citizen_receipts')
      .select('*')
      .in('receipt_token', targetTokens)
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
    let verdict: 'FIXED' | 'STILL_DARK' | null =
      trimmedDigit === '1' ? 'FIXED' : trimmedDigit === '2' ? 'STILL_DARK' : null;
    if (!verdict) {
      if (/\b(still\s*dark|dark|not\s*fixed|broken|off)\b|बंद|खराब|अंधेरा/i.test(msg)) {
        verdict = 'STILL_DARK';
      } else if (/\b(fixed|lit|working|yes|ok|done)\b|ठीक|जल|सही/i.test(msg)) {
        verdict = 'FIXED';
      }
    }

    if (!verdict) {
      await dispatchSms({
        phoneE164,
        receiptToken: receipt.receipt_token,
        messageBody: `Roshni Raseed: Please reply with 1 (Fixed) or 2 (Still Dark) for ${receipt.receipt_token}.`,
      });
      return jsonResponse(200, { ok: true, parsed: null });
    }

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
      summary: `Real inbound SMS "${msg}" processed for ${receipt.receipt_token} -> ${nextWoStatus}.`,
    });

    await dispatchSms({
      phoneE164,
      receiptToken: receipt.receipt_token,
      messageBody:
        verdict === 'FIXED'
          ? `Roshni Raseed: Recorded FIXED for ${receipt.receipt_token}. Thank you for confirming!`
          : `Roshni Raseed: Reopened ${receipt.receipt_token} — escalated to Junior Engineer & payout held.`,
    });

    return jsonResponse(200, { ok: true, receiptToken: receipt.receipt_token, verdict, nextWoStatus });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'SMS webhook failed',
    });
  }
};
