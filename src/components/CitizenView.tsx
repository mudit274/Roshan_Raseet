import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditEvent,
  CitizenReceipt,
  Pole,
  RepairProof,
  SMSLog,
  WorkOrder,
} from '../../shared/types';
import { api } from '../lib/api';
import { blobToVoicePayload } from '../lib/audioWav';
import { supabase, type RealtimeChangeNotice } from '../lib/supabaseClient';
import { tr, type UiLang } from '../lib/i18n';
import { WardMap } from './WardMap';
import { WardMap3D } from './WardMap3D';
import { PhoneSimulator } from './PhoneSimulator';
import { LiveDashboardSection } from './LiveDashboardSection';
import { ReceiptQrSvg } from './ReceiptQrSvg';

interface CitizenViewProps {
  realtimeNotice: RealtimeChangeNotice | null;
  textbeeLive?: boolean;
  lang: UiLang;
  dark: boolean;
  externalSelectedPole?: Pole | null;
  onOpenTrack: (token?: string) => void;
  onPublicDataSync?: (data: {
    poles: Pole[];
    workOrders: WorkOrder[];
    recentReceipts: CitizenReceipt[];
  }) => void;
}

const REQUIRE_OTP = import.meta.env.VITE_REQUIRE_CITIZEN_OTP === 'true';

