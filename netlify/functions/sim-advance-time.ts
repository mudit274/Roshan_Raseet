import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { requireStaffRole } from './_lib/auth';
import { dispatchSms } from './_lib/smsGateway';
import { evaluateLqasBatch } from '../../shared/workflow';
import type { WorkOrder } from '../../shared/types';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['JE', 'COMMISSIONER']);
  if (!session) {
    return jsonResponse(401, { error: 'Gov Employee authentication required for time simulator.' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as { targetDay?: 4 | 7 | 14 };
    const targetDay = body.targetDay || 4;
    const supabase = getSupabaseAdmin();

    const { data: activeOrders, error: oErr } = await supabase
      .from('work_orders')
      .select('*')
      .in('status', ['PENDING_CITIZEN_CONFIRM', 'CONDITIONAL_ESCROW_BATCH', 'CLOSED_VERIFIED']);
    if (oErr) return jsonResponse(500, { error: oErr.message });

    const orders = (activeOrders ?? []) as WorkOrder[];
    let remindersSent = 0;
    let movedToConditional = 0;
    let releasedPayouts = 0;

    if (targetDay === 4) {
      for (const wo of orders.filter((o) => o.status === 'PENDING_CITIZEN_CONFIRM')) {
        await supabase
          .from('work_orders')
          .update({ sim_days_elapsed: 4, updated_at: new Date().toISOString() })
          .eq('wo_id', wo.wo_id);

        const { data: pendingReceipts } = await supabase
          .from('citizen_receipts')
          .select('receipt_token')
          .eq('wo_id', wo.wo_id)
          .eq('citizen_verdict', 'PENDING')
          .eq('day4_reminder_sent', false);

        const tokens = (pendingReceipts ?? []).map((r) => r.receipt_token);
        if (tokens.length > 0) {
          const { data: contacts } = await supabase
            .from('citizen_contacts')
            .select('receipt_token, phone_e164')
            .in('receipt_token', tokens);

          for (const c of contacts ?? []) {
            await dispatchSms({
              phoneE164: c.phone_e164,
              receiptToken: c.receipt_token,
              messageBody: `Day-4 Reminder: Please reply 1 (Fixed) or 2 (Still Dark) for Receipt ${c.receipt_token}.`,
            });
            await supabase
              .from('citizen_receipts')
              .update({ day4_reminder_sent: true })
              .eq('receipt_token', c.receipt_token);
            remindersSent++;
          }
        }
      }
    }

    if (targetDay >= 7) {
      const silentOrders = orders.filter((o) => o.status === 'PENDING_CITIZEN_CONFIRM');
      const byContractor = new Map<string, WorkOrder[]>();
      for (const wo of silentOrders) {
        const list = byContractor.get(wo.contractor_id) ?? [];
        list.push(wo);
        byContractor.set(wo.contractor_id, list);
      }

      for (const [contractorId, group] of byContractor.entries()) {
        const batchId = `ESC-${contractorId}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
        const totalInr = group.reduce((sum, w) => sum + w.payout_inr, 0);
        const { sampleRequired } = evaluateLqasBatch(group.length, 0, 0);

        await supabase.from('escrow_batches').insert({
          batch_id: batchId,
          contractor_id: contractorId,
          ward_id: 'PAT-W12',
          status: 'CONDITIONAL_14D',
          total_inr: totalInr,
          ticket_count: group.length,
          sample_required: sampleRequired,
          sample_checked: 0,
          sample_failed: 0,
        });

        for (const wo of group) {
          await supabase
            .from('work_orders')
            .update({
              status: 'CONDITIONAL_ESCROW_BATCH',
              escrow_batch_id: batchId,
              sim_days_elapsed: Math.max(wo.sim_days_elapsed, 7),
              updated_at: new Date().toISOString(),
            })
            .eq('wo_id', wo.wo_id);
          await supabase
            .from('citizen_receipts')
            .update({ citizen_verdict: 'SILENT', updated_at: new Date().toISOString() })
            .eq('wo_id', wo.wo_id)
            .eq('citizen_verdict', 'PENDING');
          movedToConditional++;
        }
      }
    }

    if (targetDay === 14) {
      // Release verified citizen-confirmed orders at Day 14
      for (const wo of orders.filter((o) => o.status === 'CLOSED_VERIFIED')) {
        await supabase
          .from('work_orders')
          .update({
            status: 'PAYOUT_ELIGIBLE',
            sim_days_elapsed: 14,
            updated_at: new Date().toISOString(),
          })
          .eq('wo_id', wo.wo_id);
        releasedPayouts++;
      }

      // Check conditional escrow batches — only release if LQAS passed
      const { data: batches } = await supabase
        .from('escrow_batches')
        .select('*')
        .in('status', ['CONDITIONAL_14D', 'SPOT_CHECKING', 'RELEASED']);

      for (const b of batches ?? []) {
        const lqas = evaluateLqasBatch(b.ticket_count, b.sample_checked, b.sample_failed);
        if (lqas.batchStatus === 'RELEASED') {
          await supabase
            .from('escrow_batches')
            .update({ status: 'RELEASED', updated_at: new Date().toISOString() })
            .eq('batch_id', b.batch_id);
          await supabase
            .from('work_orders')
            .update({
              status: 'PAYOUT_ELIGIBLE',
              sim_days_elapsed: 14,
              updated_at: new Date().toISOString(),
            })
            .eq('escrow_batch_id', b.batch_id);
          releasedPayouts += b.ticket_count;
        }
      }
    }

    await logAuditEvent({
      actor_role: session.role,
      actor_id: session.account_id,
      entity_type: 'simulation',
      entity_id: `DAY_${targetDay}`,
      action: `SIM_ADVANCE_DAY_${targetDay}`,
      summary: `Simulated Day ${targetDay}: ${remindersSent} reminders, ${movedToConditional} moved to 14d LQAS batch, ${releasedPayouts} payouts eligible.`,
    });

    return jsonResponse(200, {
      ok: true,
      targetDay,
      remindersSent,
      movedToConditional,
      releasedPayouts,
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Time simulation error',
    });
  }
};
