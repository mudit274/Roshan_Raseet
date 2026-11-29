import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { UserRole } from '../../../shared/types';

let cachedAdmin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedAdmin) return cachedAdmin;
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    throw new Error(
      'Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in Netlify environment variables.'
    );
  }
  cachedAdmin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedAdmin;
}

export function jsonResponse(
  statusCode: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

export async function logAuditEvent(params: {
  actor_role: UserRole | 'SYSTEM' | 'AI';
  actor_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  diff_json?: Record<string, unknown>;
}) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('audit_events').insert({
    actor_role: params.actor_role,
    actor_id: params.actor_id,
    entity_type: params.entity_type,
    entity_id: params.entity_id,
    action: params.action,
    summary: params.summary,
    diff_json: params.diff_json ?? {},
  });
  if (error) {
    console.error('audit_events insert failed:', error.message);
  }
}
