import type { Handler } from '@netlify/functions';
import crypto from 'node:crypto';
import { getSupabaseAdmin, jsonResponse, logAuditEvent } from './_lib/supabaseAdmin';
import { requireStaffRole } from './_lib/auth';
import { evaluateLqasBatch } from '../../shared/workflow';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  const session = await requireStaffRole(event, ['JE', 'COMMISSIONER']);
  if (!session) {
    return jsonResponse(401, { error: 'Junior Engineer or Commissioner login required.' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      action?: 'APPROVE_PROOF' | 'REJECT_PROOF' | 'RESOLVE_REOPEN' | 'SUBMIT_LQAS_AUDIT';
      woId?: string;
      batchId?: string;
      verdict?: 'VERIFIED_LIT' | 'STILL_DARK';
      notes?: string;
    };

    const supabase = getSupabaseAdmin();

    if (body.action === 'APPROVE_PROOF' || body.action === 'REJECT_PROOF') {
      const woId = (body.woId || '').trim();
      if (!woId) return jsonResponse(400, { error: 'woId required.' });
      const nextStatus =
        body.action === 'APPROVE_PROOF' ? 'PENDING_CITIZEN_CONFIRM' : 'FRAUD_HOLD';

      const { data: wo, error } = await supabase
        .from('work_orders')
        .update({
          status: nextStatus,
          confirm_window_ends_at:
            nextStatus === 'PENDING_CITIZEN_CONFIRM'
              ? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
              : null,
          updated_at: new Date().toISOString(),
        })
        .eq('wo_id', woId)
        .select('*')
        .single();

      if (error) return jsonResponse(500, { error: error.message });

      await logAuditEvent({
        actor_role: session.role,
        actor_id: session.account_id,
        entity_type: 'work_orders',
        entity_id: woId,
        action: body.action,
        summary: `${session.display_name} marked borderline proof -> ${nextStatus}.`,
        diff_json: { notes: body.notes || '' },
      });
      return jsonResponse(200, { ok: true, workOrder: wo });
    }

    if (body.action === 'RESOLVE_REOPEN') {
      const woId = (body.woId || '').trim();
      if (!woId) return jsonResponse(400, { error: 'woId required.' });
      const nextStatus =
        body.verdict === 'VERIFIED_LIT' ? 'CLOSED_VERIFIED' : 'ASSIGNED_WORK_ORDER';

      const { data: wo, error } = await supabase
        .from('work_orders')
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('wo_id', woId)
        .select('*')
        .single();

      if (error) return jsonResponse(500, { error: error.message });

      if (body.verdict === 'VERIFIED_LIT') {
        await supabase.from('poles').update({ status: 'LIT' }).eq('pole_id', wo.pole_id);
      }

      await logAuditEvent({
        actor_role: session.role,
        actor_id: session.account_id,
        entity_type: 'work_orders',
        entity_id: woId,
        action: 'JE_REOPEN_INSPECTION',
        summary: `JE inspection on reopened ${woId}: ${body.verdict || 'RE_DISPATCHED'} -> ${nextStatus}.`,
        diff_json: { notes: body.notes || '' },
      });

      return jsonResponse(200, { ok: true, workOrder: wo });
    }

    if (body.action === 'SUBMIT_LQAS_AUDIT') {
      const batchId = (body.batchId || '').trim();
      const woId = (body.woId || '').trim();
      const verdict = body.verdict;
      if (!batchId || !woId || (verdict !== 'VERIFIED_LIT' && verdict !== 'STILL_DARK')) {
        return jsonResponse(400, { error: 'batchId, woId, and verdict required.' });
      }

      const { data: batch, error: bErr } = await supabase
        .from('escrow_batches')
        .select('*')
        .eq('batch_id', batchId)
        .single();
      if (bErr || !batch) return jsonResponse(404, { error: 'Escrow batch not found.' });

      await supabase.from('spot_audits').insert({
        audit_id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        batch_id: batchId,
        wo_id: woId,
        supervisor_id: session.account_id,
        verdict,
        notes: body.notes || '',
      });

      const nextChecked = batch.sample_checked + 1;
      const nextFailed = batch.sample_failed + (verdict === 'STILL_DARK' ? 1 : 0);
      const lqas = evaluateLqasBatch(batch.ticket_count, nextChecked, nextFailed);

      const { data: updatedBatch } = await supabase
        .from('escrow_batches')
        .update({
          sample_checked: nextChecked,
          sample_failed: nextFailed,
          sample_required: lqas.sampleRequired,
          status: lqas.batchStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('batch_id', batchId)
        .select('*')
        .single();

      if (lqas.batchStatus === 'FROZEN_100PCT_AUDIT') {
        await supabase
          .from('work_orders')
          .update({
            status: 'BATCH_FROZEN_100PCT_AUDIT',
            updated_at: new Date().toISOString(),
          })
          .eq('escrow_batch_id', batchId);
      } else if (lqas.batchStatus === 'RELEASED') {
        await supabase
          .from('work_orders')
          .update({
            status: 'PAYOUT_ELIGIBLE',
            updated_at: new Date().toISOString(),
          })
          .eq('escrow_batch_id', batchId);
      }

      await logAuditEvent({
        actor_role: session.role,
        actor_id: session.account_id,
        entity_type: 'escrow_batches',
        entity_id: batchId,
        action: `LQAS_${lqas.batchStatus}`,
        summary: `Spot audit on ${woId} = ${verdict}. Batch ${batchId} (${nextChecked}/${lqas.sampleRequired}, failed ${nextFailed}) -> ${lqas.batchStatus}.`,
      });

      return jsonResponse(200, { ok: true, batch: updatedBatch });
    }

    return jsonResponse(400, { error: 'Unsupported JE action.' });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'JE action failed',
    });
  }
};
