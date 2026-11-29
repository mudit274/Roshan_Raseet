# How to Deploy Roshni Raseed to Netlify (100% Free)

## Step 1: Set Up Supabase (Free Database, Photo Storage & Live Realtime)
1. Go to [supabase.com](https://supabase.com) and create a new **Free** project.
2. Open **SQL Editor** → paste the entire contents of `supabase/schema.sql` → click **Run**.
   - This creates all 10 tables, privacy RLS rules, the `repair-proofs` storage bucket, Supabase Realtime publication, 10 GIS poles (Patna Ward 12 & Visakhapatnam Ward 4), and 4 demo staff logins.
3. Go to **Project Settings → API** and copy:
   - `Project URL` → `VITE_SUPABASE_URL`
   - `anon public` key → `VITE_SUPABASE_ANON_KEY`
   - `service_role` secret key → `SUPABASE_SERVICE_ROLE_KEY`

## Step 2: Get Your Free Gemini AI Key
1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (no credit card required).
2. Click **Create API key** → copy into `GEMINI_API_KEY`.

## Step 3: Optional Free Keys (Recommended for Full Live Demo)
- **Bhashini (Live Indic Voice + IVR TTS):** Register free at `https://bhashini.gov.in/ulca/user/register` → Profile → Generate API Key → set `BHASHINI_USER_ID` and `BHASHINI_ULCA_API_KEY`.
- **TextBee (Real 2-Way SMS via your Android phone SIM):**
  1. Sign up free at `https://textbee.dev` and install the Android app on a phone with an Indian SMS pack.
  2. Set `TEXTBEE_API_KEY` and `TEXTBEE_DEVICE_ID` on Netlify.
  3. In TextBee's Webhook settings, set incoming SMS webhook URL to:
     `https://YOUR-SITE.netlify.app/.netlify/functions/sms-webhook`
     *(If `TEXTBEE_WEBHOOK_SECRET` is set, add `?secret=YOUR_SECRET` to that URL.)*

## Step 4: Upload to Netlify
### Option A (Best — GitHub Auto-Deploy):
1. Push the `roshni-raseed` folder to a GitHub repository (do **not** commit `.env`).
2. In [app.netlify.com](https://app.netlify.com), click **Add new site → Import an existing project** → choose your GitHub repo.
3. Netlify reads `netlify.toml` automatically:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Functions directory:** `netlify/functions`
4. Open **Site configuration → Environment variables** and add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `JWT_SECRET` *(any random 32+ character string)*
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` = `gemini-flash-latest`
   - *(Optional)* `BHASHINI_USER_ID`, `BHASHINI_ULCA_API_KEY`, `TEXTBEE_API_KEY`, `TEXTBEE_DEVICE_ID`, `TEXTBEE_WEBHOOK_SECRET`
5. Click **Trigger deploy → Deploy site**.

### Option B (Netlify CLI Direct Upload):
> Note: Do **not** drag-and-drop only the `dist/` folder in Netlify UI, because drag-and-drop skips `netlify/functions/`! Use GitHub import (Option A) or Netlify CLI (`npx netlify-cli deploy --prod --build`) so both the React frontend and all 12 serverless functions deploy together.

## Demo Login Credentials (Seeded by `supabase/schema.sql`)
- **Citizen:** Any 10-digit mobile number (e.g. `9876543210`) — no password needed!
- **Contractor (AMC):** `CON-01` / PIN `1111`
- **Contractor (SLNP):** `CON-02` / PIN `2222`
- **Junior Engineer:** `JE-PAT-12` / PIN `3333`
- **Commissioner:** `COMM-PAT` / PIN `4444`
