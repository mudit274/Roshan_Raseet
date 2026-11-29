import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';
import { requireStaffRole } from './_lib/auth';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['CONTRACTOR']);
  if (!session) {
    return jsonResponse(401, { error: 'Contractor authentication required.' });
  }

  const supabase = getSupabaseAdmin();

  const [
    { data: workOrders, error: woErr },
    { data: poles, error: pErr },
    { data: proofs, error: prErr },
    { data: batches, error: bErr },
  ] = await Promise.all([
    supabase
      .from('work_orders')
      .select('*')
      .eq('contractor_id', session.account_id)
      .order('updated_at', { ascending: false }),
    supabase.from('poles').select('*'),
    supabase
      .from('repair_proofs')
      .select('*')
      .eq('contractor_id', session.account_id)
      .order('created_at', { ascending: false }),
    supabase
      .from('escrow_batches')
      .select('*')
      .eq('contractor_id', session.account_id)
      .order('created_at', { ascending: false }),
  ]);

  if (woErr || pErr || prErr || bErr) {
    return jsonResponse(500, {
      error: woErr?.message || pErr?.message || prErr?.message || bErr?.message,
    });
  }

  // Strictly NO citizen_contacts or phone PII returned to contractors
  return jsonResponse(200, {
    ok: true,
    contractor: session,
    workOrders: workOrders ?? [],
    poles: poles ?? [],
    proofs: proofs ?? [],
    escrowBatches: batches ?? [],
  });
};
