import { useEffect, useState } from 'react';
import type { AuthSession } from '../shared/types';
import { api, type HealthStatus } from './lib/api';
import {
  subscribeRoshniRealtime,
  type RealtimeChangeNotice,
  type RealtimeStatus,
} from './lib/supabaseClient';
import { CitizenView } from './components/CitizenView';
import { ContractorView } from './components/ContractorView';
import { GovPortalView } from './components/GovPortalView';

export function App() {
  const [activeTab, setActiveTab] = useState<'citizen' | 'contractor' | 'gov'>('citizen');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('CONNECTING');
  const [realtimeDetail, setRealtimeDetail] = useState<string>('');
  const [realtimeNotice, setRealtimeNotice] = useState<RealtimeChangeNotice | null>(null);
  const [dismissedNoticeTs, setDismissedNoticeTs] = useState<number>(0);

  useEffect(() => {
    void api.health().then(setHealth).catch(() => setHealth(null));
    void api
      .getSession()
      .then((res) => setSession(res.session))
      .catch(() => setSession(null));

    const unsubscribe = subscribeRoshniRealtime((status, detail) => {
      setRealtimeStatus(status);
      if (detail) setRealtimeDetail(detail);
    }, setRealtimeNotice);
    return unsubscribe;
  }, []);

  const showNotice =
    Boolean(realtimeNotice) &&
    realtimeNotice?.table !== 'poll_sync' &&
    (realtimeNotice?.timestamp ?? 0) > dismissedNoticeTs;

  const dbChipClass =
    realtimeStatus === 'SUBSCRIBED'
      ? 'rr-chip-lit'
      : realtimeStatus === 'POLLING'
      ? 'rr-chip-pending'
      : realtimeStatus === 'ERROR' || realtimeStatus === 'UNCONFIGURED'
      ? 'rr-chip-dark'
      : 'rr-chip-neutral';

  const dbDotClass =
    realtimeStatus === 'SUBSCRIBED'
      ? 'bg-moss-500 animate-breathe'
      : realtimeStatus === 'POLLING'
      ? 'bg-lamp-500 animate-breathe'
      : realtimeStatus === 'ERROR' || realtimeStatus === 'UNCONFIGURED'
      ? 'bg-clay-500'
      : 'bg-ink-faint';

  return (
    <div className="min-h-screen">
      {/* Ambient lightpool + architectural graph-grid canvas */}
      <div className="pointer-events-none fixed inset-0 rr-lightpool" />
      <div className="pointer-events-none fixed inset-0 bg-plan bg-grid opacity-60" />

      <div className="relative flex min-h-screen flex-col">
        {/* Global Header */}
        <header className="border-b border-rule bg-paper/80 backdrop-blur-md">
          <div className="mx-auto max-w-[1180px] px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
              <div className="flex items-start gap-3">
                <svg viewBox="0 0 32 32" className="h-11 w-11 flex-none" aria-hidden="true">
                  <defs>
                    <linearGradient id="rrCone" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#E2BB6D" stopOpacity=".85" />
                      <stop offset="1" stopColor="#E2BB6D" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="M20 10 L27.5 27 L12.5 27 Z" fill="url(#rrCone)" className="animate-cone" />
                  <ellipse cx="20" cy="27" rx="7.5" ry="1.5" fill="#E2BB6D" fillOpacity=".45" />
                  <path
                    d="M11 27.5 V9 q0-3 3-3 h3.5"
                    stroke="#2E3A33"
                    strokeWidth="2.2"
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <rect x="15.6" y="3.6" width="9" height="4" rx="2" fill="#C58B30" />
                  <circle cx="20.1" cy="8.6" r="1.4" fill="#F5E6C6" />
                </svg>
                <div>
                  <h1 className="text-[1.3rem] font-semibold leading-none">
                    Roshni Raseed
                    <span className="ml-2 font-normal text-ink-soft">The Light Receipt</span>
                  </h1>
                  <p className="mt-1.5 text-sm text-ink-soft">
                    No proof, no closure. No closure, no payment.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" aria-label="Service status">
                <span className={`rr-chip ${dbChipClass}`} title={realtimeDetail || 'Live DB'}>
                  <span className={`rr-dot ${dbDotClass}`} />
                  <span className="font-mono">
                    DB {realtimeStatus === 'POLLING' ? 'LIVE SYNC (3s)' : realtimeStatus}
                  </span>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.gemini ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  Gemini{' '}
                  <b className="font-semibold text-ink">
                    {health?.integrations.gemini ? 'Live' : 'Fallback'}
                  </b>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.bhashini ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  Bhashini{' '}
                  <b className="font-semibold text-ink">
                    {health?.integrations.bhashini ? 'Live' : 'Fallback'}
                  </b>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.textbee ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  SMS{' '}
                  <b className="font-semibold text-ink">
                    {health?.integrations.textbee ? 'TextBee' : 'Sim'}
                  </b>
                </span>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="rr-tabs" role="tablist" aria-label="Role">
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'citizen'}
                  onClick={() => setActiveTab('citizen')}
                >
                  <svg
                    viewBox="0 0 20 20"
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <rect x="6" y="2.5" width="8" height="15" rx="2" />
                    <path d="M9 15h2" />
                  </svg>
                  Citizen
                  <span className="font-normal text-ink-faint">phone only</span>
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'contractor'}
                  onClick={() => setActiveTab('contractor')}
                >
                  <svg
                    viewBox="0 0 20 20"
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <path d="M3 16V9l7-5 7 5v7" />
                    <path d="M8 16v-4h4v4" />
                  </svg>
                  Contractor
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'gov'}
                  onClick={() => setActiveTab('gov')}
                >
                  <svg
                    viewBox="0 0 20 20"
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <path d="M3 17h14M4.5 17V8m11 0v9M7.5 17V8m5 0v9M10 2.5 17 7H3z" />
                  </svg>
                  Gov employee
                  <span className="font-normal text-ink-faint">live DB</span>
                </button>
              </div>
              <p className="text-2xs text-ink-faint">Ward 12 · Boring Road, Patna</p>
            </div>
          </div>
        </header>

        {/* Realtime DB Notice Banner */}
        {showNotice && realtimeNotice && (
          <div className="border-b border-lamp-100 bg-lamp-50">
            <div className="mx-auto flex max-w-[1180px] items-center gap-3 px-5 py-2">
              <span className="rr-dot bg-lamp-500 animate-breathe" />
              <p className="min-w-0 flex-1 truncate text-[0.8125rem] text-lamp-700">
                <span className="font-mono font-medium">{realtimeNotice.table}</span> ·{' '}
                <span className="font-mono">{realtimeNotice.eventType}</span>
                {realtimeNotice.recordId ? (
                  <>
                    {' '}
                    · <span className="font-mono">{realtimeNotice.recordId}</span>
                  </>
                ) : null}
                <span className="ml-2 font-mono text-lamp-600">
                  {new Date(realtimeNotice.timestamp).toLocaleTimeString()}
                </span>
              </p>
              <button
                type="button"
                className="rr-btn rr-btn-ghost rr-btn-sm text-lamp-700"
                onClick={() => setDismissedNoticeTs(realtimeNotice.timestamp)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1180px] flex-1 px-5 py-7">
          {activeTab === 'citizen' && (
            <CitizenView
              realtimeNotice={realtimeNotice}
              textbeeLive={Boolean(health?.integrations.textbee)}
            />
          )}
          {activeTab === 'contractor' && (
            <ContractorView
              session={session}
              onSessionChange={setSession}
              realtimeNotice={realtimeNotice}
            />
          )}
          {activeTab === 'gov' && (
            <GovPortalView
              session={session}
              onSessionChange={setSession}
              realtimeNotice={realtimeNotice}
            />
          )}
        </main>

        <footer className="border-t border-rule bg-paper/70">
          <div className="mx-auto flex max-w-[1180px] flex-wrap items-start justify-between gap-6 px-5 py-7 text-[0.8125rem] text-ink-soft">
            <p className="max-w-[46ch] leading-relaxed">
              Roshni Raseed: Multimodal verification &amp; citizen repair receipts. Connected live to
              Supabase PostgreSQL, Gemini Vision &amp; Netlify serverless endpoints.
            </p>
            <p className="leading-relaxed">
              Built for UPYOG · National Urban Digital Mission
              <br />
              Indian-language AI by Bhashini
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default App;
