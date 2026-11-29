import { useCallback, useEffect, useState } from 'react';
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
  preferQueues?: number;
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
  preferQueues = 0,
}: GovPortalViewProps) {
  const [loginCode, setLoginCode] = useState('JE-PAT-12');
  const [pin, setPin] = useState('3333');
  const [authError, setAuthError] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<'DB' | 'OPS' | 'QUEUES' | 'METRICS'>('DB');

  useEffect(() => {
    if (preferQueues > 0) {
      setSubTab('QUEUES');
    }
  }, [preferQueues]);
  const [selectedTable, setSelectedTable] = useState<TableName>('work_orders');
  const [searchFilter, setSearchFilter] = useState('');
  const [tables, setTables] = useState<GovTables | null>(null);
  const [flashedIds, setFlashedIds] = useState<Record<string, number>>({});
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [activeSimDay, setActiveSimDay] = useState<0 | 4 | 7 | 14>(0);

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
    setActiveSimDay(targetDay);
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
      <div className="mx-auto max-w-[460px] pt-6">
        <div className="rr-panel">
          <form onSubmit={handleLogin} className="rr-panel-body space-y-4">
            <div>
              <h2 className="rr-h2">Official sign-in</h2>
              <p className="rr-sub mt-1">Junior Engineer and Commissioner accounts.</p>
            </div>
            <div>
              <label className="rr-label" htmlFor="gov-code">
                Login code
              </label>
              <input
                id="gov-code"
                value={loginCode}
                onChange={(e) => setLoginCode(e.target.value)}
                className="rr-input font-mono"
              />
            </div>
            <div>
              <label className="rr-label" htmlFor="gov-pin">
                PIN
              </label>
              <input
                id="gov-pin"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="rr-input font-mono"
              />
            </div>
            {authError && <p className="text-[0.8125rem] font-medium text-clay-700">{authError}</p>}
            <button type="submit" className="rr-btn rr-btn-primary w-full">
              Sign in
            </button>
            <div className="rr-quiet p-3 text-[0.8125rem] text-ink-soft">
              <p className="mb-1.5 font-medium text-ink">Demo accounts</p>
              <p className="rr-id">JE-PAT-12 / 3333 · COMM-PAT / 4444</p>
            </div>
          </form>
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
  const verifiedPct = totalOrders ? Math.round((verifiedClosed / totalOrders) * 100) : 0;
  const blockedFraudInr = workOrders
    .filter((w) =>
      ['FRAUD_HOLD', 'REOPENED_ESCALATED', 'BATCH_FROZEN_100PCT_AUDIT'].includes(w.status)
    )
    .reduce((sum, w) => sum + w.payout_inr, 0);
  const facesBlurredTotal = proofs.reduce((s, p) => s + p.faces_blurred_count, 0);

  const currentRows = ((tables?.[selectedTable] ?? []) as Array<Record<string, unknown>>).filter(
    (row) =>
      !searchFilter.trim() ||
      JSON.stringify(row).toLowerCase().includes(searchFilter.toLowerCase())
  );

  // Trend points ending at current live verifiedPct
  const trendY = (pct: number) => 140 - (Math.min(100, Math.max(0, pct)) / 100) * 110;
  const liveEndY = trendY(verifiedPct);

  return (
    <div className="space-y-5">
      {/* Official Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-ink font-mono text-xs font-semibold text-canvas">
            {session.role === 'COMMISSIONER' ? 'MC' : 'JE'}
          </div>
          <div>
            <p className="font-semibold leading-tight">{session.display_name}</p>
            <p className="rr-id text-ink-soft">
              {session.login_code} · {session.role}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void loadSnapshot()} className="rr-btn rr-btn-sm">
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void api.logoutStaff().then(() => onSessionChange(null))}
            className="rr-btn rr-btn-sm"
          >
            Sign out
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="rr-tabs" role="tablist" aria-label="Government views">
        <button
          type="button"
          className="rr-tab"
          role="tab"
          aria-selected={subTab === 'DB'}
          onClick={() => setSubTab('DB')}
        >
          Live database
        </button>
        <button
          type="button"
          className="rr-tab"
          role="tab"
          aria-selected={subTab === 'OPS'}
          onClick={() => setSubTab('OPS')}
        >
          Map and proofs
        </button>
        <button
          type="button"
          className="rr-tab"
          role="tab"
          aria-selected={subTab === 'QUEUES'}
          onClick={() => setSubTab('QUEUES')}
        >
          Review queues ({jeReviewOrders.length + reopenedOrders.length})
        </button>
        <button
          type="button"
          className="rr-tab"
          role="tab"
          aria-selected={subTab === 'METRICS'}
          onClick={() => setSubTab('METRICS')}
        >
          Commissioner
        </button>
      </div>

      {busyMsg && (
        <div className="rounded-xl border border-lamp-300 bg-lamp-50 px-4 py-2.5 text-sm text-lamp-700">
          {busyMsg}
        </div>
      )}

      {/* Sub-tab 1 — Live Database Explorer */}
      {subTab === 'DB' && (
        <div className="rr-panel">
          <div className="rr-panel-head">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(tables ?? {}) as TableName[]).map((tbl) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setSelectedTable(tbl)}
                  className={`rr-chip font-mono ${
                    selectedTable === tbl ? 'rr-chip-pending' : 'rr-chip-neutral'
                  }`}
                >
                  {tbl}{' '}
                  <b className="ml-1 font-semibold">{tables?.[tbl].length ?? 0}</b>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-b border-rule px-5 py-3">
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter rows"
              aria-label="Filter rows"
              className="rr-input max-w-[320px]"
            />
            <button
              type="button"
              onClick={() => exportCsv(currentRows)}
              className="rr-btn rr-btn-sm"
            >
              Export CSV
            </button>
            <span className="ml-auto rr-chip rr-chip-lit">
              <span className="rr-dot bg-moss-500 animate-breathe" />
              Streaming
            </span>
          </div>

          <div className="rr-scroll max-h-[440px] overflow-auto">
            {currentRows.length === 0 ? (
              <p className="p-5 text-sm text-ink-soft">No rows in {selectedTable} yet.</p>
            ) : (
              <table className="rr-table">
                <thead>
                  <tr>
                    {Object.keys(currentRows[0]).map((col) => (
                      <th key={col}>{col}</th>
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
                      <tr key={rowId} className={isFlashed ? 'animate-row-flash' : ''}>
                        {Object.entries(row).map(([col, val]) => (
                          <td
                            key={col}
                            className="rr-id max-w-[260px] truncate"
                            title={
                              typeof val === 'object' ? JSON.stringify(val) : String(val ?? '')
                            }
                          >
                            {col === 'image_url' && typeof val === 'string' ? (
                              <a
                                href={val}
                                target="_blank"
                                rel="noreferrer"
                                className="rr-id text-lamp-700 underline underline-offset-2"
                              >
                                View photo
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

      {/* Sub-tab 2 — Map and Proofs */}
      {subTab === 'OPS' && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-8">
            <div className="rr-panel">
              <div className="rr-panel-head">
                <h2 className="rr-h3">Ward proofs on the map</h2>
                <span className="rr-chip rr-chip-neutral">{proofs.length} proofs</span>
              </div>
              <div className="p-3">
                <WardMap poles={poles} workOrders={workOrders} heightClass="h-[260px]" />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {proofs.length === 0 ? (
                <div className="rr-panel p-5 text-sm text-ink-soft sm:col-span-2">
                  No repair proofs uploaded yet.
                </div>
              ) : (
                proofs.map((pr) => (
                  <article key={pr.proof_id} className="rr-slip">
                    <div className="rr-sheet">
                      <div className="rr-night relative mb-3 aspect-[16/10] overflow-hidden rounded-lg">
                        <img
                          src={pr.image_url}
                          alt={pr.proof_id}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="rr-id font-semibold">{pr.wo_id}</p>
                        <span
                          className={`rr-chip ${
                            pr.routing_decision === 'PASS'
                              ? 'rr-chip-lit'
                              : pr.routing_decision === 'JE_REVIEW'
                              ? 'rr-chip-pending'
                              : 'rr-chip-dark'
                          }`}
                        >
                          {pr.ai_score.toFixed(2)} {pr.routing_decision.toLowerCase()}
                        </span>
                      </div>
                      <p className="mt-2 text-2xs text-ink-soft">
                        GPS {pr.gps_distance_m} m · {pr.faces_blurred_count} faces blurred ·{' '}
                        {pr.ai_provider}
                      </p>
                      <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-ink-soft">
                        {pr.ai_breakdown.reasoning}
                      </p>
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-4">
            <div className="rr-panel">
              <div className="rr-panel-head">
                <h2 className="rr-h3">Audit trail</h2>
                <span className="rr-chip rr-chip-neutral">
                  <span className="rr-dot bg-moss-500 animate-breathe" />
                  Live
                </span>
              </div>
              <ul className="rr-scroll max-h-[520px] divide-y divide-rule overflow-y-auto">
                {auditEvents.map((ev) => (
                  <li key={ev.event_id} className="px-5 py-3">
                    <p className="text-[0.8125rem]">{ev.summary}</p>
                    <p className="mt-0.5 font-mono text-2xs text-ink-faint">
                      {ev.actor_role} · {ev.action} ·{' '}
                      {new Date(ev.created_at).toLocaleTimeString()}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Sub-tab 3 — JE Review Queues & LQAS */}
      {subTab === 'QUEUES' && (
        <div className="space-y-5">
          <div className="rr-panel">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <h2 className="rr-h3">Time-travel simulator</h2>
                <p className="rr-sub mt-0.5">
                  Move the clock to test Day-4 reminders, Day-7 LQAS batching, and Day-14 escrow
                  release.
                </p>
              </div>
              <div className="rr-tabs">
                <button
                  type="button"
                  className="rr-tab"
                  data-active={activeSimDay === 0}
                  onClick={() => setActiveSimDay(0)}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  data-active={activeSimDay === 4}
                  onClick={() => void runTimeAdvance(4)}
                >
                  Day 4<span className="font-normal text-ink-faint">reminder</span>
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  data-active={activeSimDay === 7}
                  onClick={() => void runTimeAdvance(7)}
                >
                  Day 7<span className="font-normal text-ink-faint">lqas batch</span>
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  data-active={activeSimDay === 14}
                  onClick={() => void runTimeAdvance(14)}
                >
                  Day 14<span className="font-normal text-ink-faint">release</span>
                </button>
              </div>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Borderline Proofs */}
            <div className="rr-panel">
              <div className="rr-panel-head">
                <div>
                  <h2 className="rr-h3">Borderline proofs</h2>
                  <p className="rr-sub mt-0.5">The AI scored these 0.60 to 0.80. You decide.</p>
                </div>
                <span className="rr-chip rr-chip-pending">{jeReviewOrders.length} waiting</span>
              </div>
              <div className="divide-y divide-rule">
                {jeReviewOrders.length === 0 ? (
                  <p className="p-5 text-sm text-ink-soft">No borderline proofs awaiting review.</p>
                ) : (
                  jeReviewOrders.map((wo) => {
                    const pr = proofs.find((p) => p.wo_id === wo.wo_id);
                    return (
                      <div key={wo.wo_id} className="p-5">
                        <div className="flex gap-4">
                          {pr && (
                            <img
                              src={pr.image_url}
                              alt={pr.proof_id}
                              className="rr-night h-20 w-28 flex-none rounded-lg object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="rr-id font-semibold">
                              {wo.wo_id} · {wo.pole_id}
                            </p>
                            <div className="mt-1.5 flex items-center gap-2">
                              <span className="rr-chip rr-chip-pending">
                                score {pr ? pr.ai_score.toFixed(2) : '?'}
                              </span>
                            </div>
                            <p className="mt-2 text-[0.8125rem] leading-relaxed text-ink-soft">
                              {pr?.ai_breakdown.reasoning}
                            </p>
                          </div>
                        </div>
                        <div className="mt-3.5 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void runJeAction(
                                { action: 'APPROVE_PROOF', woId: wo.wo_id },
                                `Approved ${wo.wo_id} -> Citizen confirmation started.`
                              )
                            }
                            className="rr-btn rr-btn-sm rr-btn-primary"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runJeAction(
                                { action: 'REJECT_PROOF', woId: wo.wo_id },
                                `Rejected ${wo.wo_id} -> Contractor held.`
                              )
                            }
                            className="rr-btn rr-btn-sm rr-btn-danger"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Citizen Reopens + LQAS Spot Checks */}
            <div className="space-y-5">
              <div className="rr-panel">
                <div className="rr-panel-head">
                  <div>
                    <h2 className="rr-h3">Citizens who reopened</h2>
                    <p className="rr-sub mt-0.5">
                      They replied 2 (still dark). Bypasses contractor directly to you.
                    </p>
                  </div>
                  <span className="rr-chip rr-chip-dark">{reopenedOrders.length} open</span>
                </div>
                <div className="rr-panel-body space-y-4">
                  {reopenedOrders.length === 0 ? (
                    <p className="text-sm text-ink-soft">No citizen-reopened escalations.</p>
                  ) : (
                    reopenedOrders.map((wo) => (
                      <div key={wo.wo_id} className="rr-quiet p-3.5">
                        <p className="rr-id font-semibold">
                          {wo.wo_id} · {wo.pole_id} · ₹{wo.payout_inr} frozen
                        </p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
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
                            className="rr-btn rr-btn-sm rr-btn-danger"
                          >
                            Confirm dark and penalise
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
                            className="rr-btn rr-btn-sm"
                          >
                            Pole is actually lit
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="rr-panel">
                <div className="rr-panel-head">
                  <div>
                    <h2 className="rr-h3">Supervisor spot checks</h2>
                    <p className="rr-sub mt-0.5">
                      15% of every silent batch is re-checked on the ground.
                    </p>
                  </div>
                </div>
                <div className="rr-panel-body space-y-3.5">
                  {batches.length === 0 ? (
                    <p className="text-sm text-ink-soft">
                      Advance clock to Day 7 while a ticket is awaiting citizen confirmation to
                      create a 14-day LQAS batch.
                    </p>
                  ) : (
                    batches.map((b) => {
                      const batchOrder = activeBatchOrders.find(
                        (w) => w.escrow_batch_id === b.batch_id
                      );
                      const isFrozen = b.status === 'FROZEN_100PCT_AUDIT';
                      return (
                        <div key={b.batch_id} className="rr-quiet p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="rr-id font-semibold">{b.batch_id}</p>
                            <span
                              className={`rr-chip ${
                                isFrozen
                                  ? 'rr-chip-dark'
                                  : b.status === 'RELEASED'
                                  ? 'rr-chip-lit'
                                  : 'rr-chip-pending'
                              }`}
                            >
                              {b.sample_checked} of {b.sample_required} sampled · {b.status}
                            </span>
                          </div>
                          {batchOrder &&
                            (b.status === 'CONDITIONAL_14D' || b.status === 'SPOT_CHECKING') && (
                              <div className="mt-3 grid grid-cols-2 gap-2">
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
                                      `Spot check on ${batchOrder.wo_id} PASSED.`
                                    )
                                  }
                                  className="rr-btn rr-btn-sm rr-btn-primary"
                                >
                                  Verified lit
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
                                      `Spot check FAILED — batch ${b.batch_id} FROZEN for 100% audit.`
                                    )
                                  }
                                  className="rr-btn rr-btn-sm rr-btn-danger"
                                >
                                  Still dark, freeze batch
                                </button>
                              </div>
                            )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sub-tab 4 — Commissioner KPIs */}
      {subTab === 'METRICS' && (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rr-kpi">
              <p className="text-[0.8125rem] text-ink-soft">Closures with verified proof</p>
              <p className="rr-kpi-n text-moss-600">
                {verifiedPct}
                <span className="text-xl font-medium text-ink-soft">%</span>
              </p>
              <div className="rr-meter mt-1">
                <i className="bg-moss-500" style={{ width: `${verifiedPct}%` }} />
              </div>
              <p className="text-2xs text-ink-soft">
                Target 65% · was 0% before Roshni Raseed
              </p>
            </div>

            <div className="rr-kpi">
              <p className="text-[0.8125rem] text-ink-soft">Payouts blocked / frozen</p>
              <p className="rr-kpi-n text-clay-600">
                ₹{blockedFraudInr.toLocaleString('en-IN')}
              </p>
              <div className="rr-meter mt-1">
                <i
                  className="bg-clay-500"
                  style={{ width: blockedFraudInr > 0 ? '48%' : '0%' }}
                />
              </div>
              <p className="text-2xs text-ink-soft">
                Phantom or reopened closures held before release
              </p>
            </div>

            <div className="rr-kpi">
              <p className="text-[0.8125rem] text-ink-soft">Work orders against receipts</p>
              <p className="rr-kpi-n">
                {totalOrders}
                <span className="text-xl font-medium text-ink-soft">
                  {' '}
                  / {tables?.citizen_receipts.length ?? 0}
                </span>
              </p>
              <div className="rr-meter mt-1">
                <i
                  className="bg-lamp-400"
                  style={{
                    width: `${
                      tables?.citizen_receipts.length
                        ? Math.min(100, Math.round((totalOrders / tables.citizen_receipts.length) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="text-2xs text-ink-soft">15 m clustering preserves every receipt</p>
            </div>

            <div className="rr-kpi">
              <p className="text-[0.8125rem] text-ink-soft">Faces blurred before upload</p>
              <p className="rr-kpi-n text-iris-600">{facesBlurredTotal}</p>
              <div className="rr-meter mt-1">
                <i className="bg-iris-500" style={{ width: '100%' }} />
              </div>
              <p className="text-2xs text-ink-soft">
                Redacted on-device under the DPDP Act
              </p>
            </div>
          </div>

          <div className="rr-panel">
            <div className="rr-panel-head">
              <h2 className="rr-h3">Ward 12 verified closure trajectory</h2>
              <span className="rr-chip rr-chip-neutral">Live rate: {verifiedPct}%</span>
            </div>
            <div className="rr-panel-body">
              <svg
                viewBox="0 0 900 190"
                className="w-full"
                role="img"
                aria-label={`Verified closure rate against 65% pilot target; current live rate ${verifiedPct}%`}
              >
                <g stroke="var(--line)" strokeWidth="1">
                  <path d="M56 30h824M56 57.5h824M56 85h824M56 112.5h824M56 140h824" />
                </g>
                <g
                  fontSize="10"
                  fill="#8A968E"
                  fontFamily="IBM Plex Mono, monospace"
                  textAnchor="end"
                >
                  <text x="48" y="33">
                    100
                  </text>
                  <text x="48" y="88">
                    50
                  </text>
                  <text x="48" y="143">
                    0
                  </text>
                </g>
                <path
                  d="M56 68.5h824"
                  stroke="#5C9A74"
                  strokeWidth="1.3"
                  strokeDasharray="6 5"
                />
                <text
                  x="64"
                  y="64"
                  fontSize="10"
                  fill="#36634A"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  pilot target 65%
                </text>
                <path
                  d={`M56 140 L262 126 L468 106 L674 ${Math.min(132, liveEndY + 12)} L880 ${liveEndY} L880 140 L56 140 Z`}
                  fill="#E2BB6D"
                  fillOpacity=".18"
                />
                <path
                  d={`M56 140 L262 126 L468 106 L674 ${Math.min(132, liveEndY + 12)} L880 ${liveEndY}`}
                  fill="none"
                  stroke="#C58B30"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <circle cx="880" cy={liveEndY} r="4.5" fill="#C58B30" />
                <text
                  x="874"
                  y={Math.max(18, liveEndY - 9)}
                  fontSize="12"
                  fontWeight="600"
                  fill="#8A5A1B"
                  textAnchor="end"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {verifiedPct}%
                </text>
                <text
                  x="56"
                  y="175"
                  fontSize="10"
                  fill="#843F33"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  baseline 0% verified before Roshni Raseed
                </text>
              </svg>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
