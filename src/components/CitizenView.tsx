import { useCallback, useEffect, useRef, useState } from 'react';
import type { CitizenReceipt, Pole, SMSLog, WorkOrder } from '../../shared/types';
import { api } from '../lib/api';
import { blobToVoicePayload } from '../lib/audioWav';
import { supabase, type RealtimeChangeNotice } from '../lib/supabaseClient';
import { WardMap } from './WardMap';
import { NightGrid } from './NightGrid';
import { PhoneSimulator } from './PhoneSimulator';

interface CitizenViewProps {
  realtimeNotice: RealtimeChangeNotice | null;
  textbeeLive?: boolean;
}

const REQUIRE_OTP = import.meta.env.VITE_REQUIRE_CITIZEN_OTP === 'true';

export function CitizenView({ realtimeNotice, textbeeLive = false }: CitizenViewProps) {
  const [phoneInput, setPhoneInput] = useState('9876543210');
  const [otpInput, setOtpInput] = useState('');
  const [activePhone, setActivePhone] = useState<string | null>(null);
  const [phoneMasked, setPhoneMasked] = useState<string>('');
  const [receipts, setReceipts] = useState<CitizenReceipt[]>([]);
  const [poles, setPoles] = useState<Pole[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [smsLogs, setSmsLogs] = useState<SMSLog[]>([]);

  const [language, setLanguage] = useState('hi');
  const [channel, setChannel] = useState<CitizenReceipt['channel']>('APP');
  const [complaintText, setComplaintText] = useState(
    'Sharma store ke paas streetlight band hai'
  );
  const [translatedPreview, setTranslatedPreview] = useState<string>('');
  const [nlpProviderPreview, setNlpProviderPreview] =
    useState<CitizenReceipt['nlp_provider']>('local_gazetteer');
  const [selectedPole, setSelectedPole] = useState<Pole | null>(null);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [stampedTokens, setStampedTokens] = useState<Record<string, boolean>>({});

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPublicMapAndSms = useCallback(async (masked?: string) => {
    try {
      const res = await api.publicFeed(masked);
      setPoles(res.poles);
      setWorkOrders(res.workOrders);
      setSmsLogs(res.smsLogs);
    } catch {
      if (!supabase) return;
      const [{ data: polesData }, { data: woData }, { data: smsData }] = await Promise.all([
        supabase.from('poles').select('*').order('pole_id'),
        supabase.from('work_orders').select('*').order('updated_at', { ascending: false }),
        masked
          ? supabase
              .from('sms_logs')
              .select('*')
              .eq('phone_masked', masked)
              .order('created_at', { ascending: true })
          : supabase.from('sms_logs').select('*').order('created_at', { ascending: true }).limit(10),
      ]);
      if (polesData) setPoles(polesData as Pole[]);
      if (woData) setWorkOrders(woData as WorkOrder[]);
      if (smsData) setSmsLogs(smsData as SMSLog[]);
    }
  }, []);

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
      recorder.start();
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

  async function handleSubmitComplaint(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const targetPhone = phoneInput.trim();
      const res = await api.submitComplaint({
        phone: targetPhone,
        complaintText,
        translatedText: translatedPreview || undefined,
        nlpProvider: translatedPreview ? nlpProviderPreview : undefined,
        language,
        channel,
        wardId: selectedPole?.ward_id || 'PAT-W12',
        lat: selectedPole?.lat,
        lon: selectedPole?.lon,
        poleIdOverride: selectedPole?.pole_id,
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

  return (
    <section className="space-y-5">
      {/* Card 1 — Phone-only access */}
      <div className="rr-panel overflow-hidden">
        <div className="flex flex-col gap-4 p-5 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-[200px]">
              <label className="rr-label" htmlFor="c-phone">
                Your mobile number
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
              Load my receipts
            </button>

            {phoneMasked && (
              <span className="rr-chip rr-chip-lit mb-2.5">
                <span className="rr-dot bg-moss-500" />
                <span className="font-mono">{phoneMasked}</span> active
              </span>
            )}
          </div>

          <p className="max-w-[30ch] text-[0.8125rem] leading-relaxed text-ink-soft">
            No password needed. Your number stays hidden from contractors, as required under the
            DPDP Act.
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Column */}
        <div className="space-y-5 lg:col-span-7">
          {/* Card 2 — Report dark streetlight */}
          <form onSubmit={handleSubmitComplaint} className="rr-panel">
            <div className="rr-panel-head">
              <div>
                <h2 className="rr-h3">Report a dark streetlight</h2>
                <p className="rr-sub mt-0.5">
                  Describe the spot. Pole Finder matches it to the nearest pole.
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
                <span className="font-mono text-2xs text-ink-faint">Bhashini / Gemini</span>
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
                    className="rr-btn rr-btn-sm text-ink-soft"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              {selectedPole && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-lamp-300 bg-lamp-50 px-3.5 py-2.5">
                  <span className="flex items-center gap-2 text-sm text-lamp-700">
                    <svg
                      viewBox="0 0 20 20"
                      className="h-4 w-4 flex-none"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                    >
                      <path d="M10 18s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
                      <circle cx="10" cy="8" r="2" />
                    </svg>
                    Pin dropped on <span className="rr-id text-lamp-700">{selectedPole.pole_id}</span> —{' '}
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
                className="rr-btn rr-btn-primary w-full"
              >
                {submitting ? 'Resolving pole and issuing receipt...' : 'Submit complaint and get receipt'}
              </button>

              {feedback && (
                <div
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${
                    feedback.type === 'ok'
                      ? 'border-moss-100 bg-moss-50 text-moss-700'
                      : 'border-clay-500/30 bg-[#f8edea] text-clay-700'
                  }`}
                >
                  <span>{feedback.text}</span>
                </div>
              )}
            </div>
          </form>

          {/* Card 3 — Ward GIS Map */}
          <div className="rr-panel">
            <div className="rr-panel-head">
              <div>
                <h2 className="rr-h3">Ward map</h2>
                <p className="rr-sub mt-0.5">
                  Faults within 15 m are grouped into one repair (click a pole to pin).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-2xs text-ink-soft">
                <span className="flex items-center gap-1.5">
                  <span className="rr-dot bg-clay-500" />
                  Faulty
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="rr-dot bg-iris-500" />
                  Feeder outage
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="rr-dot bg-moss-500" />
                  Lit
                </span>
              </div>
            </div>
            <div className="p-3">
              <WardMap
                poles={poles}
                workOrders={workOrders}
                selectedPoleId={selectedPole?.pole_id}
                onSelectPole={(p) => setSelectedPole(p)}
                heightClass="h-[330px]"
              />
            </div>
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-5 lg:col-span-5">
          {/* Live Night Grid Artwork */}
          <NightGrid
            poles={poles}
            workOrders={workOrders}
            receipts={receipts}
            selectedPoleId={selectedPole?.pole_id}
            onSelectPole={(p) => setSelectedPole(p)}
          />

          {/* Card 4 — Perforated Paper Receipts */}
          <div>
            <div className="mb-3 flex items-end justify-between gap-3">
              <h2 className="rr-h3">Your receipts ({receipts.length})</h2>
              <span className="rr-chip rr-chip-neutral">
                <span className="rr-dot bg-moss-500 animate-breathe" />
                Live
              </span>
            </div>

            {receipts.length === 0 ? (
              <div className="rr-panel p-4 text-sm text-ink-soft">
                No complaints filed for this mobile number yet. Submit one on the left to generate a
                live Citizen Receipt.
              </div>
            ) : (
              <div className="space-y-4">
                {receipts.map((rec) => {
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
                    ? 'border-moss-500 text-moss-600'
                    : isReopened
                    ? 'border-clay-500 text-clay-600'
                    : 'border-lamp-400 text-lamp-600';

                  return (
                    <div
                      key={rec.receipt_token}
                      className={`rr-slip ${animateStamp && isVerified ? 'animate-warm' : ''}`}
                    >
                      <div className="rr-sheet">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-2xs text-ink-faint">Receipt</p>
                            <p className="rr-serial mt-1">{rec.receipt_token}</p>
                          </div>
                          <span
                            className={`rr-stamp ${stampStyle} ${
                              animateStamp ? 'animate-stamp' : ''
                            }`}
                          >
                            {stampLabel}
                          </span>
                        </div>

                        <dl className="rr-perf mt-3.5 space-y-1.5 pt-3 text-[0.8125rem]">
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Pole</dt>
                            <dd className="rr-id">
                              {rec.pole_id} · {pole?.landmark_names[0] || ''}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Channel</dt>
                            <dd className="rr-id">{rec.channel}</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Heard</dt>
                            <dd className="max-w-[62%] text-right">{rec.raw_complaint}</dd>
                          </div>
                          {rec.translated_complaint !== rec.raw_complaint && (
                            <div className="flex justify-between gap-3">
                              <dt className="text-ink-soft">Translated</dt>
                              <dd className="max-w-[62%] text-right text-ink-soft">
                                {rec.translated_complaint}
                              </dd>
                            </div>
                          )}
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Read by</dt>
                            <dd className="rr-id">{rec.nlp_provider}</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-ink-soft">Work order</dt>
                            <dd className="rr-id">
                              {rec.wo_id} · <span className="text-lamp-700">{wo?.status ?? 'OPEN'}</span>
                            </dd>
                          </div>
                        </dl>

                        {awaitingConfirm && (
                          <div className="mt-4">
                            <p className="mb-2 text-[0.8125rem] font-medium">
                              The contractor says it is fixed. Is your light on tonight?
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => void handleInlineVerdict(rec.receipt_token, 'FIXED')}
                                className="rr-btn rr-btn-primary"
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

                        {isVerified && (
                          <p className="mt-4 text-[0.8125rem] text-moss-700">
                            Verified lit. Contractor payment clears after the 14-day hold.
                          </p>
                        )}
                        {isReopened && (
                          <p className="mt-4 text-[0.8125rem] text-clay-700">
                            Reopened. A Junior Engineer will inspect the pole and payment stays held.
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Card 5 — Dark SMS & IVR Simulator */}
          <PhoneSimulator
            phone={activePhone || phoneInput}
            receipts={receipts}
            smsLogs={smsLogs}
            textbeeLive={textbeeLive}
            onVerdictSubmitted={() => void refreshCitizenReceipts(activePhone || phoneInput)}
          />
        </div>
      </div>
    </section>
  );
}
