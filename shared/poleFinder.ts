import Fuse from 'fuse.js';
import type { Pole } from './types';
import { findNearestPoles } from './geo';

export interface PoleResolutionInput {
  complaintText: string;
  extractedLandmark?: string;
  spokenPoleHint?: string;
  lat?: number;
  lon?: number;
  wardId?: string;
}

export interface PoleResolutionResult {
  pole: Pole;
  confidence: number;
  matchedBy: 'POLE_HINT' | 'LANDMARK_GAZETTEER' | 'GPS_NEAREST' | 'DEFAULT_WARD_POLE';
  distance_m: number;
}

const HINDI_NUMBER_WORDS: Record<string, string> = {
  ek: '1',
  do: '2',
  teen: '3',
  char: '4',
  paanch: '5',
  chhah: '6',
  saat: '7',
  aath: '8',
  nau: '9',
  das: '10',
  gyarah: '11',
  barah: '12',
  terah: '13',
  chaudah: '14',
  pandrah: '15',
  solah: '16',
  satrah: '17',
  atharah: '18',
  unnis: '19',
  bees: '20',
};

export function extractPoleNumberHint(text: string): string | null {
  const normalized = text.toLowerCase();
  const explicit = normalized.match(/(?:pole|khambha|khamba|p[-\s]?|#)\s*0*(\d{1,3})\b/);
  if (explicit?.[1]) return `P-${explicit[1].padStart(2, '0')}`;

  for (const [word, digit] of Object.entries(HINDI_NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(normalized)) {
      return `P-${digit.padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Resolves a citizen's vernacular complaint + optional GPS into an exact GIS Pole.
 * Order of precedence:
 * 1. Explicit Pole ID / spoken pole number within selected ward
 * 2. Landmark fuzzy match (Fuse.js over bilingual landmark aliases)
 * 3. Nearest pole within 200m of GPS
 * 4. Ward default fallback pole (never drops a complaint)
 */
export function resolvePoleFromGazetteer(
  input: PoleResolutionInput,
  allPoles: Pole[]
): PoleResolutionResult {
  const scopedPoles = input.wardId
    ? allPoles.filter((p) => p.ward_id === input.wardId)
    : allPoles;
  const candidates = scopedPoles.length > 0 ? scopedPoles : allPoles;

  // 1. Explicit pole hint
  const hint = input.spokenPoleHint || extractPoleNumberHint(input.complaintText);
  if (hint) {
    const cleanNum = hint.replace(/\D/g, '');
    const matched = candidates.find(
      (p) =>
        p.stencil_code.toLowerCase() === hint.toLowerCase() ||
        p.stencil_code.replace(/\D/g, '') === cleanNum.padStart(2, '0') ||
        p.pole_id.toLowerCase().endsWith(`p0${cleanNum.padStart(2, '0')}`)
    );
    if (matched) {
      return {
        pole: matched,
        confidence: 0.96,
        matchedBy: 'POLE_HINT',
        distance_m: 0,
      };
    }
  }

  // 2. Bilingual Landmark Gazetteer match
  const searchQuery = (input.extractedLandmark || input.complaintText).trim();
  if (searchQuery.length > 1) {
    const queryLower = searchQuery.toLowerCase();

    // 2a. Exact landmark substring match (longest matching landmark phrase wins)
    let bestDirect: { pole: Pole; len: number } | null = null;
    for (const pole of candidates) {
      for (const lm of pole.landmark_names) {
        const lmLower = lm.toLowerCase().trim();
        if (lmLower.length >= 3 && queryLower.includes(lmLower)) {
          if (!bestDirect || lmLower.length > bestDirect.len) {
            bestDirect = { pole, len: lmLower.length };
          }
        }
      }
    }
    if (bestDirect) {
      return {
        pole: bestDirect.pole,
        confidence: 0.94,
        matchedBy: 'LANDMARK_GAZETTEER',
        distance_m: 0,
      };
    }

    // 2b. Scored multi-token Fuse.js match across landmark aliases only
    const stopwords = new Set([
      'near',
      'paas',
      'ke',
      'band',
      'hai',
      'light',
      'streetlight',
      'dark',
      'pole',
      'khambha',
      'khamba',
      'off',
      'not',
      'working',
      'nahi',
      'jal',
      'rahi',
      'raha',
      'पास',
      'के',
      'बंद',
      'है',
      'खंभा',
    ]);
    const tokens = queryLower
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !stopwords.has(t));

    if (tokens.length > 0) {
      const searchable = candidates.map((pole) => ({
        pole,
        landmarks: pole.landmark_names,
      }));
      const fuse = new Fuse(searchable, {
        keys: ['landmarks'],
        threshold: 0.3,
        minMatchCharLength: 3,
        includeScore: true,
        ignoreLocation: true,
      });

      const scoreByPoleId = new Map<string, number>();
      for (const token of tokens) {
        const hits = fuse.search(token);
        for (const h of hits) {
          const relevance = 1 - (h.score ?? 1);
          if (relevance >= 0.65) {
            const id = h.item.pole.pole_id;
            scoreByPoleId.set(id, (scoreByPoleId.get(id) ?? 0) + relevance);
          }
        }
      }

      const ranked = Array.from(scoreByPoleId.entries()).sort((a, b) => b[1] - a[1]);
      if (ranked.length > 0) {
        const winner = candidates.find((p) => p.pole_id === ranked[0][0]);
        if (winner) {
          return {
            pole: winner,
            confidence: Math.min(0.92, Math.round((0.65 + ranked[0][1] * 0.1) * 100) / 100),
            matchedBy: 'LANDMARK_GAZETTEER',
            distance_m: 0,
          };
        }
      }
    }
  }

  // 3. Nearest GPS coordinate
  if (input.lat !== undefined && input.lon !== undefined) {
    const nearest = findNearestPoles(input.lat, input.lon, candidates, 500, 1);
    if (nearest.length > 0) {
      return {
        pole: nearest[0].pole,
        confidence: nearest[0].distance_m <= 15 ? 0.95 : 0.8,
        matchedBy: 'GPS_NEAREST',
        distance_m: nearest[0].distance_m,
      };
    }
  }

  // 4. Safe ward default (PAT-W12-P014)
  return {
    pole: candidates[0],
    confidence: 0.55,
    matchedBy: 'DEFAULT_WARD_POLE',
    distance_m: 0,
  };
}
