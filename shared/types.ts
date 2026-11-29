export type UserRole = 'CITIZEN' | 'CONTRACTOR' | 'JE' | 'COMMISSIONER';

export type ContractMode = 'AMC_ESCROW' | 'ESCO_SLNP';

export type WorkOrderStatus =
  | 'ASSIGNED_WORK_ORDER'
  | 'FEEDER_DISCOM_CHECK'
  | 'DAY_REPAIR_LOGGED'
  | 'AI_AUDIT_PENDING'
  | 'FRAUD_HOLD'
  | 'JE_REVIEW_QUEUE'
  | 'PENDING_CITIZEN_CONFIRM'
  | 'CLOSED_VERIFIED'
  | 'REOPENED_ESCALATED'
  | 'CONDITIONAL_ESCROW_BATCH'
  | 'PAYOUT_ELIGIBLE'
  | 'BATCH_FROZEN_100PCT_AUDIT';

export type CitizenVerdict = 'PENDING' | 'FIXED' | 'STILL_DARK' | 'SILENT';

export type RoutingDecision = 'PASS' | 'JE_REVIEW' | 'FRAUD_REJECT';

export type CaptureStage = 'NIGHT_PROOF' | 'DAY_REPAIR';

export interface Pole {
  pole_id: string;
  ward_id: string;
  ward_name: string;
  city: string;
  stencil_code: string;
  feeder_id: string;
  lat: number;
  lon: number;
  landmark_names: string[];
  contract_mode: ContractMode;
  assigned_contractor_id: string;
  status: 'LIT' | 'FAULT_REPORTED' | 'REPAIR_IN_PROGRESS' | 'FEEDER_OUTAGE';
}

export interface WorkOrder {
  wo_id: string;
  pole_id: string;
  contractor_id: string;
  status: WorkOrderStatus;
  complaint_count: number;
  feeder_flag: boolean;
  day_repair_logged: boolean;
  payout_inr: number;
  escrow_batch_id: string | null;
  sim_days_elapsed: number;
  sla_deadline: string;
  confirm_window_ends_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CitizenReceipt {
  receipt_token: string;
  wo_id: string;
  pole_id: string;
  channel: 'APP' | 'SMS' | 'IVR' | 'WARD_DESK' | 'TABLET';
  language: string;
  raw_complaint: string;
  translated_complaint: string;
  nlp_provider: 'bhashini_live' | 'gemini_fallback' | 'local_gazetteer';
  phone_masked: string;
  citizen_verdict: CitizenVerdict;
  day4_reminder_sent: boolean;
  created_at: string;
  updated_at: string;
}

export interface AIBreakdown {
  is_nighttime: boolean;
  night_confidence: number;
  light_is_on: boolean;
  bloom_confidence: number;
  detected_pole_text: string;
  ocr_match_score: number;
  suspected_screen_replay: boolean;
  foliage_or_glare_obscured: boolean;
  gps_distance_m: number;
  duplicate_phash_hit: boolean;
  travel_velocity_kmh: number;
  velocity_anomaly: boolean;
  reasoning: string;
}

export interface RepairProof {
  proof_id: string;
  wo_id: string;
  contractor_id: string;
  image_path: string;
  image_url: string;
  image_dhash: string;
  upload_lat: number;
  upload_lon: number;
  gps_distance_m: number;
  travel_velocity_kmh: number;
  ai_score: number;
  ai_provider: 'gemini_live' | 'photometric_fallback';
  ai_breakdown: AIBreakdown;
  routing_decision: RoutingDecision;
  faces_blurred_count: number;
  capture_stage: CaptureStage;
  created_at: string;
}

export interface EscrowBatch {
  batch_id: string;
  contractor_id: string;
  ward_id: string;
  status: 'OPEN' | 'CONDITIONAL_14D' | 'SPOT_CHECKING' | 'RELEASED' | 'FROZEN_100PCT_AUDIT';
  total_inr: number;
  ticket_count: number;
  sample_required: number;
  sample_checked: number;
  sample_failed: number;
  created_at: string;
  updated_at: string;
}

export interface SpotAudit {
  audit_id: string;
  batch_id: string;
  wo_id: string;
  supervisor_id: string;
  verdict: 'VERIFIED_LIT' | 'STILL_DARK';
  notes: string;
  audited_at: string;
}

export interface SMSLog {
  sms_id: string;
  receipt_token: string | null;
  direction: 'OUTBOUND' | 'INBOUND';
  phone_masked: string;
  message_body: string;
  provider: 'TEXTBEE' | 'SIMULATOR';
  delivery_status: string;
  created_at: string;
}

export interface AuditEvent {
  event_id: number;
  actor_role: UserRole | 'SYSTEM' | 'AI';
  actor_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  diff_json: Record<string, unknown>;
  created_at: string;
}

export interface AuthSession {
  account_id: string;
  role: 'CONTRACTOR' | 'JE' | 'COMMISSIONER';
  display_name: string;
  login_code: string;
  assigned_ward: string;
}
