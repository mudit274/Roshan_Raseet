/**
 * Converts recorded browser audio (typically WebM/Opus @ 48kHz) into a
 * 16kHz mono PCM16 WAV Base64 string (without data URI prefix), matching
 * Bhashini Dhruva ASR requirements cleanly with zero server-side FFmpeg.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function blobTo16kWavBase64(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioContext();
  try {
    const decoded = await withTimeout(
      audioCtx.decodeAudioData(arrayBuffer.slice(0)),
      3500,
      'Audio decode'
    );
    const targetRate = 16000;
    const rawDuration =
      Number.isFinite(decoded.duration) && decoded.duration > 0
        ? decoded.duration
        : decoded.length / Math.max(1, decoded.sampleRate);
    const clampedDuration = Math.min(20, Math.max(0.1, rawDuration));
    const frameCount = Math.max(1, Math.ceil(clampedDuration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);

    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);

    const rendered = await withTimeout(offline.startRendering(), 3500, 'Audio resample');
    const channelData = rendered.getChannelData(0);
    const wavBuffer = encodePcm16Wav(channelData, targetRate);
    return arrayBufferToBase64(wavBuffer);
  } finally {
    void audioCtx.close().catch(() => {});
  }
}

export async function blobToVoicePayload(
  blob: Blob
): Promise<{ audioBase64: string; audioMimeType: string }> {
  const cleanMime = (blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  try {
    const wavBase64 = await blobTo16kWavBase64(blob);
    return { audioBase64: wavBase64, audioMimeType: 'audio/wav' };
  } catch {
    const buf = await blob.arrayBuffer();
    return {
      audioBase64: arrayBufferToBase64(buf),
      audioMimeType: cleanMime,
    };
  }
}

function encodePcm16Wav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

function writeString(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
