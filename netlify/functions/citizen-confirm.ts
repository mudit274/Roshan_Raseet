import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { maskPhone, normalizeIndianPhone } from './_lib/auth';
import { detectFeederOutage } from '../../shared/geo';
import type { Pole, WorkOrder } from '../../shared/types';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      receiptToken?: string;
      phone?: string;
      verdict?: 'FIXED' | 'STILL_DARK';
      source?: 'APP' | 'SMS_SIM' | 'IVR_SIM';
    };

    const token = (body.receiptToken || '').trim();
    const verdict = body.verdict;
    const phoneE164 = normalizeIndianPhone(body.phone || '');

    if (!token || (verdict !== 'FIXED' && verdict !== 'STILL_DARK')) {
      return jsonResponse(400, { error: 'Valid receiptToken and verdict (FIXED | STILL_DARK) required.' });
    }

    const supabase = getSupabaseAdmin();
    const { data: contact } = await supabase
      .from('citizen_contacts')
      .select('phone_e164')
      .eq('receipt_token', token)
      .maybeSingle();

    if (!contact || contact.phone_e164 !== phoneE164) {
      return jsonResponse(403, { error: 'Phone number does not match this Citizen Receipt.' });
    }

    const { data: receipt, error: rErr } = await supabase
      .from('citizen_receipts')
      .update({
        citizen_verdict: verdict,
        updated_at: new Date().toISOString(),
      })
      .eq('receipt_token', token)
      .select('*')
      .single();

    if (rErr || !receipt) {
      return jsonResponse(404, { error: rErr?.message || 'Receipt not found.' });
    }

    let nextWoStatus: WorkOrder['status'];
    if (verdict === 'STILL_DARK') {
      nextWoStatus = 'REOPENED_ESCALATED';
      await supabase
        .from('poles')
        .update({ status: 'FAULT_REPORTED' })
        .eq('pole_id', receipt.pole_id);
    } else {
      // Only close if no other receipt on this work order was reopened
      const { data: siblingReceipts } = await supabase
        .from('citizen_receipts')
        .select('citizen_verdict')
        .eq('wo_id', receipt.wo_id);
      const anyDark = (siblingReceipts ?? []).some((s) => s.citizen_verdict === 'STILL_DARK');
      nextWoStatus = anyDark ? 'REOPENED_ESCALATED' : 'CLOSED_VERIFIED';
      if (nextWoStatus === 'CLOSED_VERIFIED') {
        await supabase.from('poles').update({ status: 'LIT' }).eq('pole_id', receipt.pole_id);
      }
    }

    const { data: updatedWo, error: woErr } = await supabase
      .from('work_orders')
      .update({
        status: nextWoStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('wo_id', receipt.wo_id)
      .select('*')
      .single();

    if (woErr) return jsonResponse(500, { error: woErr.message });

    if (verdict === 'STILL_DARK') {
      const [{ data: poles }, { data: orders }] = await Promise.all([
        supabase.from('poles').select('*'),
        supabase.from('work_orders').select('*'),
      ]);
      const allPoles = (poles ?? []) as Pole[];
      const targetPole = allPoles.find((p) => p.pole_id === receipt.pole_id);
      if (targetPole) {
        const feederCheck = detectFeederOutage(
          targetPole.feeder_id,
          allPoles,
          (orders ?? []) as WorkOrder[]
        );
        if (feederCheck.isFeederOutage) {
          await supabase
            .from('work_orders')
            .update({ feeder_flag: true })
            .eq('wo_id', receipt.wo_id);
        }
      }
    }

    await logAuditEvent({
      actor_role: 'CITIZEN',
      actor_id: maskPhone(phoneE164),
      entity_type: 'work_orders',
      entity_id: receipt.wo_id,
      action: verdict === 'FIXED' ? 'CITIZEN_CONFIRMED_FIXED' : 'CITIZEN_REOPENED_DARK',
      summary:
        verdict === 'FIXED'
          ? `Citizen ${token} confirmed repair via ${body.source || 'APP'}.`
          : `Citizen ${token} reopened via ${body.source || 'APP'} — escalated straight to JE & payment held.`,
      diff_json: { receipt_token: token, verdict, next_status: nextWoStatus },
    });

    return jsonResponse(200, {
      ok: true,
      receipt,
      workOrder: updatedWo,
    });
  } catch (err) {
    return jsonResponse(400, {
      error: err instanceof Error ? err.message : 'Confirmation error',
    });
  }
};
