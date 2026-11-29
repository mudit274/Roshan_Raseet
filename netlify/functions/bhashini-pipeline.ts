import type { Handler } from '@netlify/functions';
import { getSupabaseAdmin, jsonResponse } from './_lib/supabaseAdmin';
import {
  isBhashiniConfigured,
  runBhashiniAsrTranslate,
  runBhashiniIvrTts,
  runBhashiniTextTranslate,
} from './_lib/bhashini';
import {
  extractLandmarkWithGemini,
  isGeminiConfigured,
  transcribeAudioComplaintWithGemini,
} from './_lib/gemini';
import type { Pole } from '../../shared/types';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}') as {
      mode?: 'voice_complaint' | 'text_translate' | 'ivr_tts';
      audioBase64?: string;
      audioMimeType?: string;
      text?: string;
      englishPrompt?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      wardId?: string;
    };

    const mode = body.mode || 'text_translate';
    const srcLang = body.sourceLanguage || 'hi';
    const tgtLang = body.targetLanguage || 'en';

    if (mode === 'ivr_tts') {
      const prompt = (body.englishPrompt || '').trim();
      if (!prompt) return jsonResponse(400, { error: 'englishPrompt is required' });

      if (isBhashiniConfigured()) {
        try {
          const out = await runBhashiniIvrTts({
            englishPrompt: prompt,
            targetLanguage: tgtLang,
          });
          return jsonResponse(200, {
            ok: true,
            localizedText: out.localizedText,
            audioBase64: out.audioBase64,
            provider: 'bhashini_live',
          });
        } catch (err) {
          console.warn('Bhashini TTS fallback:', err);
        }
      }

      // Clean fallback if Bhashini keys missing or timed out
      let localizedText = prompt;
      if (tgtLang === 'hi') {
        localizedText =
          'रोशनी रसीद सत्यापन कॉल। आपके क्षेत्र की स्ट्रीटलाइट की मरम्मत हो चुकी है। यदि लाइट जल रही है तो 1 दबाएं, यदि अभी भी बंद है तो 2 दबाएं।';
      }
      return jsonResponse(200, {
        ok: true,
        localizedText,
        audioBase64: null,
        provider: 'browser_speech_fallback',
      });
    }

    if (mode === 'voice_complaint') {
      if (!body.audioBase64) {
        return jsonResponse(400, { error: 'audioBase64 (WAV or compressed browser audio) is required' });
      }
      const cleanMime = (body.audioMimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      if (isBhashiniConfigured() && cleanMime === 'audio/wav') {
        try {
          const out = await runBhashiniAsrTranslate({
            audioBase64: body.audioBase64,
            sourceLanguage: srcLang,
            targetLanguage: 'en',
          });
          return jsonResponse(200, {
            ok: true,
            nativeTranscript: out.nativeTranscript,
            englishTranslation: out.englishTranslation,
            provider: 'bhashini_live',
          });
        } catch (err) {
          console.warn('Bhashini ASR fallback to Gemini audio:', err);
        }
      }

      if (isGeminiConfigured()) {
        const gem = await transcribeAudioComplaintWithGemini({
          audioBase64Wav: body.audioBase64,
          sourceLanguage: srcLang,
          mimeType: cleanMime,
        });
        return jsonResponse(200, {
          ok: true,
          nativeTranscript: gem.native_transcript,
          englishTranslation: gem.english_translation,
          provider: 'gemini_fallback',
        });
      }

      return jsonResponse(400, {
        error:
          'Neither Bhashini nor Gemini API keys are configured on Netlify. Add GEMINI_API_KEY or Bhashini keys.',
      });
    }

    // mode === 'text_translate'
    const text = (body.text || '').trim();
    if (!text) return jsonResponse(400, { error: 'text is required' });

    if (isBhashiniConfigured() && srcLang !== tgtLang) {
      try {
        const out = await runBhashiniTextTranslate({
          text,
          sourceLanguage: srcLang,
          targetLanguage: tgtLang,
        });
        return jsonResponse(200, {
          ok: true,
          translatedText: out.translatedText,
          provider: 'bhashini_live',
        });
      } catch (err) {
        console.warn('Bhashini NMT fallback:', err);
      }
    }

    if (isGeminiConfigured()) {
      try {
        const supabase = getSupabaseAdmin();
        const { data: poles } = await supabase.from('poles').select('*');
        const wardPoles = ((poles ?? []) as Pole[]).filter(
          (p) => !body.wardId || p.ward_id === body.wardId
        );
        const parsed = await extractLandmarkWithGemini({
          complaintText: text,
          wardPoles,
        });
        return jsonResponse(200, {
          ok: true,
          translatedText: parsed.translated_english,
          extractedLandmark: parsed.extracted_landmark,
          spokenPoleHint: parsed.spoken_pole_hint,
          provider: 'gemini_fallback',
        });
      } catch (err) {
        console.warn('Gemini text translate fallback:', err);
      }
    }

    return jsonResponse(200, {
      ok: true,
      translatedText: text,
      provider: 'local_gazetteer',
    });
  } catch (err) {
    return jsonResponse(500, {
      error: err instanceof Error ? err.message : 'Bhashini pipeline failed',
    });
  }
};
