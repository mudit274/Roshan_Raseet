import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { CitizenReceipt, Pole, WorkOrder } from '../../shared/types';
import { api } from '../lib/api';
import { ReceiptQrSvg } from './ReceiptQrSvg';
import { tr, type UiLang } from '../lib/i18n';

interface TrackReceiptDrawerProps {
  open: boolean;
  initialToken: string;
  poles: Pole[];
  workOrders: WorkOrder[];
  recentReceipts: CitizenReceipt[];
  lang: UiLang;
  onClose: () => void;
  onSelectPoleInDashboard: (pole: Pole) => void;
}

export function TrackReceiptDrawer({
  open,
  initialToken,
  poles,
  workOrders,
  recentReceipts,
  lang,
  onClose,
  onSelectPoleInDashboard,
}: TrackReceiptDrawerProps) {
  const [query, setQuery] = useState(initialToken);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [foundReceipt, setFoundReceipt] = useState<CitizenReceipt | null>(null);
  const [searchedToken, setSearchedToken] = useState('');

  async function lookupToken(rawToken: string) {
    const token = rawToken.trim().toUpperCase();
    if (!token) return;
    setSearchedToken(token);
    setError(null);

    const localMatch = recentReceipts.find((r) => r.receipt_token.toUpperCase() === token);
    if (localMatch) {
      setFoundReceipt(localMatch);
      return;
    }

    setLoading(true);
    try {
      const res = await api.publicFeed(undefined, token);
      if (res.trackedReceipt) {
        setFoundReceipt(res.trackedReceipt);
      } else {
        setFoundReceipt(null);
        setError(
          lang === 'hi'
            ? `"${token}" के लिए कोई रसीद नहीं मिली। कृपया SMS या रसीद टोकन जाँचें।`
            : `No receipt found for "${token}". Check the ID on your SMS or receipt card.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to track receipt right now');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      setQuery(initialToken);
      setError(null);
      if (initialToken) {
        void lookupToken(initialToken);
      } else {
        setFoundReceipt(recentReceipts[0] ?? null);
        setSearchedToken('');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialToken]);

  if (!open) return null;

  const matchedPole = foundReceipt ? poles.find((p) => p.pole_id === foundReceipt.pole_id) : null;
  const matchedWo = foundReceipt ? workOrders.find((w) => w.wo_id === foundReceipt.wo_id) : null;
  const sampleTokens = recentReceipts.slice(0, 3).map((r) => r.receipt_token);

  const isVerified = foundReceipt?.citizen_verdict === 'FIXED';
  const isReopened = foundReceipt?.citizen_verdict === 'STILL_DARK';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="track-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="rr-scroll flex h-full w-full max-w-[480px] flex-col overflow-y-auto border-l border-rule bg-canvas shadow-panel">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-rule bg-canvas/95 px-6 py-5 backdrop-blur">
          <h2 id="track-drawer-title" className="text-xl font-extrabold">
            {tr(lang, 'trackTitle')}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lookupToken(query);
            }}
            className="space-y-2.5"
          >
            <label className="rr-label" htmlFor="track-token-input">
              {tr(lang, 'trackLabel')}
            </label>
            <div className="flex gap-2.5">
              <input
                id="track-token-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={sampleTokens[0] || 'RR-PAT-5E3675'}
                className="rr-input font-mono uppercase"
              />
              <button type="submit" disabled={loading} className="rr-btn rr-btn-primary">
                {loading ? '...' : tr(lang, 'trackBtn')}
              </button>
            </div>
            {sampleTokens.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {sampleTokens.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => {
                      setQuery(tok);
                      void lookupToken(tok);
                    }}
                    className="rounded-full border border-dashed border-rule px-3 py-1 font-mono text-xs hover:border-lamp-400"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            )}
          </form>

          {error && (
            <div className="rounded-xl border border-clay-500/35 bg-bad-bg px-4 py-3 text-sm text-clay-700">
              {error}
            </div>
          )}

          {foundReceipt && (
            <div className="space-y-4">
              <div className="rr-slip">
                <div className="rr-sheet">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-[#8A4F05]">
                        LIGHT RECEIPT
                      </p>
                      <p className="rr-serial mt-1.5">{foundReceipt.receipt_token}</p>
                    </div>
                    <ReceiptQrSvg seed={foundReceipt.receipt_token.length * 37} />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span
                      className={`st ${
                        isVerified ? 'st-lit' : isReopened ? 'st-reopened' : 'st-repair'
                      }`}
                    >
                      {isVerified
                        ? 'Verified lit'
                        : isReopened
                        ? 'Reopened'
                        : matchedWo?.status || 'In progress'}
                    </span>
                    <span className="font-mono text-xs text-[#4A5A4C]">
                      {foundReceipt.phone_masked}
                    </span>
                  </div>

                  <dl className="rr-perf mt-3.5 space-y-2 pt-3 text-[0.8125rem]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-soft">Pole</dt>
                      <dd className="rr-id font-bold">
                        {foundReceipt.pole_id} · {matchedPole?.landmark_names[0] || ''}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-soft">Work Order</dt>
                      <dd className="rr-id font-bold">{foundReceipt.wo_id}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-soft">Channel · NLP</dt>
                      <dd className="rr-id">
                        {foundReceipt.channel} · {foundReceipt.nlp_provider}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-soft">Complaint</dt>
                      <dd className="max-w-[60%] text-right">{foundReceipt.raw_complaint}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-soft">Issued</dt>
                      <dd className="rr-id">
                        {new Date(foundReceipt.created_at).toLocaleString()}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {matchedPole && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectPoleInDashboard(matchedPole);
                    onClose();
                  }}
                  className="rr-btn w-full"
                >
                  Inspect {matchedPole.stencil_code} on Live Dashboard
                </button>
              )}

              {searchedToken && matchedWo?.status === 'PENDING_CITIZEN_CONFIRM' && (
                <p className="rounded-xl border border-rule bg-paper/70 px-4 py-3 text-xs text-ink-soft">
                  Repair proof passed AI audit and is awaiting confirmation. Verify using the
                  phone number attached to {foundReceipt.phone_masked} in the Citizen section or
                  reply <span className="font-mono font-bold">1</span> /{' '}
                  <span className="font-mono font-bold">2</span> by SMS.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
