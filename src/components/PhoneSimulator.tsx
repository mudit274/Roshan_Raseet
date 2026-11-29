import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { CitizenReceipt, SMSLog } from '../../shared/types';
import { api } from '../lib/api';

interface PhoneSimulatorProps {
  phone: string;
  receipts: CitizenReceipt[];
  smsLogs: SMSLog[];
  textbeeLive?: boolean;
  onVerdictSubmitted: () => void;
}

export function PhoneSimulator({
  phone,
  receipts,
  smsLogs,
  textbeeLive = false,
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
      const prompt = `Roshni Raseed verification call. Your streetlight complaint ${activeReceipt.receipt_token} for pole ${activeReceipt.pole_id} has been repaired. Press 1 if the light is glowing, or press 2 if it is still dark.`;
      const res = await api.bhashiniIvrTts(prompt, activeReceipt.language || 'hi');
      setIvrCaption(res.localizedText);
      setIvrProvider(res.provider);

      if (res.audioBase64) {
        const audio = new Audio(`data:audio/wav;base64,${res.audioBase64}`);
        await audio.play();
      } else if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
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
          ? `Confirmed FIXED for ${activeReceipt.receipt_token}. Escrow clears at Day 14.`
          : `Reopened ${activeReceipt.receipt_token} — escalated straight to Junior Engineer!`
      );
      onVerdictSubmitted();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Reply failed');
    } finally {
      setBusyToken(null);
    }
  }

  const hasTextBee = textbeeLive || smsLogs.some((s) => s.provider === 'TEXTBEE');

  return (
    <div className="rr-night overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold">SMS and toll-free IVR</h2>
        <span className="rr-chip border-white/15 bg-white/10 text-ink-invert/80">
          <span className="rr-dot bg-moss-300" />
          <span className="font-mono">{hasTextBee ? 'TEXTBEE LIVE' : 'SIMULATOR'}</span>
        </span>
      </div>

      <div className="rr-scroll max-h-[260px] space-y-2.5 overflow-y-auto p-4">
        {smsLogs.length === 0 ? (
          <p className="text-[0.8125rem] leading-relaxed text-ink-invert/55">
            SMS confirmations and Day-4 reminders appear here live (via TextBee Android gateway or
            simulator).
          </p>
        ) : (
          smsLogs.map((sms) => (
            <div
              key={sms.sms_id}
              className={`flex flex-col gap-1 ${
                sms.direction === 'INBOUND' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[0.8125rem] leading-relaxed ${
                  sms.direction === 'INBOUND'
                    ? 'rounded-br-md bg-lamp-400 font-semibold text-night-900'
                    : 'rounded-bl-md bg-white/10 text-ink-invert'
                }`}
              >
                {sms.message_body}
              </div>
              <span className="font-mono text-2xs text-ink-invert/45">
                {sms.direction} · {sms.provider} · {new Date(sms.created_at).toLocaleTimeString()}
              </span>
            </div>
          ))
        )}
      </div>

      <div className="space-y-3 border-t border-white/10 p-4">
        {activeReceipt ? (
          <>
            <button
              type="button"
              onClick={() => void handlePlayIvr()}
              disabled={ivrLoading}
              className="rr-btn w-full border-white/15 bg-white/10 text-ink-invert hover:border-white/25 hover:bg-white/15"
            >
              {ivrLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
                  <path d="M6 4.5v11l9-5.5z" />
                </svg>
              )}
              Play local IVR call
            </button>

            {ivrCaption && (
              <p className="rounded-xl bg-black/25 p-3 font-mono text-2xs leading-relaxed text-ink-invert/75">
                [{ivrProvider}] {ivrCaption}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(busyToken)}
                onClick={() => void sendReply('FIXED', ivrCaption ? 'IVR_SIM' : 'SMS_SIM')}
                className="rr-btn border-white/15 bg-white/10 text-ink-invert hover:bg-white/15"
              >
                <span className="font-mono">1</span> Fixed
              </button>
              <button
                type="button"
                disabled={Boolean(busyToken)}
                onClick={() => void sendReply('STILL_DARK', ivrCaption ? 'IVR_SIM' : 'SMS_SIM')}
                className="rr-btn border-white/15 bg-white/10 text-ink-invert hover:bg-white/15"
              >
                <span className="font-mono">2</span> Still dark
              </button>
            </div>
          </>
        ) : (
          <p className="text-2xs text-ink-invert/55">
            File a complaint to activate SMS / IVR confirmation for your receipt.
          </p>
        )}

        {statusMsg && (
          <p className="text-2xs font-medium text-lamp-300">{statusMsg}</p>
        )}
      </div>
    </div>
  );
}
