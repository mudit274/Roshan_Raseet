import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock } from 'lucide-react';
import type { AuditEvent, CitizenReceipt, Pole, RepairProof, WorkOrder } from '../../shared/types';
import { tr, type UiLang } from '../lib/i18n';

interface LiveDashboardSectionProps {
  lang: UiLang;
  poles: Pole[];
  workOrders: WorkOrder[];
  recentReceipts: CitizenReceipt[];
  repairProofs: RepairProof[];
  auditEvents: AuditEvent[];
  selectedPoleId: string | null;
  wardFilter: string;
  onWardFilterChange: (ward: string) => void;
  onSelectPole: (pole: Pole) => void;
  onOpenReceipt: (token: string) => void;
  onHighlightedPolesChange?: (ids: Set<string> | null) => void;
}

type KpiMode = 'k1' | 'k2' | 'k3' | 'k4' | null;
type StatusFilter = 'all' | 'lit' | 'repair' | 'reopened';

function MiniSpark({ values, tone }: { values: number[]; tone: 'ok' | 'warn' }) {
  const w = 120;
  const h = 40;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pts = values.map((v, i) => [
    (i / Math.max(1, values.length - 1)) * w,
    h - 4 - ((v - min) / range) * (h - 10),
  ]);
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const color = tone === 'ok' ? 'var(--ok)' : 'var(--warn)';

  return (
    <svg
      className="pointer-events-none absolute bottom-3 right-3.5 h-11 w-[42%] overflow-visible"
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke="var(--line)" />
      <path d={`${d} L${w} ${h} L0 ${h}Z`} fill={color} opacity="0.16" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3.4" fill={color} />
    </svg>
  );
}

function classifyPole(pole: Pole, wo?: WorkOrder): 'lit' | 'repair' | 'reopened' {
  if (
    pole.status === 'FEEDER_OUTAGE' ||
    pole.status === 'FAULT_REPORTED' ||
    wo?.status === 'REOPENED_ESCALATED' ||
    wo?.status === 'FRAUD_HOLD' ||
    wo?.status === 'BATCH_FROZEN_100PCT_AUDIT'
  ) {
    return wo &&
      !['REOPENED_ESCALATED', 'FRAUD_HOLD', 'BATCH_FROZEN_100PCT_AUDIT'].includes(wo.status)
      ? 'repair'
      : 'reopened';
  }
  if (wo && !['CLOSED_VERIFIED', 'PAYOUT_ELIGIBLE'].includes(wo.status)) {
    return 'repair';
  }
  return 'lit';
}

