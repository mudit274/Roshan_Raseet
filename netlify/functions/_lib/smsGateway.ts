import crypto from 'node:crypto';
import { getSupabaseAdmin } from './supabaseAdmin';
import { maskPhone } from './auth';

export function isTextBeeConfigured(): boolean {
  return Boolean(process.env.TEXTBEE_API_KEY && process.env.TEXTBEE_DEVICE_ID);
}

export async function dispatchSms(params: {
  phoneE164: string;
  receiptToken: string | null;
  messageBody: string;
}): Promise<{ provider: 'TEXTBEE' | 'SIMULATOR'; deliveryStatus: string }> {
  const supabase = getSupabaseAdmin();
  const masked = maskPhone(params.phoneE164);
  const apiKey = process.env.TEXTBEE_API_KEY;
  const deviceId = process.env.TEXTBEE_DEVICE_ID;

  let provider: 'TEXTBEE' | 'SIMULATOR' = 'SIMULATOR';
  let deliveryStatus = 'SIMULATED_IN_APP';

  if (apiKey && deviceId) {
    try {
      const res = await fetch(
        `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(deviceId)}/send-sms`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
          },
          body: JSON.stringify({
            recipients: [params.phoneE164],
            message: params.messageBody,
          }),
        }
      );
      if (res.ok) {
        provider = 'TEXTBEE';
        deliveryStatus = 'SENT_VIA_ANDROID_SIM';
      } else {
        deliveryStatus = `TEXTBEE_HTTP_${res.status}_FALLBACK_SIM`;
      }
    } catch (err) {
      console.error('TextBee send failed:', err);
      deliveryStatus = 'TEXTBEE_NETWORK_FALLBACK_SIM';
    }
  }

  await supabase.from('sms_logs').insert({
    sms_id: `SMS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    receipt_token: params.receiptToken,
    direction: 'OUTBOUND',
    phone_masked: masked,
    message_body: params.messageBody,
    provider,
    delivery_status: deliveryStatus,
  });

  return { provider, deliveryStatus };
}
