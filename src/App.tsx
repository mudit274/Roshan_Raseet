import { useEffect, useState } from 'react';
import { Lightbulb, Wifi, WifiOff, Users, Wrench, Building2 } from 'lucide-react';
import type { AuthSession, UserRole } from '../shared/types';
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
  const [activeTab, setActiveTab] = useState<'CITIZEN' | 'CONTRACTOR' | 'GOV'>('CITIZEN');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('CONNECTING');
  const [realtimeDetail, setRealtimeDetail] = useState<string>('');
  const [realtimeNotice, setRealtimeNotice] = useState<RealtimeChangeNotice | null>(null);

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

  const roleSubtitle: Record<UserRole, string> = {
    CITIZEN: 'Phone-only complaint & verification',
    CONTRACTOR: 'Live photo upload & escrow status',
    JE: 'GIS map, AI review & Live DB',
    COMMISSIONER: 'KPI ledger & Live DB',
  };

  return (
    <div className="min-h-screen bg-brand-cream text-slate-900">
      {/* Top Civic Header */}
      <header className="border-b border-stone-300 bg-brand-forest text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-amber text-stone-950">
              <Lightbulb className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight">
                Roshni Raseed <span className="font-normal text-amber-200">· The Light Receipt</span>
              </h1>
              <p className="text-xs text-emerald-100/80">
                No proof, no closure. No closure, no payment.
              </p>
            </div>
          </div>

          {/* Live Status Pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              title={realtimeDetail || 'Supabase Realtime status'}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
                realtimeStatus === 'SUBSCRIBED'
                  ? 'bg-emerald-500/20 text-emerald-100'
                  : realtimeStatus === 'POLLING'
                  ? 'bg-sky-500/25 text-sky-100'
                  : 'bg-amber-500/20 text-amber-100'
              }`}
            >
              {realtimeStatus === 'SUBSCRIBED' || realtimeStatus === 'POLLING' ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              DB Live: {realtimeStatus === 'POLLING' ? 'LIVE SYNC (3s)' : realtimeStatus}
            </span>
            {health && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-stone-100">
                Gemini: {health.integrations.gemini ? 'Live' : 'Fallback'} · Bhashini:{' '}
                {health.integrations.bhashini ? 'Live' : 'Fallback'} · SMS:{' '}
                {health.integrations.textbee ? 'TextBee' : 'Sim'}
              </span>
            )}
          </div>
        </div>

        {/* Role Switcher */}
        <div className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 pb-3">
          {(
            [
              ['CITIZEN', 'Citizen (Phone Only)', Users, roleSubtitle.CITIZEN],
              ['CONTRACTOR', 'Contractor Login', Wrench, roleSubtitle.CONTRACTOR],
              ['GOV', 'Gov Employee & Live DB', Building2, roleSubtitle.JE],
            ] as const
          ).map(([id, title, Icon, sub]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex items-center gap-2 rounded-xl px-4 py-2 text-left text-xs transition ${
                  active
                    ? 'bg-brand-amber font-bold text-stone-950 shadow-sm'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div>
                  <div>{title}</div>
                  <div className={`text-[10px] ${active ? 'text-stone-800' : 'text-emerald-100/75'}`}>
                    {sub}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {realtimeNotice && realtimeNotice.table !== 'poll_sync' && (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            <span>
              Live DB Update: <strong>{realtimeNotice.table}</strong> ({realtimeNotice.eventType})
              {realtimeNotice.recordId ? ` · ${realtimeNotice.recordId}` : ''}
            </span>
            <span className="text-[11px] text-amber-800">
              {new Date(realtimeNotice.timestamp).toLocaleTimeString()}
            </span>
          </div>
        )}

        {activeTab === 'CITIZEN' && <CitizenView realtimeNotice={realtimeNotice} />}
        {activeTab === 'CONTRACTOR' && (
          <ContractorView
            session={session}
            onSessionChange={setSession}
            realtimeNotice={realtimeNotice}
          />
        )}
        {activeTab === 'GOV' && (
          <GovPortalView
            session={session}
            onSessionChange={setSession}
            realtimeNotice={realtimeNotice}
          />
        )}
      </main>
    </div>
  );
}

export default App;
