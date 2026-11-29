import type { CaptureStage, Pole } from '../../../shared/types';

export interface GeminiVisionVerdict {
  is_nighttime: boolean;
  night_confidence: number;
  light_is_on: boolean;
  bloom_confidence: number;
  detected_pole_text: string;
  ocr_match_score: number;
  suspected_screen_replay: boolean;
  foliage_or_glare_obscured: boolean;
  reasoning: string;
}

export interface GeminiLandmarkVerdict {
  translated_english: string;
  extracted_landmark: string;
  spoken_pole_hint: string;
}

const ENV_GEMINI_MODEL = (process.env.GEMINI_MODEL || '').trim();
const FAST_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-4-hydrogen',
  'gemini-flash-latest',
];

export function getActiveGeminiModelName(): string {
  if (ENV_GEMINI_MODEL && ENV_GEMINI_MODEL !== 'gemini-flash-latest') {
    return ENV_GEMINI_MODEL;
  }
  return FAST_FALLBACK_MODELS[0];
}

function getCandidateModels(): string[] {
  if (ENV_GEMINI_MODEL && ENV_GEMINI_MODEL !== 'gemini-flash-latest') {
    return Array.from(new Set([ENV_GEMINI_MODEL, ...FAST_FALLBACK_MODELS]));
  }
  return FAST_FALLBACK_MODELS;
}

function getCleanGeminiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key.startsWith('PASTE_') || key.startsWith('YOUR_')) return '';
  return key;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getCleanGeminiKey());
}

function buildModelPayload(
  payload: Record<string, unknown>,
  model: string,
  includeLowLatencyTuning: boolean
): Record<string, unknown> {
  const baseGenConfig =
    payload.generationConfig && typeof payload.generationConfig === 'object'
      ? { ...(payload.generationConfig as Record<string, unknown>) }
      : {};

  if (!includeLowLatencyTuning) {
    if (model.includes('3.5') || model.includes('4-')) {
      delete baseGenConfig.temperature;
    }
    return { ...payload, generationConfig: baseGenConfig };
  }

  if (model.includes('3.5') || model.includes('4-')) {
    delete baseGenConfig.temperature;
  }

  if (/gemini-2\.5|flash-latest/.test(model)) {
    baseGenConfig.thinkingConfig = { thinkingBudget: 0 };
  } else if (/gemini-3\.(1|5)/.test(model)) {
    baseGenConfig.thinkingConfig = { thinkingLevel: 'minimal' };
  } else if (/gemini-4/.test(model)) {
    baseGenConfig.thinkingConfig = { thinkingLevel: 'low' };
  }

  return { ...payload, generationConfig: baseGenConfig };
}

function parseGeminiJsonCandidate<T>(data: {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
}): T {
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const rawText =
    parts.find((p) => !p.thought && typeof p.text === 'string' && p.text.trim())?.text ??
    parts.find((p) => typeof p.text === 'string' && p.text.trim())?.text;

  if (!rawText) {
    throw new Error('Gemini returned empty candidate text.');
  }

  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(cleaned) as T;
}

