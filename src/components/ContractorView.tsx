import { useCallback, useEffect, useRef, useState } from 'react';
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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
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

  useEffect(() => {
    if (!cameraActive || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play().catch((err) => {
      console.warn('Video play failed:', err);
    });
  }, [cameraActive]);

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

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }

  async function startLiveCamera(overrideDeviceId?: string) {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Camera API unavailable in this browser. Use Demo frames below.');
      return;
    }

    stopCamera();
    try {
      const targetDevice = overrideDeviceId ?? selectedDeviceId;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: targetDevice
            ? { deviceId: { exact: targetDevice }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);

      const allDevices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
      setCameras(videoInputs);
      const activeTrackId = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (activeTrackId) setSelectedDeviceId(activeTrackId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Camera error: ${err.message}. Check browser permissions or use Demo frames below.`
          : 'Camera permission unavailable on this device. Use Demo frames below.'
      );
    }
  }

  async function snapLiveCamera() {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setErrorMsg('Camera stream is still warming up — wait 1 second and click Capture again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);

    const out = await processProofCanvas(canvas);
    setProcessed(out);
    stopCamera();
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

      const uploadTicket = await api.getUploadUrl(selectedWo.wo_id);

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

      const latOffset = gpsOffsetM * 0.000009;
      const dhashToSend =
        forceDuplicateDhash && proofs[0] ? proofs[0].image_dhash : processed.imageDhash;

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
      <div className="mx-auto max-w-[460px] pt-6">
        <div className="rr-panel">
          <form onSubmit={handleLogin} className="rr-panel-body space-y-4">
            <div>
              <h2 className="rr-h2">Contractor sign-in</h2>
              <p className="rr-sub mt-1">Use the code and PIN issued with your work order.</p>
            </div>
            <div>
              <label className="rr-label" htmlFor="con-code">
                Login code
              </label>
              <input
                id="con-code"
                value={loginCode}
                onChange={(e) => setLoginCode(e.target.value)}
                className="rr-input font-mono"
              />
            </div>
            <div>
              <label className="rr-label" htmlFor="con-pin">
                PIN
              </label>
              <input
                id="con-pin"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="rr-input font-mono"
              />
            </div>
            {authError && <p className="text-[0.8125rem] font-medium text-clay-700">{authError}</p>}
            <button type="submit" className="rr-btn rr-btn-primary w-full">
              Sign in
            </button>
            <div className="rr-quiet p-3 text-[0.8125rem] text-ink-soft">
              <p className="mb-1.5 font-medium text-ink">Demo accounts</p>
              <p className="rr-id">CON-01 / 1111 · CON-02 / 2222</p>
            </div>
          </form>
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
  const activePole = poles.find((p) => p.pole_id === selectedWo?.pole_id);

  function statusChip(status: WorkOrder['status']) {
    if (['CLOSED_VERIFIED', 'PAYOUT_ELIGIBLE'].includes(status)) {
      return (
        <span className="rr-chip rr-chip-lit flex-none">
          <span className="rr-dot bg-moss-500" />
          Verified
        </span>
      );
    }
    if (['REOPENED_ESCALATED', 'FRAUD_HOLD', 'BATCH_FROZEN_100PCT_AUDIT'].includes(status)) {
      return (
        <span className="rr-chip rr-chip-dark flex-none">
          <span className="rr-dot bg-clay-500" />
          {status}
        </span>
      );
    }
    if (['PENDING_CITIZEN_CONFIRM', 'JE_REVIEW_QUEUE', 'CONDITIONAL_ESCROW_BATCH'].includes(status)) {
      return (
        <span className="rr-chip rr-chip-pending flex-none">
          <span className="rr-dot bg-lamp-500" />
          {status}
        </span>
      );
    }
    return (
      <span className="rr-chip rr-chip-neutral flex-none">
        <span className="rr-dot bg-ink-faint" />
        {status}
      </span>
    );
  }

  return (
    <div className="space-y-5">
      {/* Contractor Summary Bar */}
      <div className="rr-panel">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-ink font-mono text-sm font-semibold text-canvas">
              {session.login_code.slice(-2)}
            </div>
            <div>
              <p className="font-semibold leading-tight">{session.display_name}</p>
              <p className="rr-id text-ink-soft">
                {session.login_code} · Ward {session.assigned_ward}
              </p>
            </div>
            <span className="rr-chip rr-chip-lit">
              <svg
                viewBox="0 0 20 20"
                className="h-3 w-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M10 2.5 16 5v5c0 3.4-2.5 6.3-6 7.5-3.5-1.2-6-4.1-6-7.5V5z" />
              </svg>
              Citizen numbers hidden
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <div>
              <p className="text-2xs text-ink-soft">Held in escrow</p>
              <p className="text-lg font-semibold tabular-nums">
                ₹{heldInr.toLocaleString('en-IN')}
              </p>
            </div>
            <div>
              <p className="text-2xs text-ink-soft">Cleared</p>
              <p className="text-lg font-semibold tabular-nums text-moss-600">
                ₹{eligibleInr.toLocaleString('en-IN')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void api.logoutStaff().then(() => onSessionChange(null))}
              className="rr-btn rr-btn-sm"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Pane: Work Orders & Escrow Batches */}
        <div className="space-y-5 lg:col-span-5">
          <div className="rr-panel">
            <div className="rr-panel-head">
              <h2 className="rr-h3">Assigned work orders</h2>
              <span className="rr-chip rr-chip-neutral">{workOrders.length} total</span>
            </div>

            {workOrders.length === 0 ? (
              <div className="p-5 text-sm text-ink-soft">
                No complaints assigned yet. File a complaint in Citizen mode to see it appear live.
              </div>
            ) : (
              <div className="rr-scroll max-h-[420px] divide-y divide-rule overflow-y-auto">
                {workOrders.map((wo) => {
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
                      className={`block w-full px-5 py-3.5 text-left hover:bg-lamp-50/60 ${
                        active ? 'bg-lamp-50/60' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="rr-id font-semibold">{wo.wo_id}</p>
                          <p className="mt-0.5 text-sm text-ink-soft">
                            {pole?.landmark_names[0] || pole?.ward_name} · stencil{' '}
                            <span className="rr-id">{pole?.stencil_code}</span>
                          </p>
                        </div>
                        {statusChip(wo.status)}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-ink-soft">
                        <span>{wo.complaint_count} grouped receipts</span>
                        <span className="rr-id">₹{wo.payout_inr}</span>
                        <span className="rr-id">{pole?.contract_mode}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rr-panel">
            <div className="rr-panel-head">
              <div>
                <h2 className="rr-h3">Escrow batches</h2>
                <p className="rr-sub mt-0.5">
                  Silent tickets release after 14 days if the 15% LQAS audit passes.
                </p>
              </div>
            </div>
            <div className="rr-panel-body space-y-3.5">
              {batches.length === 0 ? (
                <p className="text-sm text-ink-soft">No 14-day silent batches created yet.</p>
              ) : (
                batches.map((b) => {
                  const isFrozen = b.status === 'FROZEN_100PCT_AUDIT';
                  const pct = b.status === 'RELEASED' ? 100 : Math.min(100, Math.round((b.sample_checked / Math.max(1, b.sample_required)) * 100) || 40);
                  return (
                    <div key={b.batch_id} className="rr-quiet p-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <p className="rr-id font-semibold">{b.batch_id}</p>
                        <p className="font-semibold tabular-nums">
                          ₹{b.total_inr.toLocaleString('en-IN')}
                        </p>
                      </div>
                      <div className="rr-meter mt-2.5">
                        <i
                          className={isFrozen ? 'bg-clay-500' : 'bg-lamp-400'}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className={`mt-2 text-2xs ${isFrozen ? 'text-clay-700' : 'text-ink-soft'}`}>
                        {b.status} · {b.ticket_count} work orders · Spot audit {b.sample_checked}/
                        {b.sample_required} (failed {b.sample_failed})
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Right Pane: Proof Capture & AI Audit */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rr-panel">
            <div className="rr-panel-head">
              <div>
                <h2 className="rr-h3">Proof capture</h2>
                <p className="rr-sub mt-0.5">Camera only. Gallery uploads are not accepted.</p>
              </div>
              <div className="rr-tabs">
                <button
                  type="button"
                  className="rr-tab"
                  data-active={captureStage === 'NIGHT_PROOF'}
                  onClick={() => setCaptureStage('NIGHT_PROOF')}
                >
                  Night proof
                </button>
                <button
                  type="button"
                  className="rr-tab"
                  data-active={captureStage === 'DAY_REPAIR'}
                  onClick={() => setCaptureStage('DAY_REPAIR')}
                >
                  Day repair
                  <span className="font-normal text-ink-faint">pauses SLA</span>
                </button>
              </div>
            </div>

            {!selectedWo ? (
              <div className="rr-panel-body text-sm text-ink-soft">
                Select a work order from the left list to submit proof.
              </div>
            ) : (
              <div className="rr-panel-body space-y-4">
                {/* Viewfinder / Blurred Preview */}
                <div className="rr-night rr-grain relative aspect-[16/9] overflow-hidden">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={cameraActive ? 'h-full w-full object-cover' : 'hidden'}
                  />
                  {!cameraActive && processed ? (
                    <img
                      src={processed.previewDataUrl}
                      alt="Face-blurred capture preview"
                      className="h-full w-full object-cover"
                    />
                  ) : !cameraActive ? (
                    <svg
                      viewBox="0 0 640 360"
                      className="h-full w-full"
                      role="img"
                      aria-label="Calibration viewfinder waiting for live capture"
                    >
                      <defs>
                        <radialGradient id="cHalo" cx="50%" cy="50%">
                          <stop offset="0" stopColor="#FFE6B0" stopOpacity=".95" />
                          <stop offset="35%" stopColor="#E2BB6D" stopOpacity=".40" />
                          <stop offset="100%" stopColor="#E2BB6D" stopOpacity="0" />
                        </radialGradient>
                        <linearGradient id="cBeam" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor="#FFD98A" stopOpacity=".40" />
                          <stop offset="1" stopColor="#FFD98A" stopOpacity="0" />
                        </linearGradient>
                        <linearGradient id="cSky" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor="#121A18" />
                          <stop offset="1" stopColor="#28332C" />
                        </linearGradient>
                      </defs>
                      <rect width="640" height="360" fill="url(#cSky)" />
                      <rect x="0" y="258" width="640" height="102" fill="#1A2420" />
                      <path d="M258 72 L196 258 L364 258 Z" fill="url(#cBeam)" />
                      <ellipse cx="282" cy="262" rx="112" ry="22" fill="url(#cHalo)" />
                      <path
                        d="M248 258 V86 q0-10 10-10 h26"
                        stroke="#6E7D73"
                        strokeWidth="6"
                        fill="none"
                        strokeLinecap="round"
                      />
                      <rect x="276" y="70" width="34" height="9" rx="4.5" fill="#8C9A90" />
                      <circle cx="293" cy="82" r="13" fill="url(#cHalo)" />
                      <circle cx="293" cy="80" r="5" fill="#FFF3D6" />
                      <rect x="212" y="188" width="74" height="19" rx="2.5" fill="#E8E6D8" />
                      <text
                        x="249"
                        y="202"
                        textAnchor="middle"
                        fontSize="12"
                        fontFamily="IBM Plex Mono, monospace"
                        fill="#2E3A33"
                      >
                        {activePole?.stencil_code || 'P-14'}
                      </text>
                    </svg>
                  ) : null}

                  <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/45 px-3 py-1.5 font-mono text-2xs text-white/85">
                    <span className="rr-dot bg-clay-300 animate-breathe" />
                    {cameraActive
                      ? 'LIVE CAMERA STREAM'
                      : processed
                      ? `CAPTURED · ${processed.facesBlurredCount} FACES BLURRED`
                      : `READY FOR ${selectedWo.wo_id}`}{' '}
                    · {activePole?.lat.toFixed(4)}N {activePole?.lon.toFixed(4)}E
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={() => void startLiveCamera()}
                      className="rr-btn rr-btn-sm"
                    >
                      Open camera
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void snapLiveCamera()}
                        className="rr-btn rr-btn-sm rr-btn-ink"
                      >
                        Capture and blur faces
                      </button>
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="rr-btn rr-btn-sm"
                      >
                        Close camera
                      </button>
                      {cameras.length > 1 && (
                        <select
                          aria-label="Select camera"
                          value={selectedDeviceId}
                          onChange={(e) => void startLiveCamera(e.target.value)}
                          className="rr-select !min-h-[36px] !w-auto text-xs"
                        >
                          {cameras.map((cam, idx) => (
                            <option key={cam.deviceId} value={cam.deviceId}>
                              {cam.label || `Camera ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  )}
                  <span className="rr-chip rr-chip-neutral self-center">No gallery upload</span>
                </div>

                {/* Demo Frames & Spoof Lab */}
                <div className="rr-quiet p-3.5">
                  <p className="mb-2.5 text-[0.8125rem] font-medium">Demo frames</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void generateScenarioFrame('VALID_NIGHT')}
                      className="rr-btn rr-btn-sm"
                    >
                      Valid night lit
                    </button>
                    <button
                      type="button"
                      onClick={() => void generateScenarioFrame('DAYTIME_SPOOF')}
                      className="rr-btn rr-btn-sm"
                    >
                      Daytime spoof
                    </button>
                    <button
                      type="button"
                      onClick={() => void generateScenarioFrame('FOLIAGE_OCCLUDED')}
                      className="rr-btn rr-btn-sm"
                    >
                      Foliage borderline
                    </button>
                    <button
                      type="button"
                      onClick={() => void generateScenarioFrame('DARK_UNLIT')}
                      className="rr-btn rr-btn-sm"
                    >
                      Dark unlit pole
                    </button>
                  </div>

                  <p className="mb-2.5 mt-4 text-[0.8125rem] font-medium">Spoof lab</p>
                  <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
                    <label className="flex min-h-[32px] items-center gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={gpsOffsetM > 0}
                        onChange={(e) => setGpsOffsetM(e.target.checked ? 95 : 0)}
                        className="h-4 w-4 rounded border-ruleink accent-lamp-500"
                      />
                      GPS off by +95 m
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={forceDuplicateDhash}
                        onChange={(e) => setForceDuplicateDhash(e.target.checked)}
                        className="h-4 w-4 rounded border-ruleink accent-lamp-500"
                      />
                      Reuse an old dHash
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={forceScreenReplay}
                        onChange={(e) => setForceScreenReplay(e.target.checked)}
                        className="h-4 w-4 rounded border-ruleink accent-lamp-500"
                      />
                      Screen replay
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={forceFoliage}
                        onChange={(e) => setForceFoliage(e.target.checked)}
                        className="h-4 w-4 rounded border-ruleink accent-lamp-500"
                      />
                      Foliage occlusion
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={forceVelocity}
                        onChange={(e) => setForceVelocity(e.target.checked)}
                        className="h-4 w-4 rounded border-ruleink accent-lamp-500"
                      />
                      Velocity over 140 km/h
                    </label>
                  </div>
                </div>

                {processed && (
                  <>
                    <dl className="grid grid-cols-2 gap-x-5 gap-y-2 rounded-xl border border-rule bg-paper p-3.5 text-[0.8125rem] sm:grid-cols-4">
                      <div>
                        <dt className="text-2xs text-ink-soft">Faces blurred</dt>
                        <dd className="rr-id font-semibold">{processed.facesBlurredCount}</dd>
                      </div>
                      <div>
                        <dt className="text-2xs text-ink-soft">Image dHash</dt>
                        <dd className="rr-id font-semibold">{processed.imageDhash.slice(0, 8)}</dd>
                      </div>
                      <div>
                        <dt className="text-2xs text-ink-soft">Mean luminance</dt>
                        <dd className="rr-id font-semibold">
                          {processed.photometric.meanLuminance}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-2xs text-ink-soft">Daytime score</dt>
                        <dd className="rr-id font-semibold">
                          {processed.photometric.skyDaytimeScore}
                        </dd>
                      </div>
                    </dl>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSubmitProof()}
                      className="rr-btn rr-btn-primary w-full"
                    >
                      {submitting
                        ? 'Uploading and running Gemini audit...'
                        : `Upload and audit (${selectedWo.wo_id})`}
                    </button>
                  </>
                )}

                {errorMsg && (
                  <div className="rounded-xl border border-clay-500/30 bg-[#f8edea] p-3.5 text-sm text-clay-700">
                    {errorMsg}
                  </div>
                )}

                {auditResult && (
                  <div
                    className={`rounded-2xl border p-4 ${
                      auditResult.decision === 'PASS'
                        ? 'border-moss-100 bg-moss-50 text-moss-700'
                        : auditResult.decision === 'JE_REVIEW'
                        ? 'border-lamp-100 bg-lamp-50 text-lamp-700'
                        : 'border-clay-500/30 bg-[#f8edea] text-clay-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold">
                          {auditResult.decision === 'PASS'
                            ? 'Pass — proof accepted'
                            : auditResult.decision === 'JE_REVIEW'
                            ? 'Borderline — routed to Junior Engineer'
                            : 'Rejected — held for audit'}
                        </p>
                        <p className="rr-id opacity-80">
                          score {auditResult.aiScore.toFixed(2)} · {auditResult.aiProvider}
                        </p>
                      </div>
                      <span
                        className={`rr-chip ${
                          auditResult.decision === 'PASS'
                            ? 'rr-chip-lit'
                            : auditResult.decision === 'JE_REVIEW'
                            ? 'rr-chip-pending'
                            : 'rr-chip-dark'
                        }`}
                      >
                        {auditResult.decision === 'PASS'
                          ? 'Sent to citizen for confirmation'
                          : auditResult.decision}
                      </span>
                    </div>
                    <p className="mt-3 border-t border-current/15 pt-3 text-[0.8125rem] leading-relaxed">
                      {auditResult.summary}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
