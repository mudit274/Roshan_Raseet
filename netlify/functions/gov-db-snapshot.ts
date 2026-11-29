import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';
import { requireStaffRole } from './_lib/auth';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['JE', 'COMMISSIONER']);
  if (!session) {
    return jsonResponse(401, { error: 'Gov Employee authentication required.' });
  }

  const supabase = getSupabaseAdmin();

  const [
    poles,
    work_orders,
    citizen_receipts,
    citizen_contacts,
    repair_proofs,
    escrow_batches,
    spot_audits,
    sms_logs,
    audit_events,
  ] = await Promise.all([
    supabase.from('poles').select('*').order('pole_id'),
    supabase.from('work_orders').select('*').order('updated_at', { ascending: false }),
    supabase.from('citizen_receipts').select('*').order('created_at', { ascending: false }),
    supabase.from('citizen_contacts').select('receipt_token, phone_masked, created_at').order('created_at', { ascending: false }),
    supabase.from('repair_proofs').select('*').order('created_at', { ascending: false }),
    supabase.from('escrow_batches').select('*').order('created_at', { ascending: false }),
    supabase.from('spot_audits').select('*').order('audited_at', { ascending: false }),
    supabase.from('sms_logs').select('*').order('created_at', { ascending: false }).limit(60),
    supabase.from('audit_events').select('*').order('event_id', { ascending: false }).limit(80),
  ]);

  const err =
    poles.error ||
    work_orders.error ||
    citizen_receipts.error ||
    citizen_contacts.error ||
    repair_proofs.error ||
    escrow_batches.error ||
    spot_audits.error ||
    sms_logs.error ||
    audit_events.error;

  if (err) return jsonResponse(500, { error: err.message });

  return jsonResponse(200, {
    ok: true,
    govUser: session,
    tables: {
      poles: poles.data ?? [],
      work_orders: work_orders.data ?? [],
      citizen_receipts: citizen_receipts.data ?? [],
      citizen_contacts: citizen_contacts.data ?? [],
      repair_proofs: repair_proofs.data ?? [],
      escrow_batches: escrow_batches.data ?? [],
      spot_audits: spot_audits.data ?? [],
      sms_logs: sms_logs.data ?? [],
      audit_events: audit_events.data ?? [],
    },
  });
};
