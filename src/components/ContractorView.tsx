import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ShieldAlert,
  ShieldCheck,
  LogOut,
  Wrench,
  EyeOff,
  Sparkles,
} from 'lucide-react';
import type {
  AuthSession,
  CaptureStage,
  EscrowBatch,
  Pole,
  RepairProof,
  WorkOrder,
} from '../../shared/types';
import { api } from '../lib/api';
import { supabase, type RealtimeChangeNotice } from '../lib/supabaseClient';
import {
  buildDemoTestCanvas,
  processProofCanvas,
  type DemoScenarioType,
  type ProcessedProofImage,
} from '../lib/edgeVision';

interface ContractorViewProps {
  session: AuthSession | null;
  onSessionChange: (session: AuthSession | null) => void;
  realtimeNotice: RealtimeChangeNotice | null;
}

export function ContractorView({
  session,
  onSessionChange,
  realtimeNotice,
}: ContractorViewProps) {
  const [loginCode, setLoginCode] = useState('CON-01');
  const [pin, setPin] = useState('1111');
  const [authError, setAuthError] = useState<string | null>(null);

  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [poles, setPoles] = useState<Pole[]>([]);
  const [proofs, setProofs] = useState<RepairProof[]>([]);
  const [batches, setBatches] = useState<EscrowBatch[]>([]);
  const [selectedWo, setSelectedWo] = useState<WorkOrder | null>(null);

  // Live Camera & Spoof Lab State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [processed, setProcessed] = useState<ProcessedProofImage | null>(null);
  const [captureStage, setCaptureStage] = useState<CaptureStage>('NIGHT_PROOF');
  const [gpsOffsetM, setGpsOffsetM] = useState(0);
  const [forceDuplicateDhash, setForceDuplicateDhash] = useState(false);
  const [forceScreenReplay, setForceScreenReplay] = useState(false);
  const [forceFoliage, setForceFoliage] = useState(false);
  const [forceVelocity, setForceVelocity] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [auditResult, setAuditResult] = useState<{
    decision: string;
    aiScore: number;
    summary: string;
    aiProvider: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isContractor = session?.role === 'CONTRACTOR';

  const loadQueue = useCallback(async () => {
    if (!isContractor) return;
    try {
      const res = await api.contractorQueue();
      setWorkOrders(res.workOrders);
      setPoles(res.poles);
      setProofs(res.proofs);
      setBatches(res.escrowBatches);
      setSelectedWo((prev) =>
        prev
          ? res.workOrders.find((w) => w.wo_id === prev.wo_id) ?? res.workOrders[0] ?? null
          : res.workOrders[0] ?? null
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load contractor queue');
    }
  }, [isContractor]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (realtimeNotice && isContractor) {
      void loadQueue();
    }
  }, [realtimeNotice, isContractor, loadQueue]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.loginStaff(loginCode, pin);
      onSessionChange(res.session);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  async function startLiveCamera() {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch {
      setErrorMsg('Camera permission unavailable on this device. Use the Demo Frame Lab below.');
    }
  }

  async function snapLiveCamera() {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 800;
    canvas.height = video.videoHeight || 600;
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);

    const out = await processProofCanvas(canvas);
    setProcessed(out);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setCameraActive(false);
  }

  async function generateScenarioFrame(scenario: DemoScenarioType) {
    const pole = poles.find((p) => p.pole_id === selectedWo?.pole_id);
    const canvas = buildDemoTestCanvas(scenario, pole?.stencil_code || 'P-14');
    const out = await processProofCanvas(canvas);
    setProcessed(out);
    setAuditResult(null);
  }

  async function handleSubmitProof() {
    if (!selectedWo || !processed) return;

    setSubmitting(true);
    setErrorMsg(null);
    setAuditResult(null);

    try {
      const targetPole = poles.find((p) => p.pole_id === selectedWo.pole_id);
      if (!targetPole) throw new Error('Pole metadata missing');

      // 1. Get signed Supabase Storage upload URL + cryptographic capture nonce
      const uploadTicket = await api.getUploadUrl(selectedWo.wo_id);

      // 2. Upload face-blurred JPEG directly to Supabase Storage (with server relay fallback if blocked)
      let fallbackImageBase64: string | undefined;
      if (supabase) {
        const { error: upErr } = await supabase.storage
          .from('repair-proofs')
          .uploadToSignedUrl(uploadTicket.imagePath, uploadTicket.token, processed.blob, {
            contentType: 'image/jpeg',
          });
        if (upErr) {
          fallbackImageBase64 = processed.previewDataUrl;
        }
      } else {
        fallbackImageBase64 = processed.previewDataUrl;
      }

      // Apply optional GPS spoof offset (~1m = 0.000009 deg lat)
      const latOffset = gpsOffsetM * 0.000009;
      const dhashToSend =
        forceDuplicateDhash && proofs[0] ? proofs[0].image_dhash : processed.imageDhash;

      // 3. Run <3s Gemini + Geofence + dHash + Velocity audit
      const res = await api.verifyRepair({
        woId: selectedWo.wo_id,
        imagePath: uploadTicket.imagePath,
        imageUrl: uploadTicket.publicUrl,
        fallbackImageBase64,
        imageDhash: dhashToSend,
        uploadLat: targetPole.lat + latOffset,
        uploadLon: targetPole.lon,
        facesBlurredCount: processed.facesBlurredCount,
        captureNonce: uploadTicket.captureNonce,
        captureStage,
        clientPhotometric: processed.photometric,
        spoofSimulate: {
          forceScreenReplay,
          forceFoliageObscured: forceFoliage,
          forceVelocityTest: forceVelocity,
        },
      });

      setAuditResult({
        decision: res.decision,
        aiScore: res.aiScore,
        summary: res.summary,
        aiProvider: res.aiProvider,
      });
      await loadQueue();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (!isContractor) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-stone-300 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Wrench className="h-5 w-5 text-brand-forest" />
          <h2 className="text-lg font-bold text-brand-forest">Contractor Field Login</h2>
        </div>
        <form onSubmit={handleLogin} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              Contractor Login Code
            </label>
            <input
              type="text"
              value={loginCode}
              onChange={(e) => setLoginCode(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">PIN</label>
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
          {authError && <p className="text-xs font-medium text-rose-700">{authError}</p>}
          <button
            type="submit"
            className="w-full rounded-xl bg-brand-forest py-2.5 text-sm font-bold text-white hover:opacity-90"
          >
            Sign In as Contractor
          </button>
        </form>
        <div className="mt-4 rounded-xl bg-stone-50 p-3 text-xs text-stone-600">
          <p className="font-semibold text-stone-800">Demo Accounts (Seeded in schema.sql):</p>
          <p>
            • <code>CON-01</code> / PIN <code>1111</code> — Surya Electricals (Patna Ward 12 AMC)
          </p>
          <p>
            • <code>CON-02</code> / PIN <code>2222</code> — EESL Partner Unit (SLNP)
          </p>
        </div>
      </div>
    );
  }

  const heldInr = workOrders
    .filter((w) => !['CLOSED_VERIFIED', 'PAYOUT_ELIGIBLE'].includes(w.status))
    .reduce((s, w) => s + w.payout_inr, 0);
  const eligibleInr = workOrders
    .filter((w) => ['CLOSED_VERIFIED', 'PAYOUT_ELIGIBLE'].includes(w.status))
    .reduce((s, w) => s + w.payout_inr, 0);

  return (
    <div className="space-y-5">
      {/* Contractor Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-300 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-brand-forest">{session.display_name}</h2>
          <p className="flex items-center gap-1.5 text-xs text-stone-600">
            <EyeOff className="h-3.5 w-3.5 text-emerald-700" />
            DPDP Privacy Mode: Citizen phone numbers &amp; identities are stripped from this portal.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-amber-50 px-3 py-1.5 text-xs">
            <span className="text-stone-600">Held in Escrow:</span>{' '}
            <strong className="text-amber-950">₹{heldInr.toLocaleString('en-IN')}</strong>
          </div>
          <div className="rounded-xl bg-emerald-50 px-3 py-1.5 text-xs">
            <span className="text-stone-600">Cleared:</span>{' '}
            <strong className="text-emerald-950">₹{eligibleInr.toLocaleString('en-IN')}</strong>
          </div>
          <button
            type="button"
            onClick={() => void api.logoutStaff().then(() => onSessionChange(null))}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-100"
          >
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Work Order Queue */}
        <div className="space-y-3 lg:col-span-5">
          <h3 className="text-sm font-bold text-brand-forest">
            Assigned Work Orders ({workOrders.length})
          </h3>
          {workOrders.length === 0 ? (
            <div className="rounded-2xl border border-stone-300 bg-white p-5 text-xs text-stone-500">
              No complaints assigned yet. Submit a complaint in the Citizen tab and watch it appear
              here live!
            </div>
          ) : (
            workOrders.map((wo) => {
              const pole = poles.find((p) => p.pole_id === wo.pole_id);
              const active = selectedWo?.wo_id === wo.wo_id;
              return (
                <button
                  key={wo.wo_id}
                  type="button"
                  onClick={() => {
                    setSelectedWo(wo);
                    setAuditResult(null);
                  }}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    active
                      ? 'border-brand-forest bg-emerald-50/60 ring-2 ring-brand-forest/20'
                      : 'border-stone-300 bg-white hover:bg-stone-50'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-brand-forest">
                      {wo.wo_id} · {pole?.stencil_code}
                    </span>
                    <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-800">
                      {wo.status}
                    </span>
                  </div>
                  <p className="text-xs text-stone-700">
                    {pole?.landmark_names[0]} ({pole?.ward_name})
                  </p>
                  <p className="mt-1 text-[11px] text-stone-500">
                    Bundled Receipts: <strong>{wo.complaint_count}</strong> · Payout: ₹
                    {wo.payout_inr} · Mode: {pole?.contract_mode}
                  </p>
                </button>
              );
            })
          )}

          {batches.length > 0 && (
            <div className="rounded-2xl border border-stone-300 bg-white p-4">
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-600">
                14-Day Silent Escrow Batches (LQAS)
              </h4>
              {batches.map((b) => (
                <div key={b.batch_id} className="mb-1.5 rounded-lg bg-stone-50 p-2 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>{b.batch_id}</span>
                    <span>{b.status}</span>
                  </div>
                  <p className="text-[11px] text-stone-600">
                    ₹{b.total_inr} · {b.ticket_count} tickets · Spot Audit: {b.sample_checked}/
                    {b.sample_required} (Failed: {b.sample_failed})
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Camera Capture & AI Audit Upload */}
        <div className="rounded-2xl border border-stone-300 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-brand-forest">
              Live Repair Proof Capture (Gallery Disabled)
            </h3>
            <div className="flex items-center gap-2 text-xs">
              <label className="font-semibold text-stone-600">Stage:</label>
              <select
                value={captureStage}
                onChange={(e) => setCaptureStage(e.target.value as CaptureStage)}
                className="rounded-lg border border-stone-300 px-2 py-1 text-xs"
              >
                <option value="NIGHT_PROOF">Night Lit Closure Proof</option>
                <option value="DAY_REPAIR">Daytime Repair Log (Pause SLA)</option>
              </select>
            </div>
          </div>

          {!selectedWo ? (
            <p className="text-xs text-stone-500">Select a Work Order on the left.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={() => void startLiveCamera()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-forest px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                  >
                    <Camera className="h-4 w-4" /> Open Live In-App Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void snapLiveCamera()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-amber px-4 py-2 text-xs font-bold text-stone-950"
                  >
                    <Camera className="h-4 w-4" /> Capture &amp; Blur Faces Now
                  </button>
                )}
              </div>

              {cameraActive && (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="max-h-64 w-full rounded-xl bg-black object-cover"
                />
              )}

              {/* Build Day Spoof & Scenario Lab */}
              <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 p-3">
                <p className="mb-2 text-xs font-bold text-stone-700">
                  Stage Demo Test Frames (Runs identical MediaPipe Blur → dHash → Storage → Gemini
                  AI):
                </p>
                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void generateScenarioFrame('VALID_NIGHT')}
                    className="rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-950 hover:bg-emerald-200"
                  >
                    Valid Night Lit
                  </button>
                  <button
                    type="button"
                    onClick={() => void generateScenarioFrame('DAYTIME_SPOOF')}
                    className="rounded-lg bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-950 hover:bg-rose-200"
                  >
                    Daytime Spoof
                  </button>
                  <button
                    type="button"
                    onClick={() => void generateScenarioFrame('FOLIAGE_OCCLUDED')}
                    className="rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-200"
                  >
                    Foliage Borderline
                  </button>
                  <button
                    type="button"
                    onClick={() => void generateScenarioFrame('DARK_UNLIT')}
                    className="rounded-lg bg-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-900 hover:bg-stone-300"
                  >
                    Dark Unlit Pole
                  </button>
                </div>

                <div className="flex flex-wrap gap-3 text-[11px] text-stone-700">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={gpsOffsetM > 0}
                      onChange={(e) => setGpsOffsetM(e.target.checked ? 95 : 0)}
                    />
                    Spoof GPS +95m away
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={forceDuplicateDhash}
                      onChange={(e) => setForceDuplicateDhash(e.target.checked)}
                    />
                    Reuse old dHash
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={forceScreenReplay}
                      onChange={(e) => setForceScreenReplay(e.target.checked)}
                    />
                    Screen replay
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={forceFoliage}
                      onChange={(e) => setForceFoliage(e.target.checked)}
                    />
                    Foliage occlusion
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={forceVelocity}
                      onChange={(e) => setForceVelocity(e.target.checked)}
                    />
                    Velocity &gt;140 km/h
                  </label>
                </div>
              </div>

              {processed && (
                <div className="grid gap-3 rounded-xl border border-stone-200 p-3 sm:grid-cols-2">
                  <img
                    src={processed.previewDataUrl}
                    alt="Face-blurred capture preview"
                    className="h-44 w-full rounded-lg object-cover"
                  />
                  <div className="flex flex-col justify-between text-xs">
                    <div className="space-y-1 text-stone-700">
                      <p className="font-bold text-brand-forest">Pre-Upload Edge Telemetry</p>
                      <p>
                        Faces Blurred (MediaPipe): <strong>{processed.facesBlurredCount}</strong>
                      </p>
                      <p>
                        64-bit dHash: <code>{processed.imageDhash}</code>
                      </p>
                      <p>
                        Mean Luminance: <strong>{processed.photometric.meanLuminance}</strong> | Sky
                        Score: <strong>{processed.photometric.skyDaytimeScore}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSubmitProof()}
                      className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-amber px-4 py-2.5 text-xs font-bold text-stone-950 hover:brightness-95 disabled:opacity-50"
                    >
                      <Sparkles className="h-4 w-4" />
                      {submitting
                        ? 'Uploading & Running Gemini Audit...'
                        : `Upload & Audit ${selectedWo.wo_id}`}
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-900">
                  {errorMsg}
                </div>
              )}

              {auditResult && (
                <div
                  className={`rounded-xl p-4 text-xs ${
                    auditResult.decision === 'PASS'
                      ? 'bg-emerald-50 text-emerald-950'
                      : auditResult.decision === 'JE_REVIEW'
                      ? 'bg-amber-50 text-amber-950'
                      : 'bg-rose-50 text-rose-950'
                  }`}
                >
                  <div className="mb-1 flex items-center gap-2 font-bold">
                    {auditResult.decision === 'PASS' ? (
                      <ShieldCheck className="h-4 w-4" />
                    ) : (
                      <ShieldAlert className="h-4 w-4" />
                    )}
                    <span>
                      Decision: {auditResult.decision} · Score:{' '}
                      {Math.round(auditResult.aiScore * 100)}% ({auditResult.aiProvider})
                    </span>
                  </div>
                  <p>{auditResult.summary}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