export function LiveDashboardSection({
  lang,
  poles,
  workOrders,
  recentReceipts,
  repairProofs,
  auditEvents,
  selectedPoleId,
  wardFilter,
  onWardFilterChange,
  onSelectPole,
  onOpenReceipt,
}: LiveDashboardSectionProps) {
  const [kpiMode, setKpiMode] = useState<KpiMode>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [limit, setLimit] = useState(10);

  const wards = useMemo(() => {
    const map = new Map<string, string>();
    poles.forEach((p) => {
      if (!map.has(p.ward_id)) map.set(p.ward_id, `${p.ward_name} (${p.city})`);
    });
    return Array.from(map.entries());
  }, [poles]);

  const wardPoles = useMemo(
    () => (wardFilter === 'ALL' ? poles : poles.filter((p) => p.ward_id === wardFilter)),
    [poles, wardFilter]
  );

  const openOrderByPole = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const wo of workOrders) {
      if (wo.status !== 'CLOSED_VERIFIED' && wo.status !== 'PAYOUT_ELIGIBLE') {
        if (!map.has(wo.pole_id)) map.set(wo.pole_id, wo);
      }
    }
    return map;
  }, [workOrders]);

  const latestOrderByPole = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const wo of workOrders) {
      if (!map.has(wo.pole_id)) map.set(wo.pole_id, wo);
    }
    return map;
  }, [workOrders]);

  const latestReceiptByPole = useMemo(() => {
    const map = new Map<string, CitizenReceipt>();
    for (const rec of recentReceipts) {
      if (!map.has(rec.pole_id)) map.set(rec.pole_id, rec);
    }
    return map;
  }, [recentReceipts]);

  const latestProofByWo = useMemo(() => {
    const map = new Map<string, RepairProof>();
    for (const pr of repairProofs) {
      if (!map.has(pr.wo_id)) map.set(pr.wo_id, pr);
    }
    return map;
  }, [repairProofs]);

  const stats = useMemo(() => {
    let lit = 0;
    let repair = 0;
    let reopened = 0;
    let jeReview = 0;
    let confirmPending = 0;
    let conditionalHold = 0;
    let holdInr = 0;

    for (const pole of wardPoles) {
      const wo = openOrderByPole.get(pole.pole_id);
      const cls = classifyPole(pole, wo);
      if (cls === 'lit') lit++;
      else if (cls === 'repair') repair++;
      else reopened++;

      if (wo?.status === 'JE_REVIEW_QUEUE' || wo?.status === 'AI_AUDIT_PENDING') jeReview++;
      if (wo?.status === 'PENDING_CITIZEN_CONFIRM') confirmPending++;
      if (wo?.status === 'CONDITIONAL_ESCROW_BATCH') {
        conditionalHold++;
        holdInr += wo.payout_inr;
      }
    }
    const closedHold = workOrders.filter((w) => w.status === 'CLOSED_VERIFIED').length;
    const closedHoldInr = workOrders
      .filter((w) => w.status === 'CLOSED_VERIFIED')
      .reduce((s, w) => s + w.payout_inr, 0);

    return {
      total: wardPoles.length,
      lit,
      repair,
      reopened,
      jeReview,
      confirmPending,
      holdCount: conditionalHold + closedHold,
      holdInr: holdInr + closedHoldInr,
    };
  }, [wardPoles, openOrderByPole, workOrders]);

  const filteredPoles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return wardPoles.filter((pole) => {
      const wo = openOrderByPole.get(pole.pole_id);
      const cls = classifyPole(pole, wo);

      if (kpiMode === 'k1' && cls !== 'lit') return false;
      if (kpiMode === 'k2' && wo?.status !== 'JE_REVIEW_QUEUE' && wo?.status !== 'AI_AUDIT_PENDING') {
        return false;
      }
      if (kpiMode === 'k3' && wo?.status !== 'PENDING_CITIZEN_CONFIRM') return false;
      if (
        kpiMode === 'k4' &&
        wo?.status !== 'CONDITIONAL_ESCROW_BATCH' &&
        latestOrderByPole.get(pole.pole_id)?.status !== 'CLOSED_VERIFIED'
      ) {
        return false;
      }

      if (!kpiMode && statusFilter !== 'all' && cls !== statusFilter) return false;

      if (q) {
        const rec = latestReceiptByPole.get(pole.pole_id);
        const hay = `${pole.pole_id} ${pole.stencil_code} ${pole.ward_name} ${pole.landmark_names.join(
          ' '
        )} ${rec?.receipt_token || ''} ${wo?.wo_id || ''}`.toLowerCase();
        return q.split(/\s+/).every((part) => hay.includes(part));
      }
      return true;
    });
  }, [
    wardPoles,
    openOrderByPole,
    latestOrderByPole,
    latestReceiptByPole,
    kpiMode,
    statusFilter,
    searchQuery,
  ]);

  const inspectedPole =
    wardPoles.find((p) => p.pole_id === selectedPoleId) ?? filteredPoles[0] ?? wardPoles[0] ?? null;
  const inspectedWo = inspectedPole
    ? openOrderByPole.get(inspectedPole.pole_id) ?? latestOrderByPole.get(inspectedPole.pole_id)
    : undefined;
  const inspectedProof = inspectedWo ? latestProofByWo.get(inspectedWo.wo_id) : undefined;
  const inspectedReceipt = inspectedPole ? latestReceiptByPole.get(inspectedPole.pole_id) : undefined;
  const inspectedCls = inspectedPole ? classifyPole(inspectedPole, inspectedWo) : 'lit';

  const kpiCards: Array<{
    id: Exclude<KpiMode, null>;
    label: string;
    value: number;
    small?: string;
    sub: string;
    tone: 'ok' | 'warn';
    hist: number[];
  }> = [
    {
      id: 'k1',
      label: tr(lang, 'kpiLit'),
      value: stats.lit,
      small: `/ ${stats.total}`,
      sub: `${stats.total ? Math.round((stats.lit / stats.total) * 100) : 0}% operational`,
      tone: 'ok',
      hist: [Math.max(1, stats.lit - 2), Math.max(1, stats.lit - 1), stats.lit],
    },
    {
      id: 'k2',
      label: tr(lang, 'kpiReview'),
      value: stats.jeReview,
      sub: '0.60–0.80 routed to Junior Engineer',
      tone: 'warn',
      hist: [1, Math.max(0, stats.jeReview + 1), stats.jeReview],
    },
    {
      id: 'k3',
      label: tr(lang, 'kpiConfirm'),
      value: stats.confirmPending,
      sub: '7-day verification window',
      tone: 'warn',
      hist: [2, Math.max(0, stats.confirmPending + 1), stats.confirmPending],
    },
    {
      id: 'k4',
      label: tr(lang, 'kpiHold'),
      value: stats.holdCount,
      sub: `₹${stats.holdInr.toLocaleString('en-IN')} escrow locked`,
      tone: 'ok',
      hist: [0, Math.max(0, stats.holdCount), stats.holdCount],
    },
  ];

  const proofBreakdown = inspectedProof?.ai_breakdown;
  const aiScore = inspectedProof?.ai_score ?? (inspectedCls === 'lit' ? 0.92 : 0);

  return (
    <section id="dashboard" className="py-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{tr(lang, 'dashEyebrow')}</p>
          <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
            {tr(lang, 'dashTitle')}
          </h2>
          <p className="mt-1.5 text-sm text-ink-soft">{tr(lang, 'dashNote')}</p>
        </div>

        <div className="min-w-[260px]">
          <label className="rr-label" htmlFor="dash-ward-select">
            {tr(lang, 'wardLabel')}
          </label>
          <select
            id="dash-ward-select"
            value={wardFilter}
            onChange={(e) => {
              onWardFilterChange(e.target.value);
              setKpiMode(null);
            }}
            className="rr-select"
          >
            <option value="ALL">{tr(lang, 'allWards')}</option>
            {wards.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4 Interactive KPI Cards with Sparklines */}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Key figures">
        {kpiCards.map((card) => (
          <button
            key={card.id}
            type="button"
            aria-pressed={kpiMode === card.id}
            onClick={() => setKpiMode((prev) => (prev === card.id ? null : card.id))}
            className={`glass kpi-card ${card.tone === 'ok' ? 'k-ok' : 'k-warn'}`}
          >
            <span className="k-l">{card.label}</span>
            <span className="k-v">
              <span>{card.value}</span>
              {card.small && <small>{card.small}</small>}
            </span>
            <span className="k-s">{card.sub}</span>
            <MiniSpark values={card.hist} tone={card.tone} />
          </button>
        ))}
      </div>

      {/* Main Grid: Explorer Table + Sticky Pole Inspector */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        <div className="glass p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-extrabold">{tr(lang, 'explorerTitle')}</h3>
            {kpiMode && (
              <button
                type="button"
                onClick={() => setKpiMode(null)}
                className="rr-chip rr-chip-pending"
              >
                Clear KPI filter ×
              </button>
            )}
          </div>

          <div className="mb-3 space-y-3">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setLimit(10);
              }}
              placeholder={tr(lang, 'searchPh')}
              aria-label={tr(lang, 'searchPh')}
              className="rr-input"
            />

            <div className="flex flex-wrap gap-2" role="group" aria-label="Status filters">
              {(
                [
                  ['all', tr(lang, 'filterAll'), stats.total],
                  ['lit', tr(lang, 'filterLit'), stats.lit],
                  ['repair', tr(lang, 'filterRepair'), stats.repair],
                  ['reopened', tr(lang, 'filterReopened'), stats.reopened],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={!kpiMode && statusFilter === key}
                  onClick={() => {
                    setStatusFilter(key);
                    setKpiMode(null);
                  }}
                  className={`min-h-[40px] rounded-full border px-3.5 text-xs font-bold transition ${
                    !kpiMode && statusFilter === key
                      ? 'border-lamp-400 bg-lamp-400 text-[#1A1204]'
                      : 'border-rule bg-transparent text-ink hover:border-lamp-400'
                  }`}
                >
                  {label}{' '}
                  <span className="ml-1 font-mono opacity-75">{count}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="rr-scroll overflow-x-auto rounded-2xl border border-rule">
            <table className="rr-table min-w-[600px]">
              <thead>
                <tr>
                  <th>{tr(lang, 'thPole')}</th>
                  <th>{tr(lang, 'thStatus')}</th>
                  <th>{tr(lang, 'thStage')}</th>
                  <th>{tr(lang, 'thReceipt')}</th>
                  <th>{tr(lang, 'thUpdated')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredPoles.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-sm text-ink-soft">
                      No poles match your current filter.
                    </td>
                  </tr>
                ) : (
                  filteredPoles.slice(0, limit).map((pole) => {
                    const wo = openOrderByPole.get(pole.pole_id) ?? latestOrderByPole.get(pole.pole_id);
                    const rec = latestReceiptByPole.get(pole.pole_id);
                    const cls = classifyPole(pole, openOrderByPole.get(pole.pole_id));
                    const isSel = inspectedPole?.pole_id === pole.pole_id;
                    return (
                      <tr
                        key={pole.pole_id}
                        onClick={() => onSelectPole(pole)}
                        className={`cursor-pointer ${isSel ? 'bg-lamp-50' : ''}`}
                      >
                        <td>
                          <div className="font-bold">
                            {pole.stencil_code} · {pole.landmark_names[0] || pole.ward_name}
                          </div>
                          <div className="font-mono text-[11.5px] text-ink-soft">{pole.pole_id}</div>
                        </td>
                        <td>
                          <span
                            className={`st ${
                              cls === 'lit' ? 'st-lit' : cls === 'repair' ? 'st-repair' : 'st-reopened'
                            }`}
                          >
                            {cls === 'lit' ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : cls === 'repair' ? (
                              <Clock className="h-3.5 w-3.5" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            )}
                            {cls === 'lit' ? 'Lit' : cls === 'repair' ? 'In repair' : 'Alert / Hold'}
                          </span>
                        </td>
                        <td className="font-mono text-xs">{wo ? wo.status : 'OPERATIONAL'}</td>
                        <td className="font-mono text-xs">
                          {rec ? rec.receipt_token : '—'}
                        </td>
                        <td className="text-xs text-ink-soft">
                          {wo ? new Date(wo.updated_at).toLocaleTimeString() : 'Live'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-ink-soft">
            <span>
              Showing {Math.min(limit, filteredPoles.length)} of {filteredPoles.length} poles
            </span>
            {filteredPoles.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((prev) => prev + 10)}
                className="rr-btn rr-btn-sm"
              >
                Show more
              </button>
            )}
          </div>
        </div>

        {/* Sticky Pole Inspector + Live Activity */}
        <aside className="space-y-5 lg:sticky lg:top-24 lg:col-span-5">
          {inspectedPole && (
            <div className="glass space-y-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="rr-label">{tr(lang, 'inspTitle')}</p>
                  <h3 className="text-lg font-extrabold">
                    {inspectedPole.stencil_code} — {inspectedPole.landmark_names[0] || inspectedPole.ward_name}
                  </h3>
                  <p className="font-mono text-xs text-ink-soft">
                    {inspectedPole.pole_id} · {inspectedPole.contract_mode}
                  </p>
                </div>
                <span
                  className={`st ${
                    inspectedCls === 'lit'
                      ? 'st-lit'
                      : inspectedCls === 'repair'
                      ? 'st-repair'
                      : 'st-reopened'
                  }`}
                >
                  {inspectedCls === 'lit' ? 'Lit' : inspectedCls === 'repair' ? 'In repair' : 'Reopened'}
                </span>
              </div>

              {/* Real Face-Blurred Proof Image OR Waiting Viewfinder */}
              <div>
                <div className="relative aspect-[16/10] overflow-hidden rounded-2xl border border-rule bg-[#060B09]">
                  {inspectedProof?.image_url ? (
                    <img
                      src={inspectedProof.image_url}
                      alt={`Repair proof for ${inspectedPole.pole_id}`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[#A9B9A5]">
                      <span className="font-mono text-[#F4A93E]">{inspectedPole.stencil_code}</span>
                      <span>
                        {inspectedCls === 'lit'
                          ? 'Pole operational — no open repair proof needed.'
                          : 'Awaiting contractor live night photo proof.'}
                      </span>
                    </div>
                  )}
                </div>
                <p className="mt-1.5 font-mono text-[11.5px] text-ink-soft">
                  {inspectedPole.lat.toFixed(4)}°N {inspectedPole.lon.toFixed(4)}°E ·{' '}
                  {inspectedProof
                    ? `${inspectedProof.ai_provider} (${inspectedProof.faces_blurred_count} faces blurred)`
                    : 'GIS Pole Coordinates'}
                </p>
              </div>

              {/* AI Checks & Confidence Meter */}
              <div className="space-y-2.5">
                <p className="rr-label">Verification checks</p>
                <ul className="space-y-2 text-sm">
                  <li className="flex items-center gap-2.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-moss-50 text-xs text-moss-700">
                      ✓
                    </span>
                    <span>
                      {proofBreakdown
                        ? proofBreakdown.light_is_on
                          ? 'Luminaire bloom verified'
                          : 'Luminaire off / failed check'
                        : 'Live GPS + Feeder mapped'}
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-moss-50 text-xs text-moss-700">
                      ✓
                    </span>
                    <span>
                      {proofBreakdown
                        ? `GPS offset ${Math.round(proofBreakdown.gps_distance_m)} m · pHash checked`
                        : 'DPDP privacy lock enabled'}
                    </span>
                  </li>
                </ul>

                <div>
                  <div className="flex justify-between font-mono text-xs text-ink-soft">
                    <span>AI Confidence</span>
                    <span>{aiScore.toFixed(2)}</span>
                  </div>
                  <div className="meter-band" aria-hidden="true">
                    <span className="band" />
                    <span
                      className="mk"
                      style={{ left: `calc(${Math.min(100, Math.max(0, aiScore * 100)).toFixed(1)}% - 2px)` }}
                    />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-ink-soft">
                    <span>0</span>
                    <span>0.60–0.80 JE review</span>
                    <span>1.0</span>
                  </div>
                </div>
              </div>

              {/* 5-step Lifecycle Timeline */}
              <ol className="rr-steps">
                {[
                  { label: 'Citizen complaint logged', done: Boolean(inspectedReceipt || inspectedWo) },
                  { label: 'Contractor assigned', done: Boolean(inspectedWo) },
                  {
                    label: 'Live camera photo + face blur',
                    done: Boolean(inspectedProof),
                    now: Boolean(inspectedWo && !inspectedProof),
                  },
                  {
                    label: 'Gemini AI + dHash audit',
                    done: Boolean(inspectedProof && inspectedProof.routing_decision !== 'JE_REVIEW'),
                    now: inspectedWo?.status === 'JE_REVIEW_QUEUE',
                    bad: inspectedWo?.status === 'FRAUD_HOLD',
                  },
                  {
                    label: 'Citizen confirmation -> Payout',
                    done:
                      inspectedWo?.status === 'CLOSED_VERIFIED' ||
                      inspectedWo?.status === 'PAYOUT_ELIGIBLE',
                    now: inspectedWo?.status === 'PENDING_CITIZEN_CONFIRM',
                    bad: inspectedWo?.status === 'REOPENED_ESCALATED',
                  },
                ].map((step, idx) => (
                  <li
                    key={step.label}
                    className={
                      step.bad ? 'bad' : step.done ? 'done' : step.now ? 'now' : ''
                    }
                  >
                    <span className="dot">
                      {step.bad ? '!' : step.done ? '✓' : idx + 1}
                    </span>
                    <span>{step.label}</span>
                  </li>
                ))}
              </ol>

              {inspectedReceipt && (
                <div className="flex items-center justify-between gap-3 border-t border-rule pt-3">
                  <div>
                    <p className="rr-label mb-0.5">Latest receipt</p>
                    <p className="rr-id font-bold">{inspectedReceipt.receipt_token}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenReceipt(inspectedReceipt.receipt_token)}
                    className="rr-btn rr-btn-sm"
                  >
                    Open receipt
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Live Activity Feed */}
          <div className="glass p-5">
            <h3 className="mb-3 text-base font-extrabold">Live activity</h3>
            {auditEvents.length === 0 ? (
              <p className="text-xs text-ink-soft">No live events recorded yet.</p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {auditEvents.slice(0, 6).map((ev) => (
                  <li
                    key={ev.event_id}
                    className="flex items-start justify-between gap-2.5 border-b border-rule pb-2.5 last:border-0 last:pb-0"
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-lamp-400" />
                      <span>{ev.summary}</span>
                    </div>
                    <time className="whitespace-nowrap font-mono text-[11px] text-ink-soft">
                      {new Date(ev.created_at).toLocaleTimeString()}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