async function fetchGeminiWithTimeout(
  url: string,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiJson<T>(payload: Record<string, unknown>): Promise<T> {
  const apiKey = getCleanGeminiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured or still contains placeholder text.');
  }

  const modelsToTry = getCandidateModels();
  const overallDeadline = Date.now() + 19000;
  let lastError = 'Gemini request failed';

  for (const model of modelsToTry) {
    const remainingMs = overallDeadline - Date.now();
    if (remainingMs < 1500) {
      lastError = 'Gemini latency budget exceeded (19s).';
      break;
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (const includeTuning of [true, false]) {
      const attemptRemainingMs = overallDeadline - Date.now();
      if (attemptRemainingMs < 1500) break;
      const timeoutMs = Math.min(8500, attemptRemainingMs);

      let res: Response;
      try {
        res = await fetchGeminiWithTimeout(
          url,
          buildModelPayload(payload, model, includeTuning),
          timeoutMs
        );
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        lastError = isAbort
          ? `Model ${model} timed out after ${timeoutMs}ms`
          : err instanceof Error
          ? err.message
          : 'Gemini network error';
        break;
      }

      if (res.status === 404 || res.status === 429 || res.status === 503) {
        lastError = `Model ${model} returned HTTP ${res.status}`;
        break;
      }

      if (!res.ok) {
        const errText = await res.text();
        if (
          res.status === 400 &&
          includeTuning &&
          /thinking|temperature|Unknown name/i.test(errText)
        ) {
          lastError = `Retrying ${model} without optional tuning`;
          continue;
        }
        throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 220)}`);
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
      };
      return parseGeminiJsonCandidate<T>(data);
    }
  }

  throw new Error(lastError);
}

export async function analyzeStreetlightWithGemini(params: {
  imageBase64Jpeg: string;
  candidatePoles: Pole[];
  targetPole: Pole;
  captureStage: CaptureStage;
}): Promise<GeminiVisionVerdict> {
  const candidatesText = params.candidatePoles
    .map((p) => `${p.stencil_code} (${p.pole_id} at ${p.landmark_names[0] || p.ward_name})`)
    .join('; ');

  const prompt = `You are auditing a municipal streetlight repair proof photo in India.
Target Pole: ${params.targetPole.stencil_code} (${params.targetPole.pole_id}).
Nearby GIS Pole Candidates: ${candidatesText}.
Submission Stage: ${params.captureStage}.

Inspect the image carefully and evaluate:
1. is_nighttime: true ONLY if the ambient sky/road scene is genuinely dusk/nighttime (false if bright daytime/sunlit sky).
2. night_confidence: 0.0 to 1.0 confidence in your day vs night classification.
3. light_is_on: true if a streetlight luminaire is visibly illuminated (or if captureStage is DAY_REPAIR, true only if physical fixture work is visibly complete, while noting is_nighttime=false).
4. bloom_confidence: 0.0 to 1.0 confidence on whether the lamp head is lit/dark.
5. detected_pole_text: any pole ID / stencil code / QR label text visible (empty string if none).
6. ocr_match_score: 0.0 to 1.0 how strongly detected text matches target pole ${params.targetPole.stencil_code} (0.65 if pole structure is clear but stencil obscured/not visible in dark; 0.1 if a clearly different pole number is shown).
7. suspected_screen_replay: true if this looks like a photo taken of a phone/laptop/TV monitor (pixels, moire, bezels).
8. foliage_or_glare_obscured: true if tree branches, rain, or glare partially obscure the lamp or stencil so a human Junior Engineer should review it.
9. reasoning: concise 1-sentence explanation.`;

  return callGeminiJson<GeminiVisionVerdict>({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: 'image/jpeg',
              data: params.imageBase64Jpeg.replace(/^data:image\/[^;]+;base64,/, ''),
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          is_nighttime: { type: 'BOOLEAN' },
          night_confidence: { type: 'NUMBER' },
          light_is_on: { type: 'BOOLEAN' },
          bloom_confidence: { type: 'NUMBER' },
          detected_pole_text: { type: 'STRING' },
          ocr_match_score: { type: 'NUMBER' },
          suspected_screen_replay: { type: 'BOOLEAN' },
          foliage_or_glare_obscured: { type: 'BOOLEAN' },
          reasoning: { type: 'STRING' },
        },
        required: [
          'is_nighttime',
          'night_confidence',
          'light_is_on',
          'bloom_confidence',
          'detected_pole_text',
          'ocr_match_score',
          'suspected_screen_replay',
          'foliage_or_glare_obscured',
          'reasoning',
        ],
      },
    },
  });
}

export interface GeminiAudioTranscript {
  native_transcript: string;
  english_translation: string;
}

export async function transcribeAudioComplaintWithGemini(params: {
  audioBase64Wav: string;
  sourceLanguage: string;
  mimeType?: string;
}): Promise<GeminiAudioTranscript> {
  const cleanB64 = params.audioBase64Wav.replace(/^data:audio\/[^;]+;base64,/, '');
  const cleanMime = (params.mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  const prompt = `Listen to this spoken Indian municipal streetlight complaint (hint language: ${params.sourceLanguage}).
Return JSON with:
1. native_transcript: accurate verbatim transcript of what was spoken (in Devanagari/regional script or Roman/English as spoken).
2. english_translation: clear English translation preserving shop/temple/road landmark names and pole numbers.`;

  return callGeminiJson<GeminiAudioTranscript>({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: cleanMime,
              data: cleanB64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          native_transcript: { type: 'STRING' },
          english_translation: { type: 'STRING' },
        },
        required: ['native_transcript', 'english_translation'],
      },
    },
  });
}

export async function extractLandmarkWithGemini(params: {
  complaintText: string;
  wardPoles: Pole[];
}): Promise<GeminiLandmarkVerdict> {
  const gazetteerHints = params.wardPoles
    .map((p) => `${p.stencil_code}: ${p.landmark_names.join(', ')}`)
    .join('\n');

  const prompt = `Normalize this Indian municipal streetlight complaint (could be Hindi, Hinglish, or regional language) and extract the landmark/pole hint.
Complaint: "${params.complaintText}"
Known Ward Landmarks:
${gazetteerHints}

Return JSON with translated_english, extracted_landmark (best matching shop/temple/road name), and spoken_pole_hint (e.g. "P-14" if a pole number is mentioned, else "").`;

  return callGeminiJson<GeminiLandmarkVerdict>({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          translated_english: { type: 'STRING' },
          extracted_landmark: { type: 'STRING' },
          spoken_pole_hint: { type: 'STRING' },
        },
        required: ['translated_english', 'extracted_landmark', 'spoken_pole_hint'],
      },
    },
  });
}
