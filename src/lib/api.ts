import type {
  AuthSession,
  CaptureStage,
  CitizenReceipt,
  EscrowBatch,
  Pole,
  RepairProof,
  SMSLog,
  SpotAudit,
  WorkOrder,
  AuditEvent,
} from '../../shared/types';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
      ...init,
      signal: init?.signal ?? controller.signal,
    });
    const rawText = await res.text();
    let data: (T & { error?: string }) | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as T & { error?: string }) : ({} as T & { error?: string });
    } catch {
      if (!res.ok) {
        throw new Error(`Server timeout or invalid response (HTTP ${res.status}). Please retry.`);
      }
      throw new Error('Unexpected non-JSON response from server.');
    }
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Request timed out after 25s — please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface HealthStatus {
  ok: boolean;
  integrations: {
    supabase: boolean;
    gemini: boolean;
    bhashini: boolean;
    textbee: boolean;
    jwt: boolean;
  };
  geminiModel: string;
}

export const api = {
  health: () => apiRequest<HealthStatus>('/api/health'),

  publicFeed: (phoneMasked?: string, receiptToken?: string) => {
    const params = new URLSearchParams();
    if (phoneMasked) params.set('phoneMasked', phoneMasked);
    if (receiptToken) params.set('receiptToken', receiptToken);
    const qs = params.toString();
    return apiRequest<{
      ok: boolean;
      poles: Pole[];
      workOrders: WorkOrder[];
      smsLogs: SMSLog[];
      recentReceipts?: CitizenReceipt[];
      repairProofs?: RepairProof[];
      auditEvents?: AuditEvent[];
      trackedReceipt?: CitizenReceipt | null;
    }>(qs ? `/api/public-feed?${qs}` : '/api/public-feed');
  },

  getSession: () => apiRequest<{ session: AuthSession | null }>('/api/auth-login'),

  loginStaff: (login_code: string, pin: string) =>
    apiRequest<{ ok: boolean; session: AuthSession; token: string }>('/api/auth-login', {
      method: 'POST',
      body: JSON.stringify({ action: 'login', login_code, pin }),
    }),

  logoutStaff: () =>
    apiRequest<{ ok: boolean }>('/api/auth-login', {
      method: 'POST',
      body: JSON.stringify({ action: 'logout' }),
    }),

  citizenSession: (phone: string, otp?: string) =>
    apiRequest<{
      ok: boolean;
      phoneE164: string;
      phoneMasked: string;
      receipts: CitizenReceipt[];
    }>('/api/citizen-session', {
      method: 'POST',
      body: JSON.stringify({ phone, otp }),
    }),

  bhashiniVoice: (audioBase64: string, sourceLanguage: string, audioMimeType?: string) =>
    apiRequest<{
      ok: boolean;
      nativeTranscript: string;
      englishTranslation: string;
      provider: 'bhashini_live' | 'gemini_fallback';
    }>('/api/bhashini-pipeline', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'voice_complaint',
        audioBase64,
        audioMimeType: audioMimeType || 'audio/wav',
        sourceLanguage,
      }),
    }),

  bhashiniIvrTts: (englishPrompt: string, targetLanguage: string) =>
    apiRequest<{
      ok: boolean;
      localizedText: string;
      audioBase64: string | null;
      provider: string;
    }>('/api/bhashini-pipeline', {
      method: 'POST',
      body: JSON.stringify({ mode: 'ivr_tts', englishPrompt, targetLanguage }),
    }),

  submitComplaint: (payload: {
    phone: string;
    complaintText: string;
    translatedText?: string;
    nlpProvider?: CitizenReceipt['nlp_provider'];
    language: string;
    channel: CitizenReceipt['channel'];
    wardId?: string;
    lat?: number;
    lon?: number;
    poleIdOverride?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      receipt: CitizenReceipt;
      workOrder: WorkOrder;
      pole: Pole;
      clusteredIntoExistingWo: boolean;
      feederOutageDetected: boolean;
      matchedBy: string;
      sms: { provider: string; deliveryStatus: string; detail?: string };
    }>('/api/submit-complaint', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  citizenConfirm: (payload: {
    receiptToken: string;
    phone: string;
    verdict: 'FIXED' | 'STILL_DARK';
    source: 'APP' | 'SMS_SIM' | 'IVR_SIM';
  }) =>
    apiRequest<{ ok: boolean; receipt: CitizenReceipt; workOrder: WorkOrder }>(
      '/api/citizen-confirm',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  contractorQueue: () =>
    apiRequest<{
      ok: boolean;
      contractor: AuthSession;
      workOrders: WorkOrder[];
      poles: Pole[];
      proofs: RepairProof[];
      escrowBatches: EscrowBatch[];
    }>('/api/contractor-queue'),

  getUploadUrl: (woId: string) =>
    apiRequest<{
      ok: boolean;
      signedUrl: string;
      token: string;
      imagePath: string;
      publicUrl: string;
      captureNonce: string;
    }>('/api/get-upload-url', {
      method: 'POST',
      body: JSON.stringify({ woId }),
    }),

  verifyRepair: (payload: {
    woId: string;
    imagePath: string;
    imageUrl: string;
    fallbackImageBase64?: string;
    imageDhash: string;
    uploadLat: number;
    uploadLon: number;
    facesBlurredCount: number;
    captureNonce: string;
    captureStage: CaptureStage;
    clientPhotometric: {
      meanLuminance: number;
      brightSpotRatio: number;
      skyDaytimeScore: number;
    };
    spoofSimulate?: {
      forceScreenReplay?: boolean;
      forceFoliageObscured?: boolean;
      forceVelocityTest?: boolean;
    };
  }) =>
    apiRequest<{
      ok: boolean;
      proof: RepairProof;
      workOrder: WorkOrder;
      decision: 'PASS' | 'JE_REVIEW' | 'FRAUD_REJECT';
      aiScore: number;
      summary: string;
      aiProvider: string;
    }>('/api/verify-repair', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  govSnapshot: () =>
    apiRequest<{
      ok: boolean;
      govUser: AuthSession;
      tables: {
        poles: Pole[];
        work_orders: WorkOrder[];
        citizen_receipts: CitizenReceipt[];
        citizen_contacts: Array<{ receipt_token: string; phone_masked: string; created_at: string }>;
        repair_proofs: RepairProof[];
        escrow_batches: EscrowBatch[];
        spot_audits: SpotAudit[];
        sms_logs: SMSLog[];
        audit_events: AuditEvent[];
      };
    }>('/api/gov-db-snapshot'),

  jeAction: (payload: {
    action: 'APPROVE_PROOF' | 'REJECT_PROOF' | 'RESOLVE_REOPEN' | 'SUBMIT_LQAS_AUDIT';
    woId?: string;
    batchId?: string;
    verdict?: 'VERIFIED_LIT' | 'STILL_DARK';
    notes?: string;
  }) =>
    apiRequest<{ ok: boolean }>('/api/je-action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  simAdvanceTime: (targetDay: 4 | 7 | 14) =>
    apiRequest<{
      ok: boolean;
      targetDay: number;
      remindersSent: number;
      movedToConditional: number;
      releasedPayouts: number;
    }>('/api/sim-advance-time', {
      method: 'POST',
      body: JSON.stringify({ targetDay }),
    }),
};
