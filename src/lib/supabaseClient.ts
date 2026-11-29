import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

export function isSupabaseClientConfigured(): boolean {
  return Boolean(
    supabaseUrl &&
      supabaseAnonKey &&
      !supabaseUrl.includes('YOUR_PROJECT_ID') &&
      !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY')
  );
}

export const supabase: SupabaseClient | null = isSupabaseClientConfigured()
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

export type RealtimeStatus = 'SUBSCRIBED' | 'CONNECTING' | 'POLLING' | 'UNCONFIGURED' | 'ERROR';

export interface RealtimeChangeNotice {
  table: string;
  eventType: string;
  recordId: string;
  timestamp: number;
}

const WATCHED_TABLES = [
  'poles',
  'work_orders',
  'citizen_receipts',
  'repair_proofs',
  'escrow_batches',
  'spot_audits',
  'sms_logs',
  'audit_events',
] as const;

export function subscribeRoshniRealtime(
  onStatus: (status: RealtimeStatus, detail?: string) => void,
  onTableChange: (notice: RealtimeChangeNotice) => void
): () => void {
  if (!supabase) {
    onStatus('UNCONFIGURED');
    return () => {};
  }

  onStatus('CONNECTING');
  let channel = supabase.channel('roshni-raseed-live');

  for (const table of WATCHED_TABLES) {
    channel = channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table },
      (payload) => {
        const row = (payload.new || payload.old || {}) as Record<string, unknown>;
        const recordId = String(
          row.wo_id ||
            row.receipt_token ||
            row.proof_id ||
            row.batch_id ||
            row.audit_id ||
            row.sms_id ||
            row.event_id ||
            row.pole_id ||
            ''
        );
        onTableChange({
          table,
          eventType: payload.eventType,
          recordId,
          timestamp: Date.now(),
        });
      }
    );
  }

  let fallbackPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastHeartbeatTick = 0;

  const startFallbackPolling = (reason?: string) => {
    onStatus('POLLING', reason);
    if (fallbackPollTimer) return;
    fallbackPollTimer = setInterval(() => {
      lastHeartbeatTick++;
      onTableChange({
        table: 'poll_sync',
        eventType: 'SYNC',
        recordId: String(lastHeartbeatTick),
        timestamp: Date.now(),
      });
    }, 3000);
  };

  channel.subscribe((status, err) => {
    if (status === 'SUBSCRIBED') {
      if (fallbackPollTimer) {
        clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
      onStatus('SUBSCRIBED');
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      console.warn('Supabase Realtime fallback to 3s polling:', err?.message || status);
      startFallbackPolling(err?.message || status);
    } else {
      onStatus('CONNECTING');
    }
  });

  return () => {
    if (fallbackPollTimer) clearInterval(fallbackPollTimer);
    if (supabase) {
      void supabase.removeChannel(channel);
    }
  };
}
