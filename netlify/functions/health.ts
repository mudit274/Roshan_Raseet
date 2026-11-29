import type { Handler } from '@netlify/functions';
import { jsonResponse } from './_lib/supabaseAdmin';
import { getActiveGeminiModelName, isGeminiConfigured } from './_lib/gemini';
import { isBhashiniConfigured } from './_lib/bhashini';
import { isTextBeeConfigured } from './_lib/smsGateway';

export const handler: Handler = async () => {
  const supabaseConfigured = Boolean(
    (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL) &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  const jwtConfigured = Boolean(process.env.JWT_SECRET);

  return jsonResponse(200, {
    ok: supabaseConfigured,
    integrations: {
      supabase: supabaseConfigured,
      gemini: isGeminiConfigured(),
      bhashini: isBhashiniConfigured(),
      textbee: isTextBeeConfigured(),
      jwt: jwtConfigured,
    },
    geminiModel: getActiveGeminiModelName(),
    timestamp: new Date().toISOString(),
  });
};