export function CitizenView({
  realtimeNotice,
  textbeeLive = false,
  lang,
  dark,
  externalSelectedPole,
  onOpenTrack,
  onPublicDataSync,
}: CitizenViewProps) {
  const [phoneInput, setPhoneInput] = useState('9876543210');
  const [otpInput, setOtpInput] = useState('');
  const [activePhone, setActivePhone] = useState<string | null>(null);
  const [phoneMasked, setPhoneMasked] = useState<string>('');
  const [receipts, setReceipts] = useState<CitizenReceipt[]>([]);

  const [poles, setPoles] = useState<Pole[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [smsLogs, setSmsLogs] = useState<SMSLog[]>([]);
  const [recentReceipts, setRecentReceipts] = useState<CitizenReceipt[]>([]);
  const [repairProofs, setRepairProofs] = useState<RepairProof[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const [wardFilter, setWardFilter] = useState<string>('ALL');
  const [mapMode, setMapMode] = useState<'3D' | 'GIS'>('3D');
  const [showGroups, setShowGroups] = useState(true);
  const [showActivity, setShowActivity] = useState(true);

  const [channelTab, setChannelTab] = useState<'WEB' | 'SMS' | 'IVR' | 'DESK'>('WEB');
  const [language, setLanguage] = useState('hi');
  const [channel, setChannel] = useState<CitizenReceipt['channel']>('APP');
  const [complaintText, setComplaintText] = useState(
    'Sharma store ke paas streetlight band hai'
  );
  const [translatedPreview, setTranslatedPreview] = useState<string>('');
  const [nlpProviderPreview, setNlpProviderPreview] =
    useState<CitizenReceipt['nlp_provider']>('local_gazetteer');
  const [selectedPole, setSelectedPole] = useState<Pole | null>(null);

  const [deskName, setDeskName] = useState('');
  const [deskPoleId, setDeskPoleId] = useState('');

  const [ivrStep, setIvrStep] = useState<0 | 1 | 2>(0);
  const [ivrLog, setIvrLog] = useState<Array<{ from: 'sys' | 'usr'; text: string }>>([
    {
      from: 'sys',
      text: 'Welcome to Roshni Raseed Toll-Free IVR. Press 1 for Hindi, 2 for English, or 3 for Telugu.',
    },
  ]);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [stampedTokens, setStampedTokens] = useState<Record<string, boolean>>({});

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPublicMapAndSms = useCallback(
    async (masked?: string) => {
      try {
        const res = await api.publicFeed(masked);
        setPoles(res.poles);
        setWorkOrders(res.workOrders);
        setSmsLogs(res.smsLogs);
        if (res.recentReceipts) setRecentReceipts(res.recentReceipts);
        if (res.repairProofs) setRepairProofs(res.repairProofs);
        if (res.auditEvents) setAuditEvents(res.auditEvents);
        onPublicDataSync?.({
          poles: res.poles,
          workOrders: res.workOrders,
          recentReceipts: res.recentReceipts ?? [],
        });
      } catch {
        if (!supabase) return;
        const [
          { data: polesData },
          { data: woData },
          { data: smsData },
          { data: recData },
          { data: prData },
          { data: evData },
        ] = await Promise.all([
          supabase.from('poles').select('*').order('pole_id'),
          supabase.from('work_orders').select('*').order('updated_at', { ascending: false }),
          masked
            ? supabase
                .from('sms_logs')
                .select('*')
                .eq('phone_masked', masked)
                .order('created_at', { ascending: true })
            : supabase
                .from('sms_logs')
                .select('*')
                .order('created_at', { ascending: true })
                .limit(15),
          supabase
            .from('citizen_receipts')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(30),
          supabase
            .from('repair_proofs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(24),
          supabase
            .from('audit_events')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(12),
        ]);
        const nextPoles = (polesData ?? []) as Pole[];
        const nextWos = (woData ?? []) as WorkOrder[];
        const nextRecs = (recData ?? []) as CitizenReceipt[];
        if (polesData) setPoles(nextPoles);
        if (woData) setWorkOrders(nextWos);
        if (smsData) setSmsLogs(smsData as SMSLog[]);
        if (recData) setRecentReceipts(nextRecs);
        if (prData) setRepairProofs(prData as RepairProof[]);
        if (evData) setAuditEvents(evData as AuditEvent[]);
        onPublicDataSync?.({
          poles: nextPoles,
          workOrders: nextWos,
          recentReceipts: nextRecs,
        });
      }
    },
    [onPublicDataSync]
  );

  const refreshCitizenReceipts = useCallback(
    async (phoneToFetch: string) => {
      try {
        const res = await api.citizenSession(phoneToFetch, otpInput || '1234');
        setActivePhone(res.phoneE164);
        setPhoneMasked(res.phoneMasked);
        setReceipts(res.receipts);
        await loadPublicMapAndSms(res.phoneMasked);
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to load citizen session',
        });
      }
    },
    [loadPublicMapAndSms, otpInput]
  );

  useEffect(() => {
    if (externalSelectedPole) {
      setSelectedPole(externalSelectedPole);
      setWardFilter(externalSelectedPole.ward_id);
    }
  }, [externalSelectedPole]);

  useEffect(() => {
    void loadPublicMapAndSms(phoneMasked || undefined);
  }, [loadPublicMapAndSms, phoneMasked]);

  useEffect(() => {
    if (!realtimeNotice) return;
    if (activePhone) {
      void refreshCitizenReceipts(activePhone);
    } else {
      void loadPublicMapAndSms();
    }
  }, [realtimeNotice, activePhone, refreshCitizenReceipts, loadPublicMapAndSms]);

  const wardPoles = useMemo(
    () => (wardFilter === 'ALL' ? poles : poles.filter((p) => p.ward_id === wardFilter)),
    [poles, wardFilter]
  );

  const openOrderPoleIds = useMemo(() => {
    return new Set(
      workOrders
        .filter((w) => w.status !== 'CLOSED_VERIFIED' && w.status !== 'PAYOUT_ELIGIBLE')
        .map((w) => w.pole_id)
    );
  }, [workOrders]);

  const litCount = useMemo(
    () => wardPoles.filter((p) => !openOrderPoleIds.has(p.pole_id) && p.status === 'LIT').length,
    [wardPoles, openOrderPoleIds]
  );

  async function handleStartVoice() {
    setFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setFeedback({ type: 'err', text: 'Microphone recording API unavailable in this browser.' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        if (voiceTimerRef.current) {
          clearTimeout(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 400) {
          setFeedback({
            type: 'err',
            text: 'Recording too short — click Speak, talk for 2–5 seconds, then click Stop.',
          });
          return;
        }
        setTranscribing(true);
        setFeedback({ type: 'ok', text: 'Transcribing your voice complaint...' });
        try {
          const { audioBase64, audioMimeType } = await blobToVoicePayload(blob);
          const res = await api.bhashiniVoice(audioBase64, language, audioMimeType);
          setComplaintText(res.nativeTranscript || res.englishTranslation);
          setTranslatedPreview(res.englishTranslation);
          setNlpProviderPreview(res.provider);
          setFeedback({
            type: 'ok',
            text: `Transcribed (${res.provider}, ${language} -> en): "${res.englishTranslation}"`,
          });
        } catch (err) {
          setFeedback({
            type: 'err',
            text:
              err instanceof Error
                ? `${err.message} (You can still type in Hindi/Hinglish/English below.)`
                : 'Voice processing failed',
          });
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setFeedback({
        type: 'ok',
        text: 'Listening... speak your landmark now, then click Stop (auto-stops at 15s).',
      });
      voiceTimerRef.current = setTimeout(() => {
        if (mediaRecorderRef.current?.state === 'recording') {
          mediaRecorderRef.current.stop();
          setRecording(false);
        }
      }, 15000);
    } catch {
      setFeedback({ type: 'err', text: 'Microphone permission denied in browser.' });
    }
  }

  function handleStopVoice() {
    if (voiceTimerRef.current) {
      clearTimeout(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  }

  async function submitRealComplaint(params: {
    text: string;
    chan: CitizenReceipt['channel'];
    poleOverride?: Pole | null;
  }) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const targetPhone = phoneInput.trim();
      const targetPole = params.poleOverride ?? selectedPole;
      const res = await api.submitComplaint({
        phone: targetPhone,
        complaintText: params.text,
        translatedText: translatedPreview || undefined,
        nlpProvider: translatedPreview ? nlpProviderPreview : undefined,
        language,
        channel: params.chan,
        wardId: targetPole?.ward_id || (wardFilter !== 'ALL' ? wardFilter : 'PAT-W12'),
        lat: targetPole?.lat,
        lon: targetPole?.lon,
        poleIdOverride: targetPole?.pole_id,
      });

      setTranslatedPreview('');
      const smsNote =
        res.sms.provider === 'TEXTBEE'
          ? 'Real SMS dispatched to your phone via TextBee.'
          : res.sms.detail
          ? `SMS fell back to simulator (${res.sms.deliveryStatus}: ${res.sms.detail}).`
          : `SMS logged (${res.sms.provider}).`;
      setFeedback({
        type: 'ok',
        text: `Receipt ${res.receipt.receipt_token} issued for ${res.pole.pole_id}. ${
          res.clusteredIntoExistingWo
            ? `Grouped into open WorkOrder ${res.workOrder.wo_id} within 15 m, while keeping your own confirmation receipt.`
            : `Assigned WorkOrder ${res.workOrder.wo_id}.`
        } ${smsNote}`,
      });
      await refreshCitizenReceipts(targetPhone);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Submission failed',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitComplaint(e: React.FormEvent) {
    e.preventDefault();
    await submitRealComplaint({ text: complaintText, chan: channel });
  }

  async function handleDeskSubmit(e: React.FormEvent) {
    e.preventDefault();
    const pole = poles.find((p) => p.pole_id === (deskPoleId || poles[0]?.pole_id)) ?? null;
    if (!pole) return;
    const note = deskName.trim()
      ? `Ward Desk (${deskName.trim()}): Streetlight dark near ${pole.landmark_names[0] || pole.ward_name} (${pole.stencil_code})`
      : `Ward Desk: Streetlight dark near ${pole.landmark_names[0] || pole.ward_name} (${pole.stencil_code})`;
    await submitRealComplaint({ text: note, chan: 'WARD_DESK', poleOverride: pole });
  }

  async function handleIvrPress(key: string) {
    setIvrLog((prev) => [...prev, { from: 'usr', text: `Pressed ${key}` }]);
    if (ivrStep === 0) {
      if (!['1', '2', '3'].includes(key)) {
        setIvrLog((prev) => [
          ...prev,
          { from: 'sys', text: 'Invalid choice. Press 1 (Hindi), 2 (English), or 3 (Telugu).' },
        ]);
        return;
      }
      setLanguage(key === '2' ? 'en' : key === '3' ? 'te' : 'hi');
      setIvrStep(1);
      const p0 = poles[0];
      const p1 = poles[1];
      const p2 = poles[2];
      setIvrLog((prev) => [
        ...prev,
        {
          from: 'sys',
          text: `Select pole landmark: Press 1 for ${p0?.landmark_names[0] || 'Sharma Store'}, 2 for ${
            p1?.landmark_names[0] || 'Sai Mandir Gate'
          }, 3 for ${p2?.landmark_names[0] || 'Metro Pillar 42'}.`,
        },
      ]);
      return;
    }

    if (ivrStep === 1) {
      const idxMap: Record<string, number> = { '1': 0, '2': 1, '3': 2 };
      if (!(key in idxMap) || !poles[idxMap[key]]) {
        setIvrLog((prev) => [...prev, { from: 'sys', text: 'Press 1, 2, or 3 for the landmark.' }]);
        return;
      }
      const chosen = poles[idxMap[key]];
      setIvrStep(2);
      setIvrLog((prev) => [
        ...prev,
        { from: 'sys', text: `Logging IVR complaint for ${chosen.stencil_code} (${chosen.landmark_names[0]})...` },
      ]);
      await submitRealComplaint({
        text: `IVR Report: Streetlight off near ${chosen.landmark_names[0] || chosen.pole_id}`,
        chan: 'IVR',
        poleOverride: chosen,
      });
    }
  }

  async function handleInlineVerdict(token: string, verdict: 'FIXED' | 'STILL_DARK') {
    if (!activePhone) return;
    setFeedback(null);
    try {
      await api.citizenConfirm({
        receiptToken: token,
        phone: activePhone,
        verdict,
        source: 'APP',
      });
      setStampedTokens((prev) => ({ ...prev, [token]: true }));
      setFeedback({
        type: 'ok',
        text:
          verdict === 'FIXED'
            ? `Thank you. Receipt ${token} verified lit; contractor payment releases after 14 days.`
            : `Recorded. ${token} reopened — escalated straight to Junior Engineer and payment stays held.`,
      });
      await refreshCitizenReceipts(activePhone);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed' });
    }
  }

  const displayedReceipts = receipts.length > 0 ? receipts : recentReceipts.slice(0, 1);
  const usingSamplePreview = receipts.length === 0 && recentReceipts.length > 0;

  return (
    <div className="space-y-8">
      {/* SECTION 1 — Hero beside the Live 3D Streetlight Beacon */}
      <section id="hero" className="flex min-h-[min(78vh,660px)] items-center py-6">
        <div className="glass max-w-[590px] space-y-5 p-7 sm:p-9">
          <p className="eyebrow">
            <span className="live-dot" aria-hidden="true" />
            <span>{tr(lang, 'heroEyebrow')}</span>
            <span aria-hidden="true">·</span>
            <span>Ward 12 &amp; Ward 4</span>
          </p>

          <h1 className="font-display text-3xl font-extrabold leading-[1.06] tracking-tight sm:text-5xl">
            {tr(lang, 'heroTitle')}
          </h1>

          <p className="text-base leading-relaxed text-ink-soft sm:text-lg">
            {tr(lang, 'heroLede')}
          </p>

          <div className="flex flex-wrap gap-3 pt-1">
            <a href="#report" className="btn primary lg">
              {tr(lang, 'heroCtaReport')}
            </a>
            <button
              type="button"
              onClick={() => onOpenTrack()}
              className="btn lg"
            >
              {tr(lang, 'heroCtaTrack')}
            </button>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2" role="status">
            <span className="chip">
              <span className="live-dot" aria-hidden="true" />
              <span className="font-bold">{tr(lang, 'liveBadge')}</span>
            </span>
            <span className="chip">
              <span className="font-mono font-bold text-ok-ink">{litCount}</span> / {wardPoles.length} poles lit
            </span>
            <span className="chip">
              <span className="font-mono font-bold">{recentReceipts.length}</span> recent receipts
            </span>
          </div>
        </div>
      </section>

      {/* SECTION 2 — Live City Dashboard (KPI Sparklines + Pole Explorer + Proof Inspector) */}
      <LiveDashboardSection
        lang={lang}
        poles={poles}
        workOrders={workOrders}
        recentReceipts={recentReceipts}
        repairProofs={repairProofs}
        auditEvents={auditEvents}
        selectedPoleId={selectedPole?.pole_id ?? null}
        wardFilter={wardFilter}
        onWardFilterChange={setWardFilter}
        onSelectPole={(p) => setSelectedPole(p)}
        onOpenReceipt={(tok) => onOpenTrack(tok)}
      />

      {/* SECTION 3 — Dual Ward Map (3D Isometric Block <-> Real Leaflet OpenStreetMap GIS) */}
      <section id="ward-map" className="py-4">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">{tr(lang, 'mapEyebrow')}</p>
            <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight">
              {tr(lang, 'mapTitle')}
            </h2>
            <p className="mt-1 text-sm text-ink-soft">{tr(lang, 'mapHint')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="seg" role="group" aria-label="Map view mode">
              <button
                type="button"
                aria-pressed={mapMode === '3D'}
                onClick={() => setMapMode('3D')}
              >
                {tr(lang, 'mapMode3D')}
              </button>
              <button
                type="button"
                aria-pressed={mapMode === 'GIS'}
                onClick={() => setMapMode('GIS')}
              >
                {tr(lang, 'mapModeGIS')}
              </button>
            </div>

            {mapMode === '3D' && (
              <>
                <label className="chip cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showGroups}
                    onChange={(e) => setShowGroups(e.target.checked)}
                    className="h-4 w-4 accent-[#E8962A]"
                  />
                  <span>{tr(lang, 'swGroups')}</span>
                </label>
                <label className="chip cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showActivity}
                    onChange={(e) => setShowActivity(e.target.checked)}
                    className="h-4 w-4 accent-[#E8962A]"
                  />
                  <span>{tr(lang, 'swActivity')}</span>
                </label>
              </>
            )}
          </div>
        </div>

        <div className="glass overflow-hidden p-3">
          {mapMode === '3D' ? (
            <WardMap3D
              poles={wardPoles}
              workOrders={workOrders}
              selectedPoleId={selectedPole?.pole_id}
              onSelectPole={(p) => setSelectedPole(p)}
              showGroups={showGroups}
              showActivity={showActivity}
              dark={dark}
              heightClass="h-[420px]"
            />
          ) : (
            <WardMap
              poles={wardPoles}
              workOrders={workOrders}
              selectedPoleId={selectedPole?.pole_id}
              onSelectPole={(p) => setSelectedPole(p)}
              heightClass="h-[420px]"
            />
          )}

          {selectedPole && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule bg-paper/70 px-4 py-2.5 text-sm">
              <div>
                Selected pin:{' '}
                <span className="rr-id font-bold text-lamp-700">
                  {selectedPole.stencil_code} ({selectedPole.pole_id})
                </span>{' '}
                — {selectedPole.landmark_names[0] || selectedPole.ward_name}
              </div>
              <a href="#report" className="rr-btn rr-btn-sm">
                Report on this pole
              </a>
            </div>
          )}
        </div>
      </section>

      {/* SECTION 4 — Citizen Access, 4 Channels, Live Voice, TextBee SMS & Receipts */}
      <section id="report" className="space-y-6 pt-6">
        <div>
          <p className="eyebrow">{tr(lang, 'citizenEyebrow')}</p>
          <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight">
            {tr(lang, 'citizenTitle')}
          </h2>
          <p className="mt-1 text-sm text-ink-soft">{tr(lang, 'citizenSub')}</p>
        </div>

        {/* Phone Access Bar */}
        <div className="glass p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-[230px]">
                <label className="rr-label" htmlFor="c-phone">
                  {tr(lang, 'phoneTitle')}
                </label>
                <input
                  id="c-phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={20}
                  value={phoneInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setPhoneInput(nextVal);
                    if (activePhone) {
                      const nextTail = nextVal.replace(/\D/g, '').slice(-10);
                      const activeTail = activePhone.replace(/\D/g, '').slice(-10);
                      if (nextTail !== activeTail) {
                        setActivePhone(null);
                        setPhoneMasked('');
                        setReceipts([]);
                      }
                    }
                  }}
                  placeholder="+91 9876543210"
                  className="rr-input font-mono"
                />
              </div>

              {REQUIRE_OTP && (
                <div className="w-[120px]">
                  <label className="rr-label" htmlFor="c-otp">
                    OTP
                  </label>
                  <input
                    id="c-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="1234"
                    className="rr-input font-mono"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => void refreshCitizenReceipts(phoneInput)}
                className="rr-btn rr-btn-ink"
              >
                {tr(lang, 'loadReceipts')}
              </button>

              {phoneMasked && (
                <span className="rr-chip rr-chip-lit mb-1">
                  <span className="rr-dot bg-moss-500" />
                  <span className="font-mono">{phoneMasked}</span> active
                </span>
              )}
            </div>

            <p className="max-w-[34ch] text-[0.8125rem] leading-relaxed text-ink-soft">
              {tr(lang, 'phoneHint')}
            </p>
          </div>
        </div>

        {/* 4-Channel Left Column + Paper Receipts Right Column */}
        <div className="grid items-start gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="rr-tabs" role="tablist" aria-label="Reporting channels">
              {(
                [
                  ['WEB', tr(lang, 'tabWeb')],
                  ['SMS', tr(lang, 'tabSms')],
                  ['IVR', tr(lang, 'tabIvr')],
                  ['DESK', tr(lang, 'tabDesk')],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={channelTab === tabKey}
                  onClick={() => setChannelTab(tabKey)}
                  className="rr-tab"
                >
                  {label}
                </button>
              ))}
            </div>

            {channelTab === 'WEB' && (
              <form onSubmit={handleSubmitComplaint} className="glass">
                <div className="rr-panel-head">
                  <div>
                    <h3 className="rr-h3">Report a dark streetlight</h3>
                    <p className="rr-sub mt-0.5">
                      Speak in Hindi, Hinglish, Telugu, or Marathi — Pole Finder + Gemini match the pole.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={transcribing}
                    onClick={recording ? handleStopVoice : handleStartVoice}
                    className={`rr-btn rr-btn-sm ${recording ? 'rr-btn-danger' : ''}`}
                  >
                    <svg
                      viewBox="0 0 20 20"
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                    >
                      <rect x="7.5" y="2.5" width="5" height="9" rx="2.5" />
                      <path d="M4.5 9a5.5 5.5 0 0 0 11 0M10 14.5V17" />
                    </svg>
                    <span>
                      {transcribing ? 'Transcribing...' : recording ? 'Stop' : 'Speak'}
                    </span>
                    <span className="font-mono text-2xs opacity-70">Bhashini / Gemini</span>
                  </button>
                </div>

                <div className="rr-panel-body space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="rr-label" htmlFor="c-lang">
                        Language
                      </label>
                      <select
                        id="c-lang"
                        value={language}
                        onChange={(e) => setLanguage(e.target.value)}
                        className="rr-select"
                      >
                        <option value="hi">हिन्दी / Hinglish (hi)</option>
                        <option value="en">English (en)</option>
                        <option value="te">తెలుగు (te)</option>
                        <option value="mr">मराठी (mr)</option>
                      </select>
                    </div>
                    <div>
                      <label className="rr-label" htmlFor="c-chan">
                        Channel
                      </label>
                      <select
                        id="c-chan"
                        value={channel}
                        onChange={(e) => setChannel(e.target.value as CitizenReceipt['channel'])}
                        className="rr-select"
                      >
                        <option value="APP">APP</option>
                        <option value="SMS">SMS</option>
                        <option value="IVR">IVR</option>
                        <option value="WARD_DESK">WARD_DESK</option>
                        <option value="TABLET">TABLET</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="rr-label" htmlFor="c-text">
                      What is wrong, and where?
                    </label>
                    <textarea
                      id="c-text"
                      value={complaintText}
                      onChange={(e) => setComplaintText(e.target.value)}
                      placeholder="शर्मा स्टोर के पास वाली बत्ती तीन दिन से बंद है"
                      className="rr-textarea"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {[
                      {
                        label: 'Light out near Sharma Store',
                        val: 'Sharma store ke paas streetlight band hai',
                      },
                      {
                        label: 'Sai Mandir Gate dark',
                        val: 'Sai Mandir Gate near Boring Road dark',
                      },
                      {
                        label: 'Metro Pillar 42 pole off',
                        val: 'Metro Pillar 42 pole off',
                      },
                    ].map((sample) => (
                      <button
                        key={sample.label}
                        type="button"
                        onClick={() => {
                          setComplaintText(sample.val);
                          setSelectedPole(null);
                        }}
                        className="rounded-full border border-dashed border-rule px-3.5 py-2 text-xs font-medium text-ink-soft hover:border-lamp-400"
                      >
                        {sample.label}
                      </button>
                    ))}
                  </div>

                  {selectedPole && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-lamp-400 bg-lamp-50 px-3.5 py-2.5">
                      <span className="text-sm font-medium text-lamp-700">
                        Pin dropped on <span className="rr-id font-bold">{selectedPole.pole_id}</span> —{' '}
                        {selectedPole.landmark_names[0] || selectedPole.ward_name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPole(null)}
                        className="rr-btn rr-btn-ghost rr-btn-sm text-lamp-700"
                      >
                        Clear pin
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn primary lg w-full"
                  >
                    {submitting ? tr(lang, 'submittingComplaint') : tr(lang, 'submitComplaint')}
                  </button>
                </div>
              </form>
            )}

            {channelTab === 'SMS' && (
              <PhoneSimulator
                phone={activePhone || phoneInput}
                receipts={receipts}
                smsLogs={smsLogs}
                textbeeLive={textbeeLive}
                onVerdictSubmitted={() => void refreshCitizenReceipts(activePhone || phoneInput)}
              />
            )}

            {channelTab === 'IVR' && (
              <div className="rr-night p-5">
                <div className="mx-auto max-w-[340px] space-y-4 rounded-[26px] border border-white/15 bg-black/35 p-4">
                  <div className="text-center font-mono text-xs tracking-wider text-[#A9B9A5]">
                    TOLL-FREE IVR · BHASHINI VOICE
                  </div>
                  <div className="rr-scroll max-h-[210px] space-y-2 overflow-y-auto font-mono text-xs leading-relaxed text-[#C9D6C1]">
                    {ivrLog.map((line, i) => (
                      <div key={i} className={line.from === 'usr' ? 'text-[#FFD58A]' : ''}>
                        {line.from === 'usr' ? '› ' : '☎ '}
                        {line.text}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((k) => (
                      <button
                        key={k}
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleIvrPress(k)}
                        className="min-h-[46px] rounded-xl border border-white/20 bg-[#1B2820] font-mono text-base font-bold text-[#EEF3E6] hover:border-lamp-400"
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIvrStep(0);
                      setIvrLog([
                        {
                          from: 'sys',
                          text: 'Welcome to Roshni Raseed Toll-Free IVR. Press 1 for Hindi, 2 for English, or 3 for Telugu.',
                        },
                      ]);
                    }}
                    className="rr-btn rr-btn-sm w-full border-white/15 bg-white/10 text-[#EEF3E6]"
                  >
                    Restart IVR call
                  </button>
                </div>
              </div>
            )}

            {channelTab === 'DESK' && (
              <form onSubmit={handleDeskSubmit} className="glass p-6 space-y-4">
                <h3 className="rr-h3">Ward Officer Desk Tablet</h3>
                <p className="text-sm text-ink-soft">{tr(lang, 'deskNote')}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="rr-label" htmlFor="desk-name">
                      Resident / supervisor note (optional)
                    </label>
                    <input
                      id="desk-name"
                      type="text"
                      value={deskName}
                      onChange={(e) => setDeskName(e.target.value)}
                      placeholder="Ramesh Kumar / Night Beat"
                      className="rr-input"
                    />
                  </div>
                  <div>
                    <label className="rr-label" htmlFor="desk-pole">
                      Nearest Pole Landmark
                    </label>
                    <select
                      id="desk-pole"
                      value={deskPoleId || poles[0]?.pole_id || ''}
                      onChange={(e) => setDeskPoleId(e.target.value)}
                      className="rr-select"
                    >
                      {poles.map((p) => (
                        <option key={p.pole_id} value={p.pole_id}>
                          {p.stencil_code} — {p.landmark_names[0] || p.ward_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button type="submit" disabled={submitting} className="btn primary lg w-full">
                  {submitting ? tr(lang, 'submittingComplaint') : tr(lang, 'deskSubmit')}
                </button>
              </form>
            )}

            {feedback && (
              <div
                className={`rounded-2xl border px-4 py-3 text-sm ${
                  feedback.type === 'ok'
                    ? 'border-moss-500/35 bg-moss-50 text-moss-700'
                    : 'border-clay-500/35 bg-bad-bg text-clay-700'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </div>

          {/* Right Column: Latest / Loaded Paper Light Receipts */}
          <div className="space-y-4 lg:col-span-5">
            <div className="flex items-end justify-between gap-3">
              <p className="eyebrow">
                {usingSamplePreview
                  ? 'Latest Ward Receipt'
                  : `Your Receipts (${receipts.length})`}
              </p>
              <span className="rr-chip rr-chip-neutral">
                <span className="rr-dot bg-moss-500 animate-breathe" />
                Live
              </span>
            </div>

            {displayedReceipts.length === 0 ? (
              <div className="glass p-5 text-sm text-ink-soft">
                Submit a complaint or load your mobile number to view your Light Receipts.
              </div>
            ) : (
              <div className="space-y-5">
                {displayedReceipts.map((rec) => {
                  const wo = workOrders.find((w) => w.wo_id === rec.wo_id);
                  const pole = poles.find((p) => p.pole_id === rec.pole_id);
                  const awaitingConfirm = wo?.status === 'PENDING_CITIZEN_CONFIRM';
                  const isVerified = rec.citizen_verdict === 'FIXED';
                  const isReopened = rec.citizen_verdict === 'STILL_DARK';
                  const animateStamp = stampedTokens[rec.receipt_token];

                  const stampLabel = isVerified
                    ? 'Verified lit'
                    : isReopened
                    ? 'Reopened'
                    : awaitingConfirm
                    ? 'Awaiting you'
                    : 'In progress';

                  const stampStyle = isVerified
                    ? 'border-moss-500 text-moss-700'
                    : isReopened
                    ? 'border-clay-500 text-clay-700'
                    : 'border-lamp-400 text-lamp-700';

                  return (
                    <div
                      key={rec.receipt_token}
                      className={`rr-slip ${animateStamp && isVerified ? 'animate-warm' : ''}`}
                    >
                      <div className="rr-sheet">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-[#8A4F05]">
                              LIGHT RECEIPT{usingSamplePreview ? ' · LATEST' : ''}
                            </p>
                            <p className="rr-serial mt-1.5">{rec.receipt_token}</p>
                            <div className="mt-2">
                              <span
                                className={`rr-stamp ${stampStyle} ${
                                  animateStamp ? 'animate-stamp' : ''
                                }`}
                              >
                                {stampLabel}
                              </span>
                            </div>
                          </div>
                          <ReceiptQrSvg seed={rec.receipt_token.length * 31 + (rec.wo_id?.length ?? 5)} />
                        </div>

                        <dl className="rr-perf mt-3.5 space-y-1.5 pt-3 text-[0.8125rem]">
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Pole</dt>
                            <dd className="rr-id font-semibold">
                              {rec.pole_id} · {pole?.landmark_names[0] || ''}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Channel · Read by</dt>
                            <dd className="rr-id">
                              {rec.channel} · {rec.nlp_provider}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Heard</dt>
                            <dd className="max-w-[62%] text-right">{rec.raw_complaint}</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Work order</dt>
                            <dd className="rr-id">
                              {rec.wo_id} · <span className="font-bold text-[#8A4F05]">{wo?.status ?? 'OPEN'}</span>
                            </dd>
                          </div>
                        </dl>

                        {!usingSamplePreview && awaitingConfirm && (
                          <div className="mt-4">
                            <p className="mb-2 text-[0.8125rem] font-bold">
                              The contractor says it is fixed. Is your light on tonight?
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => void handleInlineVerdict(rec.receipt_token, 'FIXED')}
                                className="btn primary"
                              >
                                <span className="font-mono">1</span> Fixed
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleInlineVerdict(rec.receipt_token, 'STILL_DARK')
                                }
                                className="rr-btn rr-btn-danger"
                              >
                                <span className="font-mono">2</span> Still dark
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="mt-4 flex justify-end">
                          <button
                            type="button"
                            onClick={() => onOpenTrack(rec.receipt_token)}
                            className="rounded-xl bg-[#17221A] px-3.5 py-2 text-xs font-bold text-[#F6F1E1] hover:opacity-90"
                          >
                            Track this receipt
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
