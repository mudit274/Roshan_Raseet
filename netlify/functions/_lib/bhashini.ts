const ULCA_CONFIG_URL =
  'https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline';
const DEFAULT_DHRUVA_URL = 'https://dhruva-api.bhashini.gov.in/services/inference/pipeline';
const UNIVERSAL_PIPELINE_ID = '64392f96daac500b55c543cd';

interface CachedPipelineConfig {
  callbackUrl: string;
  authHeaderName: string;
  authHeaderValue: string;
  serviceIds: Record<string, string>;
  expiresAt: number;
}

const configCache = new Map<string, CachedPipelineConfig>();

export function isBhashiniConfigured(): boolean {
  return Boolean(process.env.BHASHINI_USER_ID && process.env.BHASHINI_ULCA_API_KEY);
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 9000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getPipelineConfig(
  cacheKey: string,
  pipelineTasks: Array<Record<string, unknown>>
): Promise<CachedPipelineConfig> {
  const hit = configCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit;
  }

  const userID = process.env.BHASHINI_USER_ID;
  const ulcaApiKey = process.env.BHASHINI_ULCA_API_KEY;
  if (!userID || !ulcaApiKey) {
    throw new Error('Bhashini credentials not configured.');
  }

  const res = await fetchWithTimeout(ULCA_CONFIG_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      userID,
      ulcaApiKey,
    },
    body: JSON.stringify({
      pipelineTasks,
      pipelineRequestConfig: { pipelineId: UNIVERSAL_PIPELINE_ID },
    }),
  });

  if (!res.ok) {
    throw new Error(`ULCA config HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    pipelineInferenceAPIEndPoint?: {
      callbackUrl?: string;
      inferenceApiKey?: { name?: string; value?: string };
    };
    pipelineResponseConfig?: Array<{
      taskType: string;
      config?: Array<{ serviceId?: string }>;
    }>;
  };

  const callbackUrl = data.pipelineInferenceAPIEndPoint?.callbackUrl || DEFAULT_DHRUVA_URL;
  const authHeaderName =
    data.pipelineInferenceAPIEndPoint?.inferenceApiKey?.name || 'Authorization';
  const authHeaderValue =
    data.pipelineInferenceAPIEndPoint?.inferenceApiKey?.value || '';

  if (!authHeaderValue) {
    throw new Error('ULCA config did not return an inferenceApiKey.');
  }

  const serviceIds: Record<string, string> = {};
  for (const item of data.pipelineResponseConfig ?? []) {
    const sid = item.config?.[0]?.serviceId;
    if (sid) serviceIds[item.taskType] = sid;
  }

  const entry: CachedPipelineConfig = {
    callbackUrl,
    authHeaderName,
    authHeaderValue,
    serviceIds,
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
  };
  configCache.set(cacheKey, entry);
  return entry;
}

export async function runBhashiniAsrTranslate(params: {
  audioBase64: string;
  sourceLanguage: string;
  targetLanguage?: string;
}): Promise<{
  nativeTranscript: string;
  englishTranslation: string;
  provider: 'bhashini_live';
}> {
  const src = params.sourceLanguage || 'hi';
  const tgt = params.targetLanguage || 'en';
  const stripPrefix = params.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');

  const tasks: Array<Record<string, unknown>> =
    src === tgt
      ? [{ taskType: 'asr', config: { language: { sourceLanguage: src } } }]
      : [
          { taskType: 'asr', config: { language: { sourceLanguage: src } } },
          {
            taskType: 'translation',
            config: { language: { sourceLanguage: src, targetLanguage: tgt } },
          },
        ];

  const cfg = await getPipelineConfig(`asr:${src}->${tgt}`, tasks);

  const inferenceTasks: Array<Record<string, unknown>> = [
    {
      taskType: 'asr',
      config: {
        language: { sourceLanguage: src },
        serviceId: cfg.serviceIds.asr,
        audioFormat: 'wav',
        samplingRate: 16000,
      },
    },
  ];
  if (src !== tgt) {
    inferenceTasks.push({
      taskType: 'translation',
      config: {
        language: { sourceLanguage: src, targetLanguage: tgt },
        serviceId: cfg.serviceIds.translation,
      },
    });
  }

  const res = await fetchWithTimeout(cfg.callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [cfg.authHeaderName]: cfg.authHeaderValue,
    },
    body: JSON.stringify({
      pipelineTasks: inferenceTasks,
      inputData: { audio: [{ audioContent: stripPrefix }] },
    }),
  });

  if (!res.ok) {
    throw new Error(`Dhruva ASR HTTP ${res.status}`);
  }

  const out = (await res.json()) as {
    pipelineResponse?: Array<{
      taskType: string;
      output?: Array<{ source?: string; target?: string }>;
    }>;
  };

  const asrBlock = out.pipelineResponse?.find((b) => b.taskType === 'asr');
  const nmtBlock = out.pipelineResponse?.find((b) => b.taskType === 'translation');

  const nativeTranscript = asrBlock?.output?.[0]?.source?.trim() || '';
  const englishTranslation =
    src === tgt
      ? nativeTranscript
      : nmtBlock?.output?.[0]?.target?.trim() || nativeTranscript;

  return {
    nativeTranscript,
    englishTranslation,
    provider: 'bhashini_live',
  };
}

export async function runBhashiniTextTranslate(params: {
  text: string;
  sourceLanguage: string;
  targetLanguage?: string;
}): Promise<{ translatedText: string; provider: 'bhashini_live' }> {
  const src = params.sourceLanguage || 'hi';
  const tgt = params.targetLanguage || 'en';
  if (src === tgt) {
    return { translatedText: params.text, provider: 'bhashini_live' };
  }

  const tasks = [
    {
      taskType: 'translation',
      config: { language: { sourceLanguage: src, targetLanguage: tgt } },
    },
  ];
  const cfg = await getPipelineConfig(`nmt:${src}->${tgt}`, tasks);

  const res = await fetchWithTimeout(cfg.callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [cfg.authHeaderName]: cfg.authHeaderValue,
    },
    body: JSON.stringify({
      pipelineTasks: [
        {
          taskType: 'translation',
          config: {
            language: { sourceLanguage: src, targetLanguage: tgt },
            serviceId: cfg.serviceIds.translation,
          },
        },
      ],
      inputData: { input: [{ source: params.text }] },
    }),
  });

  if (!res.ok) {
    throw new Error(`Dhruva NMT HTTP ${res.status}`);
  }

  const out = (await res.json()) as {
    pipelineResponse?: Array<{
      taskType: string;
      output?: Array<{ target?: string }>;
    }>;
  };
  const translatedText =
    out.pipelineResponse?.[0]?.output?.[0]?.target?.trim() || params.text;

  return { translatedText, provider: 'bhashini_live' };
}

export async function runBhashiniIvrTts(params: {
  englishPrompt: string;
  targetLanguage: string;
}): Promise<{
  localizedText: string;
  audioBase64: string;
  provider: 'bhashini_live';
}> {
  const tgt = params.targetLanguage || 'hi';
  const tasks: Array<Record<string, unknown>> =
    tgt === 'en'
      ? [{ taskType: 'tts', config: { language: { sourceLanguage: 'en' } } }]
      : [
          {
            taskType: 'translation',
            config: { language: { sourceLanguage: 'en', targetLanguage: tgt } },
          },
          { taskType: 'tts', config: { language: { sourceLanguage: tgt } } },
        ];

  const cfg = await getPipelineConfig(`tts:en->${tgt}`, tasks);

  const inferenceTasks: Array<Record<string, unknown>> = [];
  if (tgt !== 'en') {
    inferenceTasks.push({
      taskType: 'translation',
      config: {
        language: { sourceLanguage: 'en', targetLanguage: tgt },
        serviceId: cfg.serviceIds.translation,
      },
    });
  }
  inferenceTasks.push({
    taskType: 'tts',
    config: {
      language: { sourceLanguage: tgt },
      serviceId: cfg.serviceIds.tts,
      gender: 'female',
      audioFormat: 'wav',
      samplingRate: 22050,
    },
  });

  const res = await fetchWithTimeout(cfg.callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [cfg.authHeaderName]: cfg.authHeaderValue,
    },
    body: JSON.stringify({
      pipelineTasks: inferenceTasks,
      inputData: { input: [{ source: params.englishPrompt }] },
    }),
  });

  if (!res.ok) {
    throw new Error(`Dhruva TTS HTTP ${res.status}`);
  }

  const out = (await res.json()) as {
    pipelineResponse?: Array<{
      taskType: string;
      output?: Array<{ target?: string }>;
      audio?: Array<{ audioContent?: string }>;
    }>;
  };

  const nmtBlock = out.pipelineResponse?.find((b) => b.taskType === 'translation');
  const ttsBlock = out.pipelineResponse?.find((b) => b.taskType === 'tts');

  const localizedText =
    tgt === 'en'
      ? params.englishPrompt
      : nmtBlock?.output?.[0]?.target?.trim() || params.englishPrompt;
  const audioBase64 = ttsBlock?.audio?.[0]?.audioContent || '';

  if (!audioBase64) {
    throw new Error('Dhruva TTS returned empty audio payload.');
  }

  return { localizedText, audioBase64, provider: 'bhashini_live' };
}
