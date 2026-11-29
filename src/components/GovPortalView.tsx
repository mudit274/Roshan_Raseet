import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  Shield,
  LogOut,
  Clock,
  Check,
  X,
  Download,
  RefreshCw,
} from 'lucide-react';
import type {
  AuditEvent,
  AuthSession,
  CitizenReceipt,
  EscrowBatch,
  Pole,
  RepairProof,
  SMSLog,
  SpotAudit,
  WorkOrder,
} from '../../shared/types';
import { api } from '../lib/api';
import type { RealtimeChangeNotice } from '../lib/supabaseClient';
import { WardMap } from './WardMap';

interface GovPortalViewProps {
  session: AuthSession | null;
  onSessionChange: (session: AuthSession | null) => void;
  realtimeNotice: RealtimeChangeNotice | null;
}

type GovTables = {
  poles: Pole[];
  work_orders: WorkOrder[];
  citizen_receipts: CitizenReceipt[];
  citizen_contacts: Array<{ receipt_token: string; phone_masked: string; created_at: string }>;
  repair_proofs: RepairProof[];
  escrow_batches: EscrowBatch[];
  spot_audits: SpotAudit[];
  sms_logs: SMSLog[];
  audit_events: AuditEvent[];
};

type TableName = keyof GovTables;

export function GovPortalView({
  session,
  onSessionChange,
  realtimeNotice,
}: GovPortalViewProps) {
  const [loginCode, setLoginCode] = useState('JE-PAT-12');
  const [pin, setPin] = useState('3333');
  const [authError, setAuthError] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<'OPS' | 'QUEUES' | 'DB' | 'METRICS'>('DB');
  const [selectedTable, setSelectedTable] = useState<TableName>('work_orders');
  const [searchFilter, setSearchFilter] = useState('');
  const [tables, setTables] = useState<GovTables | null>(null);
  const [flashedIds, setFlashedIds] = useState<Record<string, number>>({});
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  const isGov = session?.role === 'JE' || session?.role === 'COMMISSIONER';

  const loadSnapshot = useCallback(async () => {
    if (!isGov) return;
    try {
      const res = await api.govSnapshot();
      setTables(res.tables);
    } catch (err) {
      setBusyMsg(err instanceof Error ? err.message : 'Failed to load DB snapshot');
    }
  }, [isGov]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    if (!realtimeNotice || !isGov) return;
    if (realtimeNotice.recordId) {
      setFlashedIds((prev) => ({ ...prev, [realtimeNotice.recordId]: Date.now() }));
    }
    void loadSnapshot();
  }, [realtimeNotice, isGov, loadSnapshot]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.loginStaff(loginCode, pin);
      onSessionChange(res.session);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  async function runJeAction(payload: Parameters<typeof api.jeAction>[0], msg: string) {
    setBusyMsg(null);
    try {
      await api.jeAction(payload);
      setBusyMsg(msg);
      await loadSnapshot();
    } catch (err) {
      setBusyMsg(err instanceof Error ? err.message : 'Action failed');
    }
  }

  async function runTimeAdvance(targetDay: 4 | 7 | 14) {
    setBusyMsg(null);
    try {
      const res = await api.simAdvanceTime(targetDay);
      setBusyMsg(
        `Simulated Day ${res.targetDay}: ${res.remindersSent} reminders, ${res.movedToConditional} moved to 14-day LQAS batch, ${res.releasedPayouts} payouts released.`
      );
      await loadSnapshot();
    } catch (err) {
      setBusyMsg(err instanceof Error ? err.message : 'Time simulation error');
    }
  }

  function exportCsv(rows: Array<Record<string, unknown>>) {
    if (rows.length === 0) return;
    const keys = Object.keys(rows[0]);
    const csv = [
      keys.join(','),
      ...rows.map((r) =>
        keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedTable}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!isGov) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-stone-300 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-brand-forest" />
          <h2 className="text-lg font-bold text-brand-forest">
            Gov Employee &amp; Live Database Login
          </h2>
        </div>
        <form onSubmit={handleLogin} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              Official Login Code
            </label>
            <input
              type="text"
              value={loginCode}
              onChange={(e) => setLoginCode(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">PIN</label>
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
          {authError && <p className="text-xs font-medium text-rose-700">{authError}</p>}
          <button
            type="submit"
            className="w-full rounded-xl bg-brand-forest py-2.5 text-sm font-bold text-white hover:opacity-90"
          >
            Sign In to Municipal Console
          </button>
        </form>
        <div className="mt-4 rounded-xl bg-stone-50 p-3 text-xs text-stone-600">
          <p className="font-semibold text-stone-800">Demo Gov Credentials:</p>
          <p>
            • <code>JE-PAT-12</code> / PIN <code>3333</code> — Ward Junior Engineer
          </p>
          <p>
            • <code>COMM-PAT</code> / PIN <code>4444</code> — Municipal Commissioner
          </p>
        </div>
      </div>
    );
  }

  const workOrders = tables?.work_orders ?? [];
  const poles = tables?.poles ?? [];
  const proofs = tables?.repair_proofs ?? [];
  const batches = tables?.escrow_batches ?? [];
  const auditEvents = tables?.audit_events ?? [];

  const jeReviewOrders = workOrders.filter((w) => w.status === 'JE_REVIEW_QUEUE');
  const reopenedOrders = workOrders.filter((w) => w.status === 'REOPENED_ESCALATED');
  const activeBatchOrders = workOrders.filter((w) => w.status === 'CONDITIONAL_ESCROW_BATCH');

  const totalOrders = workOrders.length;
  const verifiedClosed = workOrders.filter((w) =>
    ['CLOSED_VERIFIED', 'PAYOUT_ELIGIBLE'].includes(w.status)
  ).length;
  const blockedFraudInr = workOrders
    .filter((w) =>
      ['FRAUD_HOLD', 'REOPENED_ESCALATED', 'BATCH_FROZEN_100PCT_AUDIT'].includes(w.status)
    )
    .reduce((sum, w) => sum + w.payout_inr, 0);

  const currentRows = ((tables?.[selectedTable] ?? []) as Array<Record<string, unknown>>).filter(
    (row) =>
      !searchFilter.trim() ||
      JSON.stringify(row).toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div className="space-y-5">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-brand-forest">
            {session.display_name} ({session.role})
          </h2>
          <p className="text-xs text-stone-600">
            Full Municipal Access · Live Supabase Realtime Sync Enabled
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['DB', 'Live Database'],
              ['OPS', 'GIS Map & Proofs'],
              ['QUEUES', `JE & LQAS (${jeReviewOrders.length + reopenedOrders.length})`],
              ['METRICS', 'Commissioner KPIs'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                subTab === id
                  ? 'bg-brand-forest text-white'
                  : 'border border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="rounded-xl border border-stone-300 p-1.5 hover:bg-stone-100"
            title="Force Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void api.logoutStaff().then(() => onSessionChange(null))}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-100"
          >
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </div>

      {busyMsg && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950">
          {busyMsg}
        </div>
      )}

      {/* TAB 1: LIVE DATABASE EXPLORER */}
      {subTab === 'DB' && (
        <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-brand-forest" />
              <h3 className="text-sm font-bold text-brand-forest">
                Live Streaming Database Inspector (Updates automatically on every write)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter rows..."
                className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => exportCsv(currentRows)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-100"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {(Object.keys(tables ?? {}) as TableName[]).map((tbl) => (
              <button
                key={tbl}
                type="button"
                onClick={() => setSelectedTable(tbl)}
                className={`rounded-lg px-2.5 py-1 font-mono text-xs ${
                  selectedTable === tbl
                    ? 'bg-brand-amber font-bold text-stone-950'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                {tbl} ({tables?.[tbl].length ?? 0})
              </button>
            ))}
          </div>

          <div className="max-h-[460px] overflow-auto rounded-xl border border-stone-200">
            {currentRows.length === 0 ? (
              <p className="p-4 text-xs text-stone-500">No rows in {selectedTable} yet.</p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-stone-100 text-[11px] uppercase text-stone-600">
                  <tr>
                    {Object.keys(currentRows[0]).map((col) => (
                      <th key={col} className="border-b border-stone-200 px-3 py-2 font-semibold">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {currentRows.map((row, idx) => {
                    const rowId = String(
                      row.wo_id ||
                        row.receipt_token ||
                        row.proof_id ||
                        row.batch_id ||
                        row.audit_id ||
                        row.sms_id ||
                        row.event_id ||
                        row.pole_id ||
                        idx
                    );
                    const isFlashed =
                      flashedIds[rowId] && Date.now() - flashedIds[rowId] < 4000;
                    return (
                      <tr
                        key={rowId}
                        className={`border-b border-stone-100 hover:bg-stone-50 ${
                          isFlashed ? 'animate-row-flash' : ''
                        }`}
                      >
                        {Object.entries(row).map(([col, val]) => (
                          <td
                            key={col}
                            className="max-w-[260px] truncate px-3 py-2 font-mono text-[11px] text-stone-800"
                            title={typeof val === 'object' ? JSON.stringify(val) : String(val ?? '')}
                          >
                            {col === 'image_url' && typeof val === 'string' ? (
                              <a
                                href={val}
                                target="_blank"
                                rel="noreferrer"
                                className="text-brand-forest underline"
                              >
                                View Blurred Photo
                              </a>
                            ) : typeof val === 'object' && val !== null ? (
                              JSON.stringify(val)
                            ) : (
                              String(val ?? '')
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: OPERATIONS GIS MAP, PROOFS & AUDIT STREAM */}
      {subTab === 'OPS' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
              <h3 className="mb-2 text-sm font-bold text-brand-forest">
                Live Ward GIS Topology &amp; Feeder Outage Guard
              </h3>
              <WardMap poles={poles} workOrders={workOrders} heightClass="h-80" />
            </div>

            <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold text-brand-forest">
                Uploaded Face-Blurred Repair Proofs ({proofs.length})
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {proofs.map((pr) => (
                  <div key={pr.proof_id} className="rounded-xl border border-stone-200 p-2.5 text-xs">
                    <img
                      src={pr.image_url}
                      alt={pr.proof_id}
                      className="mb-2 h-36 w-full rounded-lg object-cover"
                    />
                    <div className="flex justify-between font-bold">
                      <span>{pr.wo_id}</span>
                      <span>
                        {pr.routing_decision} ({Math.round(pr.ai_score * 100)}%)
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-stone-600">{pr.ai_breakdown.reasoning}</p>
                    <p className="mt-1 text-[10px] text-stone-500">
                      GPS: {pr.gps_distance_m}m · Faces Blurred: {pr.faces_blurred_count} ·{' '}
                      {pr.ai_provider}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm lg:col-span-5">
            <h3 className="mb-3 text-sm font-bold text-brand-forest">
              Real-Time Event Stream ({auditEvents.length})
            </h3>
            <div className="max-h-[540px] space-y-2 overflow-y-auto text-xs">
              {auditEvents.map((ev) => (
                <div key={ev.event_id} className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                  <div className="flex justify-between text-[10px] text-stone-500">
                    <span className="font-bold text-brand-forest">
                      {ev.actor_role} · {ev.action}
                    </span>
                    <span>{new Date(ev.created_at).toLocaleTimeString()}</span>
                  </div>
                  <p className="mt-1 text-stone-800">{ev.summary}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: JE REVIEW QUEUES, REOPENS & LQAS TIME-TRAVEL */}
      {subTab === 'QUEUES' && (
        <div className="space-y-5">
          {/* Time Travel Simulator */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-xs">
              <Clock className="h-4 w-4 text-brand-forest" />
              <div>
                <strong className="text-brand-forest">
                  7-Day / 14-Day Verification Time-Travel Simulator
                </strong>
                <p className="text-stone-500">
                  Simulate Day-4 SMS reminders, Day-7 silent batching into LQAS Escrow, and Day-14
                  payouts.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              {([4, 7, 14] as const).map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => void runTimeAdvance(day)}
                  className="rounded-xl bg-brand-amber px-3 py-1.5 text-xs font-bold text-stone-950 hover:brightness-95"
                >
                  Advance → Day {day}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Borderline AI Review Queue */}
            <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold text-brand-forest">
                Borderline AI Human Review Queue (0.60–0.80) ({jeReviewOrders.length})
              </h3>
              {jeReviewOrders.length === 0 ? (
                <p className="text-xs text-stone-500">No borderline proofs awaiting review.</p>
              ) : (
                jeReviewOrders.map((wo) => {
                  const pr = proofs.find((p) => p.wo_id === wo.wo_id);
                  return (
                    <div key={wo.wo_id} className="mb-3 rounded-xl border border-stone-200 p-3 text-xs">
                      {pr && (
                        <img
                          src={pr.image_url}
                          alt={pr.proof_id}
                          className="mb-2 h-32 w-full rounded-lg object-cover"
                        />
                      )}
                      <p className="font-bold">
                        {wo.wo_id} · Score: {pr ? Math.round(pr.ai_score * 100) : '?'}%
                      </p>
                      <p className="mb-2 text-stone-600">{pr?.ai_breakdown.reasoning}</p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void runJeAction(
                              { action: 'APPROVE_PROOF', woId: wo.wo_id },
                              `Approved ${wo.wo_id} -> Citizen confirm window started.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runJeAction(
                              { action: 'REJECT_PROOF', woId: wo.wo_id },
                              `Rejected ${wo.wo_id} -> Contractor held.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Citizen Reopen Escalations */}
            <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold text-rose-800">
                Citizen Reopened Escalations (Bypasses Contractor) ({reopenedOrders.length})
              </h3>
              {reopenedOrders.length === 0 ? (
                <p className="text-xs text-stone-500">No citizen-reopened escalations.</p>
              ) : (
                reopenedOrders.map((wo) => (
                  <div key={wo.wo_id} className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs">
                    <p className="font-bold text-rose-950">
                      {wo.wo_id} · Pole {wo.pole_id} · Escrow Frozen (₹{wo.payout_inr})
                    </p>
                    <p className="mb-2 text-rose-900">
                      Citizen replied "2 = Still Dark". Contractor locked out pending JE inspection.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void runJeAction(
                            {
                              action: 'RESOLVE_REOPEN',
                              woId: wo.wo_id,
                              verdict: 'STILL_DARK',
                            },
                            `Confirmed dark on ${wo.wo_id} — re-dispatched with penalty.`
                          )
                        }
                        className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white"
                      >
                        Confirm Still Dark &amp; Penalize
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runJeAction(
                            {
                              action: 'RESOLVE_REOPEN',
                              woId: wo.wo_id,
                              verdict: 'VERIFIED_LIT',
                            },
                            `JE verified ${wo.wo_id} lit on site -> Closed.`
                          )
                        }
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white"
                      >
                        Pole Actually Lit (Close)
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 15% LQAS Supervisor Spot Audits */}
          <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
            <h3 className="mb-3 text-sm font-bold text-brand-forest">
              15% Supervisor LQAS Spot-Check Batches ({batches.length})
            </h3>
            {batches.length === 0 ? (
              <p className="text-xs text-stone-500">
                Advance Time to Day 7 while a ticket is waiting for citizen confirmation to create a
                14-day LQAS silent batch.
              </p>
            ) : (
              <div className="space-y-3">
                {batches.map((b) => {
                  const batchOrder = activeBatchOrders.find((w) => w.escrow_batch_id === b.batch_id);
                  return (
                    <div key={b.batch_id} className="rounded-xl border border-stone-200 p-3 text-xs">
                      <div className="mb-1 flex flex-wrap justify-between font-bold">
                        <span>
                          {b.batch_id} · Contractor {b.contractor_id} · ₹{b.total_inr}
                        </span>
                        <span>{b.status}</span>
                      </div>
                      <p className="mb-2 text-stone-600">
                        Tickets: {b.ticket_count} · Sample Checked: {b.sample_checked}/
                        {b.sample_required} · Failed: {b.sample_failed}
                      </p>
                      {batchOrder &&
                        (b.status === 'CONDITIONAL_14D' || b.status === 'SPOT_CHECKING') && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void runJeAction(
                                  {
                                    action: 'SUBMIT_LQAS_AUDIT',
                                    batchId: b.batch_id,
                                    woId: batchOrder.wo_id,
                                    verdict: 'VERIFIED_LIT',
                                  },
                                  `Spot check on ${batchOrder.wo_id} PASSED — LQAS updated.`
                                )
                              }
                              className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white"
                            >
                              Spot-Check {batchOrder.wo_id}: Verified Lit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runJeAction(
                                  {
                                    action: 'SUBMIT_LQAS_AUDIT',
                                    batchId: b.batch_id,
                                    woId: batchOrder.wo_id,
                                    verdict: 'STILL_DARK',
                                  },
                                  `Spot check FAILED — ENTIRE batch ${b.batch_id} FROZEN for 100% audit!`
                                )
                              }
                              className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white"
                            >
                              Spot-Check {batchOrder.wo_id}: Still Dark (Freeze Whole Batch)
                            </button>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: COMMISSIONER KPI DASHBOARD */}
      {subTab === 'METRICS' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-stone-500">Verified Closure Rate</p>
            <p className="mt-1 text-2xl font-bold text-brand-forest">
              {totalOrders ? Math.round((verifiedClosed / totalOrders) * 100) : 0}%
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Baseline before Roshni Raseed: 0% · Pilot Target: ≥ 65%
            </p>
          </div>
          <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-stone-500">Blocked / Frozen Payouts</p>
            <p className="mt-1 text-2xl font-bold text-rose-700">
              ₹{blockedFraudInr.toLocaleString('en-IN')}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Phantom/spoofed closures held before release
            </p>
          </div>
          <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-stone-500">Work Orders vs Receipts</p>
            <p className="mt-1 text-2xl font-bold text-brand-forest">
              {totalOrders} / {tables?.citizen_receipts.length ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              15m clustering preserves 100% of citizen receipts
            </p>
          </div>
          <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold text-stone-500">DPDP Privacy Redactions</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700">
              {proofs.reduce((s, p) => s + p.faces_blurred_count, 0)} faces
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Blurred on-device prior to Storage &amp; Gemini API
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
