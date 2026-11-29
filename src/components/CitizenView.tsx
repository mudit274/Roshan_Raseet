import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square, Send, CheckCircle2, AlertTriangle, Phone, MapPin } from 'lucide-react';
import type { CitizenReceipt, Pole, SMSLog, WorkOrder } from '../../shared/types';
import { api } from '../lib/api';
import { blobTo16kWavBase64 } from '../lib/audioWav';
import { supabase, type RealtimeChangeNotice } from '../lib/supabaseClient';
import { WardMap } from './WardMap';
import { PhoneSimulator } from './PhoneSimulator';

interface CitizenViewProps {
  realtimeNotice: RealtimeChangeNotice | null;
}

const REQUIRE_OTP = import.meta.env.VITE_REQUIRE_CITIZEN_OTP === 'true';

export function CitizenView({ realtimeNotice }: CitizenViewProps) {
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
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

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
    if (!navigator.mediaDevices?.getUserMedia) {
      setFeedback({ type: 'err', text: 'Microphone API unavailable in this browser.' });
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
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        try {
          const wavB64 = await blobTo16kWavBase64(blob);
          const res = await api.bhashiniVoice(wavB64, language);
          setComplaintText(res.nativeTranscript || res.englishTranslation);
          setTranslatedPreview(res.englishTranslation);
          setNlpProviderPreview('bhashini_live');
          setFeedback({
            type: 'ok',
            text: `Transcribed via Bhashini (${language} -> en): "${res.englishTranslation}"`,
          });
        } catch (err) {
          setFeedback({
            type: 'err',
            text:
              err instanceof Error
                ? `${err.message} (You can still type in Hindi/Hinglish/English below.)`
                : 'Voice processing failed',
          });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setFeedback({ type: 'err', text: 'Microphone permission denied.' });
    }
  }

  function handleStopVoice() {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  }

  async function handleSubmitComplaint(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.submitComplaint({
        phone: activePhone || phoneInput,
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

      setActivePhone(activePhone || phoneInput);
      setTranslatedPreview('');
      setFeedback({
        type: 'ok',
        text: `Receipt ${res.receipt.receipt_token} created -> ${res.pole.pole_id} (${
          res.clusteredIntoExistingWo ? 'Grouped into existing WorkOrder' : 'New WorkOrder'
        } ${res.workOrder.wo_id}). SMS: ${res.sms.provider}.`,
      });
      await refreshCitizenReceipts(activePhone || phoneInput);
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
      setFeedback({
        type: 'ok',
        text:
          verdict === 'FIXED'
            ? `Thank you! ${token} closed as verified.`
            : `${token} reopened & escalated directly to Ward Junior Engineer.`,
      });
      await refreshCitizenReceipts(activePhone);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed' });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left Column: Phone Access + Complaint Form */}
      <div className="space-y-5 lg:col-span-6">
        <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Phone className="h-4 w-4 text-brand-forest" />
              <h2 className="text-base font-bold text-brand-forest">
                1. Citizen Access (Phone Number Only — No Password)
              </h2>
            </div>
            {phoneMasked && (
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                Active: {phoneMasked}
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="10-digit mobile (e.g. 9876543210)"
              className="min-w-[200px] flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-brand-forest focus:outline-none"
            />
            {REQUIRE_OTP && (
              <input
                type="text"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="OTP (1234)"
                className="w-28 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            )}
            <button
              type="button"
              onClick={() => void refreshCitizenReceipts(phoneInput)}
              className="rounded-xl bg-brand-forest px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
            >
              Load My Receipts
            </button>
          </div>
          <p className="mt-2 text-xs text-stone-500">
            DPDP Privacy: Your phone number is stored in an isolated contact table and is{' '}
            <strong>never visible to contractors</strong>.
          </p>
        </div>

        <form
          onSubmit={handleSubmitComplaint}
          className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm"
        >
          <h2 className="mb-3 text-base font-bold text-brand-forest">
            2. Report Dark Streetlight (Pole Finder + Bhashini NLP)
          </h2>

          <div className="mb-3 grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-600">Language</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                <option value="hi">Hindi / Hinglish (hi)</option>
                <option value="en">English (en)</option>
                <option value="te">Telugu (te)</option>
                <option value="mr">Marathi (mr)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-600">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as CitizenReceipt['channel'])}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                <option value="APP">Web / App</option>
                <option value="SMS">SMS Intake</option>
                <option value="IVR">Toll-Free IVR</option>
                <option value="WARD_DESK">Ward Desk</option>
                <option value="TABLET">Supervisor Tablet</option>
              </select>
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-semibold text-stone-600">
                Landmark / Pole Description
              </label>
              <button
                type="button"
                onClick={recording ? handleStopVoice : handleStartVoice}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  recording
                    ? 'bg-rose-600 text-white'
                    : 'bg-amber-100 text-amber-950 hover:bg-amber-200'
                }`}
              >
                {recording ? (
                  <>
                    <Square className="h-3 w-3" /> Stop Voice
                  </>
                ) : (
                  <>
                    <Mic className="h-3 w-3" /> Speak (Bhashini 16kHz WAV)
                  </>
                )}
              </button>
            </div>
            <textarea
              rows={2}
              value={complaintText}
              onChange={(e) => setComplaintText(e.target.value)}
              placeholder='e.g. "Sharma store ke paas light band hai" or "Sai Mandir Gate pole dark"'
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-brand-forest focus:outline-none"
            />
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5 text-[11px]">
            <span className="text-stone-500">Quick examples:</span>
            {[
              'Sharma store ke paas light band hai',
              'Sai Mandir Gate near Boring Road dark',
              'Metro Pillar 42 pole off',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setComplaintText(sample);
                  setSelectedPole(null);
                }}
                className="rounded-full border border-stone-300 bg-stone-50 px-2.5 py-0.5 hover:bg-stone-100"
              >
                {sample}
              </button>
            ))}
          </div>

          {selectedPole && (
            <div className="mb-3 flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <span>
                <MapPin className="mr-1 inline h-3.5 w-3.5" />
                Map Pin Selected: <strong>{selectedPole.stencil_code}</strong> (
                {selectedPole.landmark_names[0]})
              </span>
              <button
                type="button"
                onClick={() => setSelectedPole(null)}
                className="underline hover:no-underline"
              >
                Clear
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-amber px-4 py-2.5 text-sm font-bold text-stone-950 hover:brightness-95 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {submitting ? 'Resolving Pole & Issuing Receipt...' : 'Submit Complaint & Get Receipt'}
          </button>

          {feedback && (
            <div
              className={`mt-3 flex items-start gap-2 rounded-xl p-3 text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-950'
                  : 'bg-rose-50 text-rose-950'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </form>

        <PhoneSimulator
          phone={activePhone || phoneInput}
          receipts={receipts}
          smsLogs={smsLogs}
          onVerdictSubmitted={() => void refreshCitizenReceipts(activePhone || phoneInput)}
        />
      </div>

      {/* Right Column: Live Ward Map + Citizen Receipts */}
      <div className="space-y-5 lg:col-span-6">
        <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
          <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-bold text-brand-forest">
              Ward GIS Poles &amp; 15 m Clustering Map (Click a pole to pin)
            </h3>
            <span className="shrink-0 text-[11px] text-stone-500">
              Red = Faulty · Purple = Feeder Outage · Green = Lit
            </span>
          </div>
          <WardMap
            poles={poles}
            workOrders={workOrders}
            selectedPoleId={selectedPole?.pole_id}
            onSelectPole={(p) => setSelectedPole(p)}
          />
        </div>

        <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-bold text-brand-forest">
              My Repair Receipts (Live-Updating)
            </h3>
            <span className="text-xs text-stone-500">{receipts.length} receipts</span>
          </div>

          {receipts.length === 0 ? (
            <p className="rounded-xl bg-stone-50 p-4 text-xs text-stone-500">
              No complaints filed for this phone number yet. Submit one on the left to generate a
              live Citizen Receipt Token.
            </p>
          ) : (
            <div className="space-y-3">
              {receipts.map((rec) => {
                const wo = workOrders.find((w) => w.wo_id === rec.wo_id);
                const awaitingConfirm = wo?.status === 'PENDING_CITIZEN_CONFIRM';
                return (
                  <div
                    key={rec.receipt_token}
                    className="rounded-xl border border-stone-200 bg-stone-50 p-3.5"
                  >
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-brand-forest">
                        {rec.receipt_token}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-stone-700 ring-1 ring-stone-300">
                        WO Status: {wo?.status ?? 'LOADING'}
                      </span>
                    </div>
                    <p className="text-xs text-stone-700">
                      <strong>Pole:</strong> {rec.pole_id} · <strong>Channel:</strong> {rec.channel}{' '}
                      · <strong>NLP:</strong> {rec.nlp_provider}
                    </p>
                    <p className="mt-1 text-xs text-stone-600">"{rec.raw_complaint}"</p>
                    {rec.translated_complaint !== rec.raw_complaint && (
                      <p className="text-[11px] italic text-stone-500">
                        Normalized: "{rec.translated_complaint}"
                      </p>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-2">
                      <span className="text-xs font-semibold text-stone-600">
                        Your Verdict: <span className="text-stone-900">{rec.citizen_verdict}</span>
                      </span>
                      {awaitingConfirm && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleInlineVerdict(rec.receipt_token, 'FIXED')}
                            className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                          >
                            1 = Fixed
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleInlineVerdict(rec.receipt_token, 'STILL_DARK')
                            }
                            className="rounded-lg bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800"
                          >
                            2 = Still Dark (Reopen)
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
