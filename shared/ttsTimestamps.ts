import { z } from 'zod';

export const TTS_TIMESTAMP_ESTIMATE_LABEL =
  'Estimasi proporsional karakter dari durasi section (bukan pengukuran API per kalimat)';

export const SYNC_SEGMENT_TOLERANCE_SEC = 0.5;
export const SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC = 1.0;

export const SentenceTimestampSchema = z.object({
  sentence: z.string().trim().min(1).max(2000),
  startSec: z.number().finite().min(0),
  endSec: z.number().finite().min(0),
  durationSec: z.number().finite().min(0.01),
  isEstimated: z.boolean().optional(),
});
export type SentenceTimestamp = z.infer<typeof SentenceTimestampSchema>;

export const SentenceRangeSchema = z.object({
  startSentenceIndex: z.number().int().min(0),
  endSentenceIndex: z.number().int().min(0),
});
export type SentenceRange = z.infer<typeof SentenceRangeSchema>;

function roundSecLocal(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Memecah teks narasi per section menjadi daftar kalimat non-kosong.
 * Kalimat kosong atau hanya spasi dilewati.
 */
export function splitTextIntoSentences(text: string): string[] {
  if (!text || !text.trim()) return [];
  const raw = text.split(/(?<=[.!?…])\s+|\n+/);
  return raw.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * Menghitung ESTIMASI timestamp per kalimat dengan membagi durasi section
 * secara proporsional berdasarkan panjang karakter tiap kalimat.
 * Catatan jujur: ini adalah estimasi dari durasi audio section, bukan pengukuran per kalimat dari API TTS.
 */
export function computeSentenceTimestamps(
  narration: string,
  sectionStartSec: number,
  sectionDurationSec: number
): SentenceTimestamp[] {
  const sentences = splitTextIntoSentences(narration);
  if (sentences.length === 0) return [];

  const safeStart = roundSecLocal(Math.max(0, Number.isFinite(sectionStartSec) ? sectionStartSec : 0));
  const safeDuration = roundSecLocal(
    Math.max(0.01, Number.isFinite(sectionDurationSec) ? sectionDurationSec : 0.01)
  );
  const sectionEnd = roundSecLocal(safeStart + safeDuration);
  const totalChars = sentences.reduce((sum, s) => sum + s.length, 0);

  if (totalChars <= 0) {
    const equalDur = safeDuration / sentences.length;
    let cursor = safeStart;
    return sentences.map((sentence, idx) => {
      const start = roundSecLocal(cursor);
      const end =
        idx === sentences.length - 1
          ? sectionEnd
          : roundSecLocal(Math.min(sectionEnd, Math.max(start + 0.01, cursor + equalDur)));
      cursor = end;
      return {
        sentence,
        startSec: start,
        endSec: end,
        durationSec: roundSecLocal(Math.max(0.01, end - start)),
        isEstimated: true,
      };
    });
  }

  let cursor = safeStart;
  return sentences.map((sentence, idx) => {
    const start = roundSecLocal(cursor);
    const isLast = idx === sentences.length - 1;
    let end: number;
    if (isLast) {
      end = Math.max(roundSecLocal(start + 0.01), sectionEnd);
    } else {
      const proportional = (sentence.length / totalChars) * safeDuration;
      const remainingMin = (sentences.length - 1 - idx) * 0.01;
      const maxAllowedEnd = Math.max(start + 0.01, roundSecLocal(sectionEnd - remainingMin));
      end = roundSecLocal(Math.min(maxAllowedEnd, Math.max(start + 0.01, cursor + proportional)));
    }
    cursor = end;
    return {
      sentence,
      startSec: start,
      endSec: end,
      durationSec: roundSecLocal(Math.max(0.01, end - start)),
      isEstimated: true,
    };
  });
}

export interface ShotInputForMapping {
  no: number;
  durationSec: number;
}

export interface VoiceClipForShotMapping {
  startSec: number;
  durationSec: number;
  sentenceTimestamps?: readonly SentenceTimestamp[];
}

export interface ShotSentenceMapping {
  startSec: number;
  durationSec: number;
  boundSentenceRange?: SentenceRange;
}

/**
 * Memetakan setiap shot visual ke rentang kalimat yang dicakupnya, lalu
 * menurunkan `startSec` dan `durationSec` shot langsung dari timestamp kalimat tersebut.
 */
export function mapShotsToSentences(
  shots: readonly ShotInputForMapping[],
  voiceClips: readonly VoiceClipForShotMapping[]
): ShotSentenceMapping[] {
  if (shots.length === 0) return [];

  const allSentences: SentenceTimestamp[] = voiceClips.flatMap((v) => v.sentenceTimestamps ?? []);

  if (allSentences.length === 0) {
    let cursor = 0;
    return shots.map((s) => {
      const start = roundSecLocal(cursor);
      const dur = roundSecLocal(Math.max(0.1, Number.isFinite(s.durationSec) ? s.durationSec : 1));
      cursor = roundSecLocal(start + dur);
      return { startSec: start, durationSec: dur };
    });
  }

  const totalSentenceStart = allSentences[0].startSec;
  const totalSentenceEnd = allSentences[allSentences.length - 1].endSec;
  const totalSentenceDur = Math.max(0.1, totalSentenceEnd - totalSentenceStart);
  const totalShotDur = shots.reduce(
    (sum, s) => sum + Math.max(0.1, Number.isFinite(s.durationSec) ? s.durationSec : 1),
    0
  );

  // Kasus 1: jumlah shot <= jumlah kalimat -> tiap shot mencakup >= 1 kalimat utuh
  if (shots.length <= allSentences.length) {
    const results: ShotSentenceMapping[] = [];
    let nextSentenceIdx = 0;
    let accumShotDur = 0;

    for (let shotIdx = 0; shotIdx < shots.length; shotIdx += 1) {
      const shot = shots[shotIdx];
      const shotDur = Math.max(0.1, Number.isFinite(shot.durationSec) ? shot.durationSec : 1);
      accumShotDur += shotDur;

      const startSentenceIndex = nextSentenceIdx;
      const remainingShotsAfter = shots.length - 1 - shotIdx;
      const maxEndIdx = allSentences.length - 1 - remainingShotsAfter;

      let endSentenceIndex: number;
      if (shotIdx === shots.length - 1) {
        endSentenceIndex = allSentences.length - 1;
      } else {
        const targetEndTime = totalSentenceStart + (accumShotDur / totalShotDur) * totalSentenceDur;
        endSentenceIndex = startSentenceIndex;
        while (endSentenceIndex < maxEndIdx) {
          const currEnd = allSentences[endSentenceIndex].endSec;
          const nextMid =
            (allSentences[endSentenceIndex + 1].startSec + allSentences[endSentenceIndex + 1].endSec) /
            2;
          if (currEnd < targetEndTime - 0.05 && nextMid <= targetEndTime + 0.05) {
            endSentenceIndex += 1;
          } else {
            break;
          }
        }
      }

      const startSec = roundSecLocal(allSentences[startSentenceIndex].startSec);
      const endSec = roundSecLocal(allSentences[endSentenceIndex].endSec);
      const durationSec = roundSecLocal(Math.max(0.1, endSec - startSec));

      results.push({
        startSec,
        durationSec,
        boundSentenceRange: {
          startSentenceIndex,
          endSentenceIndex,
        },
      });
      nextSentenceIdx = endSentenceIndex + 1;
    }

    return results;
  }

  // Kasus 2: jumlah shot > jumlah kalimat -> bagi proporsional ke kalimat sambil menjaga keterikatan
  const sentenceGroups: Array<{ sentenceIdx: number; shotIndices: number[] }> = allSentences.map(
    (_, idx) => ({
      sentenceIdx: idx,
      shotIndices: [],
    })
  );

  let accumShot = 0;
  shots.forEach((shot, shotIdx) => {
    const dur = Math.max(0.1, Number.isFinite(shot.durationSec) ? shot.durationSec : 1);
    const midRatio = (accumShot + dur / 2) / totalShotDur;
    accumShot += dur;
    const targetTime = totalSentenceStart + midRatio * totalSentenceDur;

    let chosenIdx = allSentences.findIndex(
      (st) => targetTime >= st.startSec && targetTime <= st.endSec
    );
    if (chosenIdx === -1) {
      chosenIdx = Math.min(
        allSentences.length - 1,
        Math.max(0, Math.floor((shotIdx / shots.length) * allSentences.length))
      );
    }
    sentenceGroups[chosenIdx].shotIndices.push(shotIdx);
  });

  const results: ShotSentenceMapping[] = new Array(shots.length);
  for (const group of sentenceGroups) {
    if (group.shotIndices.length === 0) continue;
    const st = allSentences[group.sentenceIdx];
    const groupShotDur = group.shotIndices.reduce(
      (sum, si) => sum + Math.max(0.1, shots[si].durationSec),
      0
    );
    let cursor = st.startSec;
    group.shotIndices.forEach((si, idxInGroup) => {
      const startSec = roundSecLocal(cursor);
      const isLastInSentence = idxInGroup === group.shotIndices.length - 1;
      const frac = Math.max(0.1, shots[si].durationSec) / groupShotDur;
      const endSec = isLastInSentence
        ? st.endSec
        : roundSecLocal(Math.min(st.endSec, startSec + st.durationSec * frac));
      cursor = endSec;
      results[si] = {
        startSec,
        durationSec: roundSecLocal(Math.max(0.1, endSec - startSec)),
        boundSentenceRange: {
          startSentenceIndex: group.sentenceIdx,
          endSentenceIndex: group.sentenceIdx,
        },
      };
    });
  }

  return results;
}
