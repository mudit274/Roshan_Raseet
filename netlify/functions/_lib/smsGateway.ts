import crypto from 'node:crypto';
import { getSupabaseAdmin } from './supabaseAdmin';
import { maskPhone } from './auth';

function cleanEnv(name: string): string {
  const val = (process.env[name] || '').trim();
  if (!val || val.startsWith('YOUR_') || val.startsWith('PASTE_')) return '';
  return val;
}

export function isTextBeeConfigured(): boolean {
  return Boolean(cleanEnv('TEXTBEE_API_KEY'));
}

async function postTextBeeJson(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs = 8500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchSms(params: {
  phoneE164: string;
  receiptToken: string | null;
  messageBody: string;
}): Promise<{ provider: 'TEXTBEE' | 'SIMULATOR'; deliveryStatus: string; detail?: string }> {
  const supabase = getSupabaseAdmin();
  const masked = maskPhone(params.phoneE164);
  const apiKey = cleanEnv('TEXTBEE_API_KEY');
  const deviceId = cleanEnv('TEXTBEE_DEVICE_ID');

  let provider: 'TEXTBEE' | 'SIMULATOR' = 'SIMULATOR';
  let deliveryStatus = 'SIMULATED_IN_APP';
  let detail: string | undefined;

  if (apiKey) {
    const endpoints: Array<{ url: string; payload: Record<string, unknown> }> = [];
    if (deviceId) {
      endpoints.push({
        url: `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(deviceId)}/send-sms`,
        payload: { recipients: [params.phoneE164], message: params.messageBody },
      });
    }
    endpoints.push({
      url: 'https://api.textbee.dev/api/v1/gateway/send-sms',
      payload: deviceId
        ? { recipients: [params.phoneE164], message: params.messageBody, deviceId }
        : { recipients: [params.phoneE164], message: params.messageBody },
    });

    for (const attempt of endpoints) {
      try {
        const res = await postTextBeeJson(attempt.url, apiKey, attempt.payload);
        if (res.ok) {
          provider = 'TEXTBEE';
          deliveryStatus = 'SENT_VIA_ANDROID_SIM';
          detail = undefined;
          break;
        }
        const errText = (await res.text().catch(() => '')).slice(0, 140);
        deliveryStatus = `TEXTBEE_HTTP_${res.status}_FALLBACK_SIM`;
        detail = errText || `TextBee HTTP ${res.status}`;
        if (res.status !== 404 && res.status !== 400) {
          break;
        }
      } catch (err) {
        console.error('TextBee send failed:', err);
        deliveryStatus =
          err instanceof Error && err.name === 'AbortError'
            ? 'TEXTBEE_TIMEOUT_FALLBACK_SIM'
            : 'TEXTBEE_NETWORK_FALLBACK_SIM';
        detail = err instanceof Error ? err.message : 'TextBee network error';
      }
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

  return { provider, deliveryStatus, detail };
}
