import { useState } from 'react';
import { PhoneCall, MessageSquare, Volume2, Loader2 } from 'lucide-react';
import type { CitizenReceipt, SMSLog } from '../../shared/types';
import { api } from '../lib/api';

interface PhoneSimulatorProps {
  phone: string;
  receipts: CitizenReceipt[];
  smsLogs: SMSLog[];
  onVerdictSubmitted: () => void;
}

export function PhoneSimulator({
  phone,
  receipts,
  smsLogs,
  onVerdictSubmitted,
}: PhoneSimulatorProps) {
  const [ivrLoading, setIvrLoading] = useState(false);
  const [ivrCaption, setIvrCaption] = useState<string | null>(null);
  const [ivrProvider, setIvrProvider] = useState<string | null>(null);
  const [busyToken, setBusyToken] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const activeReceipt =
    receipts.find((r) => r.citizen_verdict === 'PENDING') || receipts[0] || null;

  async function handlePlayIvr() {
    if (!activeReceipt) return;
    setIvrLoading(true);
    setStatusMsg(null);
    try {
      const prompt = `Roshni Raseed verification call. Your streetlight complaint for pole ${activeReceipt.pole_id} has been repaired. Press 1 if the light is glowing, or press 2 if it is still dark.`;
      const res = await api.bhashiniIvrTts(prompt, activeReceipt.language || 'hi');
      setIvrCaption(res.localizedText);
      setIvrProvider(res.provider);

      if (res.audioBase64) {
        const audio = new Audio(`data:audio/wav;base64,${res.audioBase64}`);
        await audio.play();
      } else if ('speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(res.localizedText);
        utter.lang = activeReceipt.language === 'hi' ? 'hi-IN' : 'en-IN';
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'IVR playback failed');
    } finally {
      setIvrLoading(false);
    }
  }

  async function sendReply(verdict: 'FIXED' | 'STILL_DARK', source: 'SMS_SIM' | 'IVR_SIM') {
    if (!activeReceipt) return;
    setBusyToken(activeReceipt.receipt_token);
    setStatusMsg(null);
    try {
      await api.citizenConfirm({
        receiptToken: activeReceipt.receipt_token,
        phone,
        verdict,
        source,
      });
      setStatusMsg(
        verdict === 'FIXED'
          ? `Confirmed FIXED for ${activeReceipt.receipt_token}`
          : `Reopened ${activeReceipt.receipt_token} — escalated straight to Junior Engineer!`
      );
      onVerdictSubmitted();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Reply failed');
    } finally {
      setBusyToken(null);
    }
  }

  return (
    <div className="rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-brand-forest" />
          <h3 className="text-sm font-semibold text-brand-forest">
            SMS &amp; Bhashini Toll-Free IVR Simulator
          </h3>
        </div>
        <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
          2-Way Non-Smartphone Channel
        </span>
      </div>

      {/* Live SMS Thread */}
      <div className="mb-3 max-h-44 space-y-2 overflow-y-auto rounded-xl bg-stone-50 p-3 text-xs">
        {smsLogs.length === 0 ? (
          <p className="text-stone-500">
            SMS confirmations &amp; Day-4 reminders will appear here in real time (via TextBee if
            configured, or in-app simulator).
          </p>
        ) : (
          smsLogs.map((sms) => (
            <div
              key={sms.sms_id}
              className={`rounded-lg p-2 ${
                sms.direction === 'INBOUND'
                  ? 'ml-6 bg-amber-100 text-stone-900'
                  : 'mr-6 border border-stone-200 bg-white text-stone-800'
              }`}
            >
              <div className="mb-0.5 flex items-center justify-between text-[10px] text-stone-500">
                <span>
                  {sms.direction} · {sms.provider}
                </span>
                <span>{new Date(sms.created_at).toLocaleTimeString()}</span>
              </div>
              <p>{sms.message_body}</p>
            </div>
          ))
        )}
      </div>

      {activeReceipt ? (
        <div className="space-y-2.5 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-stone-700">
              Active Receipt: <code className="font-bold">{activeReceipt.receipt_token}</code>
            </span>
            <button
              type="button"
              onClick={handlePlayIvr}
              disabled={ivrLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-forest px-2.5 py-1 text-xs font-medium text-brand-forest hover:bg-brand-forest hover:text-white disabled:opacity-50"
            >
              {ivrLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PhoneCall className="h-3.5 w-3.5" />
              )}
              Play Local IVR Call
            </button>
          </div>

          {ivrCaption && (
            <div className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-950">
              <div className="mb-1 flex items-center gap-1 font-semibold">
                <Volume2 className="h-3.5 w-3.5" />
                IVR Prompt ({ivrProvider})
              </div>
              <p>{ivrCaption}</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={Boolean(busyToken)}
              onClick={() => sendReply('FIXED', ivrCaption ? 'IVR_SIM' : 'SMS_SIM')}
              className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              Reply 1 = Fixed
            </button>
            <button
              type="button"
              disabled={Boolean(busyToken)}
              onClick={() => sendReply('STILL_DARK', ivrCaption ? 'IVR_SIM' : 'SMS_SIM')}
              className="rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
            >
              Reply 2 = Still Dark
            </button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-stone-500">
          File a complaint to activate SMS/IVR confirmation keypad.
        </p>
      )}

      {statusMsg && <p className="mt-2 text-xs font-medium text-brand-forest">{statusMsg}</p>}
    </div>
  );
}
