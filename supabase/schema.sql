-- Roshni Raseed (RepairReceipt AI) — Complete Idempotent Supabase Schema
-- Paste this entire file into Supabase SQL Editor and click RUN.

-- 1. Core Tables
CREATE TABLE IF NOT EXISTS public.poles (
  pole_id TEXT PRIMARY KEY,
  ward_id TEXT NOT NULL,
  ward_name TEXT NOT NULL,
  city TEXT NOT NULL,
  stencil_code TEXT NOT NULL,
  feeder_id TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  landmark_names TEXT[] NOT NULL DEFAULT '{}',
  contract_mode TEXT NOT NULL CHECK (contract_mode IN ('AMC_ESCROW', 'ESCO_SLNP')),
  assigned_contractor_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LIT' CHECK (status IN ('LIT', 'FAULT_REPORTED', 'REPAIR_IN_PROGRESS', 'FEEDER_OUTAGE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.staff_accounts (
  account_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('CONTRACTOR', 'JE', 'COMMISSIONER')),
  display_name TEXT NOT NULL,
  login_code TEXT UNIQUE NOT NULL,
  pin_hash TEXT NOT NULL,
  assigned_ward TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.escrow_batches (
  batch_id TEXT PRIMARY KEY,
  contractor_id TEXT NOT NULL,
  ward_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONDITIONAL_14D', 'SPOT_CHECKING', 'RELEASED', 'FROZEN_100PCT_AUDIT')),
  total_inr INTEGER NOT NULL DEFAULT 0,
  ticket_count INTEGER NOT NULL DEFAULT 0,
  sample_required INTEGER NOT NULL DEFAULT 1,
  sample_checked INTEGER NOT NULL DEFAULT 0,
  sample_failed INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.work_orders (
  wo_id TEXT PRIMARY KEY,
  pole_id TEXT NOT NULL REFERENCES public.poles(pole_id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ASSIGNED_WORK_ORDER' CHECK (
    status IN (
      'ASSIGNED_WORK_ORDER',
      'FEEDER_DISCOM_CHECK',
      'DAY_REPAIR_LOGGED',
      'AI_AUDIT_PENDING',
      'FRAUD_HOLD',
      'JE_REVIEW_QUEUE',
      'PENDING_CITIZEN_CONFIRM',
      'CLOSED_VERIFIED',
      'REOPENED_ESCALATED',
      'CONDITIONAL_ESCROW_BATCH',
      'PAYOUT_ELIGIBLE',
      'BATCH_FROZEN_100PCT_AUDIT'
    )
  ),
  complaint_count INTEGER NOT NULL DEFAULT 1,
  feeder_flag BOOLEAN NOT NULL DEFAULT FALSE,
  day_repair_logged BOOLEAN NOT NULL DEFAULT FALSE,
  payout_inr INTEGER NOT NULL DEFAULT 1200,
  escrow_batch_id TEXT REFERENCES public.escrow_batches(batch_id) ON DELETE SET NULL,
  sim_days_elapsed INTEGER NOT NULL DEFAULT 0,
  sla_deadline TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
  confirm_window_ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.citizen_receipts (
  receipt_token TEXT PRIMARY KEY,
  wo_id TEXT NOT NULL REFERENCES public.work_orders(wo_id) ON DELETE CASCADE,
  pole_id TEXT NOT NULL REFERENCES public.poles(pole_id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'APP' CHECK (channel IN ('APP', 'SMS', 'IVR', 'WARD_DESK', 'TABLET')),
  language TEXT NOT NULL DEFAULT 'hi',
  raw_complaint TEXT NOT NULL,
  translated_complaint TEXT NOT NULL,
  nlp_provider TEXT NOT NULL DEFAULT 'local_gazetteer' CHECK (nlp_provider IN ('bhashini_live', 'gemini_fallback', 'local_gazetteer')),
  phone_masked TEXT NOT NULL,
  citizen_verdict TEXT NOT NULL DEFAULT 'PENDING' CHECK (citizen_verdict IN ('PENDING', 'FIXED', 'STILL_DARK', 'SILENT')),
  day4_reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Separate PII table: LOCKED from anon & contractors via RLS
CREATE TABLE IF NOT EXISTS public.citizen_contacts (
  receipt_token TEXT PRIMARY KEY REFERENCES public.citizen_receipts(receipt_token) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.repair_proofs (
  proof_id TEXT PRIMARY KEY,
  wo_id TEXT NOT NULL REFERENCES public.work_orders(wo_id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL,
  image_path TEXT NOT NULL,
  image_url TEXT NOT NULL,
  image_dhash TEXT NOT NULL,
  upload_lat DOUBLE PRECISION NOT NULL,
  upload_lon DOUBLE PRECISION NOT NULL,
  gps_distance_m DOUBLE PRECISION NOT NULL,
  travel_velocity_kmh DOUBLE PRECISION NOT NULL DEFAULT 0,
  ai_score DOUBLE PRECISION NOT NULL,
  ai_provider TEXT NOT NULL DEFAULT 'gemini_live' CHECK (ai_provider IN ('gemini_live', 'photometric_fallback')),
  ai_breakdown JSONB NOT NULL,
  routing_decision TEXT NOT NULL CHECK (routing_decision IN ('PASS', 'JE_REVIEW', 'FRAUD_REJECT')),
  faces_blurred_count INTEGER NOT NULL DEFAULT 0,
  capture_stage TEXT NOT NULL DEFAULT 'NIGHT_PROOF' CHECK (capture_stage IN ('NIGHT_PROOF', 'DAY_REPAIR')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.spot_audits (
  audit_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES public.escrow_batches(batch_id) ON DELETE CASCADE,
  wo_id TEXT NOT NULL REFERENCES public.work_orders(wo_id) ON DELETE CASCADE,
  supervisor_id TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('VERIFIED_LIT', 'STILL_DARK')),
  notes TEXT NOT NULL DEFAULT '',
  audited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sms_logs (
  sms_id TEXT PRIMARY KEY,
  receipt_token TEXT REFERENCES public.citizen_receipts(receipt_token) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  phone_masked TEXT NOT NULL,
  message_body TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('TEXTBEE', 'SIMULATOR')),
  delivery_status TEXT NOT NULL DEFAULT 'SENT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_events (
  event_id BIGSERIAL PRIMARY KEY,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  diff_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_work_orders_pole ON public.work_orders(pole_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_contractor ON public.work_orders(contractor_id);
CREATE INDEX IF NOT EXISTS idx_receipts_wo ON public.citizen_receipts(wo_id);
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON public.citizen_contacts(phone_e164);
CREATE INDEX IF NOT EXISTS idx_proofs_dhash ON public.repair_proofs(image_dhash);
CREATE INDEX IF NOT EXISTS idx_audit_events_created ON public.audit_events(created_at DESC);

-- 2. Row Level Security (RLS)
ALTER TABLE public.poles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escrow_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spot_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

-- Operational non-PII tables allow public SELECT for Realtime live UI updates;
-- All writes go strictly through authenticated Netlify Functions using service_role.
DROP POLICY IF EXISTS "public_read_poles" ON public.poles;
CREATE POLICY "public_read_poles" ON public.poles FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_escrow_batches" ON public.escrow_batches;
CREATE POLICY "public_read_escrow_batches" ON public.escrow_batches FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_work_orders" ON public.work_orders;
CREATE POLICY "public_read_work_orders" ON public.work_orders FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_citizen_receipts" ON public.citizen_receipts;
CREATE POLICY "public_read_citizen_receipts" ON public.citizen_receipts FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_repair_proofs" ON public.repair_proofs;
CREATE POLICY "public_read_repair_proofs" ON public.repair_proofs FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_spot_audits" ON public.spot_audits;
CREATE POLICY "public_read_spot_audits" ON public.spot_audits FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_sms_logs" ON public.sms_logs;
CREATE POLICY "public_read_sms_logs" ON public.sms_logs FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_audit_events" ON public.audit_events;
CREATE POLICY "public_read_audit_events" ON public.audit_events FOR SELECT TO anon, authenticated USING (true);

-- Notice: citizen_contacts and staff_accounts have NO anon SELECT policies!
-- Only service_role (Netlify Functions) can read raw citizen phone numbers or staff PIN hashes.

-- 3. Storage Bucket for Face-Blurred Repair Photos
INSERT INTO storage.buckets (id, name, public)
VALUES ('repair-proofs', 'repair-proofs', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "public_read_repair_proof_images" ON storage.objects;
CREATE POLICY "public_read_repair_proof_images"
ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'repair-proofs');

-- 4. Enable Supabase Realtime Publication
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'poles',
    'work_orders',
    'citizen_receipts',
    'repair_proofs',
    'escrow_batches',
    'spot_audits',
    'sms_logs',
    'audit_events'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- 5. Seed Pilot GIS Poles (Patna Ward 12 & Visakhapatnam Ward 4)
INSERT INTO public.poles (pole_id, ward_id, ward_name, city, stencil_code, feeder_id, lat, lon, landmark_names, contract_mode, assigned_contractor_id, status)
VALUES
  ('PAT-W12-P014', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-14', 'FEEDER-PAT-A', 25.609300, 85.137600, ARRAY['Sharma Kirana Store', 'Sharma Store', 'शर्मा किराना स्टोर', 'शर्मा स्टोर', 'Boring Road Crossing'], 'AMC_ESCROW', 'CON-01', 'LIT'),
  ('PAT-W12-P015', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-15', 'FEEDER-PAT-A', 25.609470, 85.137620, ARRAY['Sai Mandir Gate', 'साईं मंदिर गेट', 'Pani Tanki Lane'], 'AMC_ESCROW', 'CON-01', 'LIT'),
  ('PAT-W12-P016', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-16', 'FEEDER-PAT-A', 25.609660, 85.137640, ARRAY['Metro Pillar 42', 'मेट्रो पिलर 42', 'Alankar Chowk'], 'AMC_ESCROW', 'CON-01', 'LIT'),
  ('PAT-W12-P017', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-17', 'FEEDER-PAT-A', 25.609860, 85.137660, ARRAY['Canal Road Turn', 'नहर रोड मोड़', 'Rajendra Library'], 'AMC_ESCROW', 'CON-01', 'LIT'),
  ('PAT-W12-P018', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-18', 'FEEDER-PAT-B', 25.609100, 85.138100, ARRAY['Girls High School', 'गर्ल्स हाई स्कूल', 'Kasturba Lane'], 'ESCO_SLNP', 'CON-02', 'LIT'),
  ('PAT-W12-P019', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-19', 'FEEDER-PAT-B', 25.608900, 85.138450, ARRAY['Janata Medical Hall', 'जनता मेडिकल', 'Hospital Gate'], 'ESCO_SLNP', 'CON-02', 'LIT'),
  ('PAT-W12-P020', 'PAT-W12', 'Ward 12 — Boring Road', 'Patna', 'P-20', 'FEEDER-PAT-B', 25.608720, 85.138800, ARRAY['Patel Nagar Bus Stop', 'पटेल नगर बस स्टॉप', 'Gandhi Park'], 'ESCO_SLNP', 'CON-02', 'LIT'),
  ('VIZ-W04-P001', 'VIZ-W04', 'Ward 4 — Dwaraka Nagar', 'Visakhapatnam', 'P-01', 'FEEDER-VIZ-A', 17.723100, 83.301200, ARRAY['Dwaraka Bus Complex', 'RTC Gate', 'द्वारका नगर'], 'ESCO_SLNP', 'CON-02', 'LIT'),
  ('VIZ-W04-P002', 'VIZ-W04', 'Ward 4 — Dwaraka Nagar', 'Visakhapatnam', 'P-02', 'FEEDER-VIZ-A', 17.723290, 83.301230, ARRAY['Diamond Park', 'डायमंड पार्क', 'Seethaiah Colony'], 'ESCO_SLNP', 'CON-02', 'LIT'),
  ('VIZ-W04-P003', 'VIZ-W04', 'Ward 4 — Dwaraka Nagar', 'Visakhapatnam', 'P-03', 'FEEDER-VIZ-A', 17.723500, 83.301260, ARRAY['MVP Double Road', 'SBI Corner', 'एमवीपी रोड'], 'ESCO_SLNP', 'CON-02', 'LIT')
ON CONFLICT (pole_id) DO NOTHING;

-- 6. Seed Demo Staff Accounts (PINs: CON-01=1111, CON-02=2222, JE-PAT-12=3333, COMM-PAT=4444)
-- Generated with bcryptjs (10 rounds)
INSERT INTO public.staff_accounts (account_id, role, display_name, login_code, pin_hash, assigned_ward)
VALUES
  ('CON-01', 'CONTRACTOR', 'Surya Electricals O&M (AMC)', 'CON-01', '$2a$10$j4k0puv8RES.8o2xlPfJSuYJWJawA7cqYmRKwHqO5rcWxV4SB1jFm', 'PAT-W12'),
  ('CON-02', 'CONTRACTOR', 'EESL Partner Field Unit (SLNP)', 'CON-02', '$2a$10$sHa7zmjrdqWMmSNDokyAfO4PeN20Bzsb7QLmQbbXUhP3RdOc5wHM.', 'ALL'),
  ('JE-PAT-12', 'JE', 'R. K. Verma (Junior Engineer)', 'JE-PAT-12', '$2a$10$GoWaQAb3gqqBEdF.48svju2aMnays3szhinUVx6iwVJnRfFyp6oN.', 'PAT-W12'),
  ('COMM-PAT', 'COMMISSIONER', 'Municipal Commissioner Desk', 'COMM-PAT', '$2a$10$GGBoxemlB9KJJjGf.R1TJO9nz0UcFRZt7IsBC5NK4ACNyeicok.Mi', 'ALL')
ON CONFLICT (account_id) DO NOTHING;
