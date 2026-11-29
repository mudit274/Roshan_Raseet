import { useCallback, useEffect, useMemo, useState } from 'react';
import { Menu, Moon, Sun } from 'lucide-react';
import type { AuthSession, CitizenReceipt, Pole, WorkOrder } from '../shared/types';
import { api, type HealthStatus } from './lib/api';
import { tr, type UiLang } from './lib/i18n';
import {
  subscribeRoshniRealtime,
  type RealtimeChangeNotice,
  type RealtimeStatus,
} from './lib/supabaseClient';
import { HeroBeacon3D } from './components/HeroBeacon3D';
import { TrackReceiptDrawer } from './components/TrackReceiptDrawer';
import { CitizenView } from './components/CitizenView';
import { ContractorView } from './components/ContractorView';
import { GovPortalView } from './components/GovPortalView';

export function App() {
  const [activeTab, setActiveTab] = useState<'citizen' | 'contractor' | 'gov'>('citizen');
  const [lang, setLang] = useState<UiLang>('en');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('rr-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
    return 'light';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [session, setSession] = useState<AuthSession | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('CONNECTING');
  const [realtimeDetail, setRealtimeDetail] = useState<string>('');
  const [realtimeNotice, setRealtimeNotice] = useState<RealtimeChangeNotice | null>(null);
  const [dismissedNoticeTs, setDismissedNoticeTs] = useState<number>(0);

  const [trackOpen, setTrackOpen] = useState(false);
  const [trackInitialToken, setTrackInitialToken] = useState('');
  const [jumpToQueuesSignal, setJumpToQueuesSignal] = useState(0);
  const [focusedPole, setFocusedPole] = useState<Pole | null>(null);

  const [publicData, setPublicData] = useState<{
    poles: Pole[];
    workOrders: WorkOrder[];
    recentReceipts: CitizenReceipt[];
  }>({ poles: [], workOrders: [], recentReceipts: [] });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('rr-theme', theme);
    } catch {
      // ignore
    }
  }, [theme, lang]);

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

  const handlePublicSync = useCallback(
    (data: { poles: Pole[]; workOrders: WorkOrder[]; recentReceipts: CitizenReceipt[] }) => {
      setPublicData(data);
    },
    []
  );

  const handleOpenTrack = useCallback((token?: string) => {
    setTrackInitialToken(token || '');
    setTrackOpen(true);
  }, []);

  const latestPrism = useMemo(() => {
    const rec = publicData.recentReceipts[0];
    const pole = rec ? publicData.poles.find((p) => p.pole_id === rec.pole_id) : publicData.poles[0];
    return {
      token: rec?.receipt_token || 'RR-PAT-5E3675',
      poleLabel: pole
        ? `${pole.stencil_code} — ${pole.landmark_names[0] || pole.ward_name}`
        : 'P-14 — Sharma Store Rd',
      verified: rec ? rec.citizen_verdict === 'FIXED' : true,
    };
  }, [publicData]);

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
    <div className="relative min-h-screen">
      {/* Live 3D Ambient Streetlight Beacon & Floating Glass Receipt */}
      <HeroBeacon3D
        dark={theme === 'dark'}
        receiptToken={latestPrism.token}
        poleLabel={latestPrism.poleLabel}
        verified={latestPrism.verified}
      />

      <div className="relative z-10 flex min-h-screen flex-col">
        {/* Sticky Frosted Glass Header */}
        <header className="sticky top-0 z-40 border-b border-rule bg-[var(--nav)] backdrop-blur-md">
          <div className="mx-auto max-w-[1240px] px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
              {/* Brand */}
              <a
                href="#hero"
                onClick={() => setActiveTab('citizen')}
                className="flex min-h-[44px] items-center gap-2.5 font-display text-lg font-extrabold tracking-tight text-ink no-underline"
              >
                <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32">
                  <circle cx="17" cy="12" r="11" fill="#E8962A" opacity=".24" />
                  <path d="M10 8h13l-2.4 5h-8.2z" fill="#E8962A" />
                  <path
                    d="M16.5 13v15M12.5 28h8"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
                <span>
                  Roshni <b className="text-[var(--accent-ink)]">Raseed</b>
                </span>
              </a>

              {/* Quick Section Links */}
              <nav
                className={`${
                  mobileMenuOpen ? 'flex w-full flex-col items-start pb-2 lg:w-auto lg:flex-row' : 'hidden lg:flex'
                } items-center gap-1 text-sm font-medium`}
                aria-label="Primary"
              >
                <a
                  href="#dashboard"
                  onClick={() => {
                    setActiveTab('citizen');
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-ink no-underline hover:bg-[#E8962A]/15"
                >
                  {tr(lang, 'navDash')}
                </a>
                <a
                  href="#ward-map"
                  onClick={() => {
                    setActiveTab('citizen');
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-ink no-underline hover:bg-[#E8962A]/15"
                >
                  {tr(lang, 'navMap')}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleOpenTrack();
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-ink hover:bg-[#E8962A]/15"
                >
                  {tr(lang, 'navTrack')}
                </button>
                <a
                  href="#report"
                  onClick={() => {
                    setActiveTab('citizen');
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-ink no-underline hover:bg-[#E8962A]/15"
                >
                  {tr(lang, 'navReport')}
                </a>
              </nav>

              {/* Right Tools: EN/HI + Dark/Light + Open Engineer Console */}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <div className="seg" role="group" aria-label="Language toggle">
                  <button
                    type="button"
                    aria-pressed={lang === 'en'}
                    onClick={() => setLang('en')}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    aria-pressed={lang === 'hi'}
                    onClick={() => setLang('hi')}
                  >
                    HI
                  </button>
                </div>

                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label="Switch between dark and light mode"
                  title="Toggle theme"
                >
                  {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('gov');
                    setJumpToQueuesSignal((s) => s + 1);
                  }}
                  className="btn primary sm hidden sm:inline-flex"
                >
                  {tr(lang, 'navConsole')}
                </button>

                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((v) => !v)}
                  className="icon-btn lg:hidden"
                  aria-label="Menu"
                  aria-expanded={mobileMenuOpen}
                >
                  <Menu className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Row 2: Role Tabs + Real Integration Status Pills */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-2.5">
              <div className="rr-tabs" role="tablist" aria-label="Role">
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'citizen'}
                  onClick={() => setActiveTab('citizen')}
                >
                  <span>{tr(lang, 'tabCitizen')}</span>
                  <span className="hidden text-xs font-normal opacity-75 sm:inline">
                    {tr(lang, 'tabCitizenSub')}
                  </span>
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'contractor'}
                  onClick={() => setActiveTab('contractor')}
                >
                  {tr(lang, 'tabContractor')}
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  role="tab"
                  aria-selected={activeTab === 'gov'}
                  onClick={() => setActiveTab('gov')}
                >
                  <span>{tr(lang, 'tabGov')}</span>
                  <span className="hidden text-xs font-normal opacity-75 sm:inline">
                    {tr(lang, 'tabGovSub')}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" aria-label="Service status">
                <span className={`rr-chip ${dbChipClass}`} title={realtimeDetail || 'Live DB'}>
                  <span className={`rr-dot ${dbDotClass}`} />
                  <span className="font-mono">
                    DB {realtimeStatus === 'POLLING' ? 'SYNC' : realtimeStatus}
                  </span>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.gemini ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  Gemini <b>{health?.integrations.gemini ? 'Live' : 'Fallback'}</b>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.bhashini ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  Bhashini <b>{health?.integrations.bhashini ? 'Live' : 'Fallback'}</b>
                </span>
                <span className="rr-chip rr-chip-neutral">
                  <span
                    className={`rr-dot ${
                      health?.integrations.textbee ? 'bg-moss-500' : 'bg-lamp-400'
                    }`}
                  />
                  SMS <b>{health?.integrations.textbee ? 'TextBee' : 'Sim'}</b>
                </span>
              </div>
            </div>
          </div>
        </header>

        {/* Realtime DB Notice Banner */}
        {showNotice && realtimeNotice && (
          <div className="border-b border-lamp-400/25 bg-lamp-50">
            <div className="mx-auto flex max-w-[1240px] items-center gap-3 px-5 py-2">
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

        <main id="main" className="mx-auto w-full max-w-[1240px] flex-1 px-5 py-6">
          {activeTab === 'citizen' && (
            <CitizenView
              realtimeNotice={realtimeNotice}
              textbeeLive={Boolean(health?.integrations.textbee)}
              lang={lang}
              dark={theme === 'dark'}
              externalSelectedPole={focusedPole}
              onOpenTrack={handleOpenTrack}
              onPublicDataSync={handlePublicSync}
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
              preferQueues={jumpToQueuesSignal}
            />
          )}
        </main>

        <footer className="border-t border-rule bg-[var(--nav)] backdrop-blur-md">
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-start justify-between gap-6 px-5 py-8 text-sm text-ink-soft">
            <div>
              <strong className="font-display text-ink">Roshni Raseed</strong>
              <p className="mt-1">{tr(lang, 'footerTag')}</p>
            </div>
            <div>
              <strong className="font-display text-ink">Multi-channel verification</strong>
              <p className="mt-1">Web · Speech · 2-Way SMS (TextBee) · Toll-Free IVR · Ward Desk</p>
            </div>
            <div>
              <strong className="font-display text-ink">{tr(lang, 'footerBuilt')}</strong>
              <p className="mt-1">{tr(lang, 'footerLang')}</p>
            </div>
          </div>
        </footer>
      </div>

      <TrackReceiptDrawer
        open={trackOpen}
        initialToken={trackInitialToken}
        poles={publicData.poles}
        workOrders={publicData.workOrders}
        recentReceipts={publicData.recentReceipts}
        lang={lang}
        onClose={() => setTrackOpen(false)}
        onSelectPoleInDashboard={(pole) => {
          setFocusedPole(pole);
          setActiveTab('citizen');
          setTimeout(() => {
            document.getElementById('dashboard')?.scrollIntoView({ behavior: 'smooth' });
          }, 60);
        }}
      />
    </div>
  );
}

export default App;
