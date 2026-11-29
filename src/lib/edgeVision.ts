import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

let detectorPromise: Promise<FaceDetector | null> | null = null;

async function getFaceDetector(): Promise<FaceDetector | null> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.17/wasm'
        );
        return await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.45,
        });
      } catch (err) {
        console.warn('MediaPipe face detector unavailable, skipping edge blur:', err);
        return null;
      }
    })();
  }
  return detectorPromise;
}

export interface ProcessedProofImage {
  blob: Blob;
  previewDataUrl: string;
  imageDhash: string;
  facesBlurredCount: number;
  photometric: {
    meanLuminance: number;
    brightSpotRatio: number;
    skyDaytimeScore: number;
  };
}

/**
 * Runs DPDP pre-upload face redaction (MediaPipe WASM), computes 64-bit dHash
 * + photometric metrics, and compresses to a compact JPEG (~200-350 KB).
 */
export async function processProofCanvas(
  sourceCanvas: HTMLCanvasElement
): Promise<ProcessedProofImage> {
  const maxWidth = 960;
  const scale = sourceCanvas.width > maxWidth ? maxWidth / sourceCanvas.width : 1;
  const width = Math.max(1, Math.round(sourceCanvas.width * scale));
  const height = Math.max(1, Math.round(sourceCanvas.height * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = width;
  workCanvas.height = height;
  const ctx = workCanvas.getContext('2d')!;
  ctx.drawImage(sourceCanvas, 0, 0, width, height);

  // 1. Face detection & blurring BEFORE leaving device
  let facesBlurredCount = 0;
  const detector = await getFaceDetector();
  if (detector) {
    try {
      const result = detector.detect(workCanvas);
      for (const det of result.detections) {
        const bb = det.boundingBox;
        if (!bb) continue;
        const pad = 10;
        const x = Math.max(0, Math.floor(bb.originX - pad));
        const y = Math.max(0, Math.floor(bb.originY - pad));
        const w = Math.min(width - x, Math.ceil(bb.width + pad * 2));
        const h = Math.min(height - y, Math.ceil(bb.height + pad * 2));
        if (w > 4 && h > 4) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          ctx.filter = 'blur(18px)';
          ctx.drawImage(workCanvas, 0, 0);
          ctx.restore();
          facesBlurredCount++;
        }
      }
    } catch (err) {
      console.warn('Face detection frame skipped:', err);
    }
  }

  // 2. Compute 64-bit dHash (9x8 grayscale difference hash)
  const imageDhash = computeDhash64(workCanvas);

  // 3. Compute photometric ambient/bloom hints
  const photometric = computePhotometricMetrics(workCanvas);

  // 4. Compress JPEG
  const previewDataUrl = workCanvas.toDataURL('image/jpeg', 0.84);
  const blob = await new Promise<Blob>((resolve, reject) => {
    workCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode JPEG'))),
      'image/jpeg',
      0.84
    );
  });

  return {
    blob,
    previewDataUrl,
    imageDhash,
    facesBlurredCount,
    photometric,
  };
}

function computeDhash64(canvas: HTMLCanvasElement): string {
  const small = document.createElement('canvas');
  small.width = 9;
  small.height = 8;
  const sCtx = small.getContext('2d')!;
  sCtx.drawImage(canvas, 0, 0, 9, 8);
  const pixels = sCtx.getImageData(0, 0, 9, 8).data;

  const gray = (x: number, y: number) => {
    const idx = (y * 9 + x) * 4;
    return 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
  };

  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += gray(x, y) > gray(x + 1, y) ? '1' : '0';
    }
  }

  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

function computePhotometricMetrics(canvas: HTMLCanvasElement) {
  const sample = document.createElement('canvas');
  sample.width = 120;
  sample.height = 90;
  const ctx = sample.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0, 120, 90);
  const data = ctx.getImageData(0, 0, 120, 90).data;

  let lumSum = 0;
  let brightCount = 0;
  let skyLumSum = 0;
  let skyPixels = 0;
  const totalPixels = 120 * 90;

  for (let y = 0; y < 90; y++) {
    for (let x = 0; x < 120; x++) {
      const idx = (y * 120 + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      lumSum += lum;
      if (lum > 225) brightCount++;
      if (y < 30) {
        skyLumSum += lum;
        skyPixels++;
      }
    }
  }

  const meanLuminance = Math.round((lumSum / totalPixels) * 10) / 10;
  const brightSpotRatio = Math.round((brightCount / totalPixels) * 1000) / 1000;
  const skyAvg = skyLumSum / Math.max(1, skyPixels);
  const skyDaytimeScore = Math.round(Math.min(1, skyAvg / 180) * 100) / 100;

  return { meanLuminance, brightSpotRatio, skyDaytimeScore };
}

export type DemoScenarioType =
  | 'VALID_NIGHT'
  | 'DAYTIME_SPOOF'
  | 'FOLIAGE_OCCLUDED'
  | 'DARK_UNLIT';

/**
 * Generates realistic synthetic streetlight proof frames on canvas for
 * desktop / Spoof Lab testing when physical night poles aren't outside the window.
 */
export function buildDemoTestCanvas(
  scenario: DemoScenarioType,
  stencilCode = 'P-14'
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const ctx = canvas.getContext('2d')!;

  if (scenario === 'DAYTIME_SPOOF') {
    const sky = ctx.createLinearGradient(0, 0, 0, 420);
    sky.addColorStop(0, '#58A6FF');
    sky.addColorStop(1, '#CFE8FF');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 800, 420);
    ctx.fillStyle = '#D9D3C7';
    ctx.fillRect(0, 420, 800, 180);
    ctx.fillStyle = '#FFF3A8';
    ctx.beginPath();
    ctx.arc(650, 90, 42, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const night = ctx.createLinearGradient(0, 0, 0, 600);
    night.addColorStop(0, '#070B14');
    night.addColorStop(1, '#151D2B');
    ctx.fillStyle = night;
    ctx.fillRect(0, 0, 800, 600);
  }

  // Streetlight pole & arm
  ctx.fillStyle = scenario === 'DAYTIME_SPOOF' ? '#525866' : '#2E3748';
  ctx.fillRect(380, 140, 26, 460);
  ctx.fillRect(380, 140, 150, 16);

  // Stencil plate at eye level
  ctx.fillStyle = '#F5C451';
  ctx.fillRect(368, 370, 56, 36);
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 20px monospace';
  ctx.fillText(stencilCode, 374, 395);

  // Luminaire head + glow
  ctx.fillStyle = '#1F2937';
  ctx.fillRect(505, 148, 52, 18);

  if (scenario === 'VALID_NIGHT' || scenario === 'FOLIAGE_OCCLUDED') {
    const glow = ctx.createRadialGradient(530, 165, 10, 530, 220, 230);
    glow.addColorStop(0, 'rgba(255, 248, 200, 1)');
    glow.addColorStop(0.25, 'rgba(255, 224, 130, 0.72)');
    glow.addColorStop(1, 'rgba(255, 210, 100, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(530, 210, 230, 0, Math.PI * 2);
    ctx.fill();
  }

  if (scenario === 'FOLIAGE_OCCLUDED') {
    ctx.fillStyle = 'rgba(18, 46, 28, 0.88)';
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.arc(465 + i * 16, 175 + (i % 3) * 22, 34, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.font = '13px monospace';
  ctx.fillText(
    `SIM_TEST:${scenario} | ${new Date().toISOString().slice(0, 19)}`,
    18,
    580
  );

  return canvas;
}
