import { z } from 'zod';
import type { ScriptwriterOutput } from './agentSchemas';
import type { EdlAspectRatio, EdlProject } from './edl';
import { extractSubtitleCuesFromEdl, type SubtitleCue } from './subtitles';

export const SHORTS_MAX_DURATION_SEC = 60;
export const SHORTS_HOOK_WINDOW_SEC = 5;

export const ShortsQaCheckIdSchema = z.enum([
  'duration_max_60s',
  'aspect_vertical_9_16',
  'hook_first_5s',
  'readable_subtitles',
]);
export type ShortsQaCheckId = z.infer<typeof ShortsQaCheckIdSchema>;

export const ShortsQaItemSchema = z.object({
  id: ShortsQaCheckIdSchema,
  label: z.string().trim().min(1).max(200),
  status: z.enum(['pass', 'fail']),
  detail: z.string().trim().min(1).max(1000),
});
export type ShortsQaItem = z.infer<typeof ShortsQaItemSchema>;

export const ShortsQaReportSchema = z.object({
  checkedAt: z.string().min(1).max(64),
  status: z.enum(['pass', 'fail']),
  durationSec: z.number().finite().min(0),
  aspectRatio: z.string().trim().min(1).max(16),
  items: z.array(ShortsQaItemSchema).length(4),
});
export type ShortsQaReport = z.infer<typeof ShortsQaReportSchema>;

export interface EvaluateShortsQaParams {
  durationSec?: number;
  aspectRatio: EdlAspectRatio | string;
  width?: number;
  height?: number;
  hookDurationSec?: number;
  subtitleCues?: readonly SubtitleCue[];
  edl?: EdlProject | null;
  script?: ScriptwriterOutput | null;
}

/**
 * Langkah 13 Workflow v2 (Stub QA Shorts):
 * Memeriksa 4 kriteria dasar Shorts:
 * 1. Durasi total <= 60 detik
 * 2. Format vertikal 9:16
 * 3. Hook hadir di 5 detik pertama
 * 4. Subtitle terbaca tersedia
 */
export function evaluateShortsQa(params: EvaluateShortsQaParams): ShortsQaReport {
  const edl = params.edl ?? undefined;
  const resolvedDurationSec =
    params.durationSec !== undefined
      ? params.durationSec
      : edl
      ? edl.totalDurationSec
      : params.script
      ? params.script.script.reduce((acc, s) => acc + Math.max(0, s.durationSec), 0)
      : 0;

  // 1. Durasi <= 60 detik
  const durationPass = resolvedDurationSec > 0 && resolvedDurationSec <= SHORTS_MAX_DURATION_SEC;
  const durationItem: ShortsQaItem = {
    id: 'duration_max_60s',
    label: `Durasi <= ${SHORTS_MAX_DURATION_SEC} detik`,
    status: durationPass ? 'pass' : 'fail',
    detail:
      resolvedDurationSec <= 0
        ? 'Durasi video masih 0 detik.'
        : durationPass
        ? `Durasi ${resolvedDurationSec.toFixed(1)}s masih dalam batas <= ${SHORTS_MAX_DURATION_SEC}s.`
        : `Durasi ${resolvedDurationSec.toFixed(1)}s melebihi batas Shorts ${SHORTS_MAX_DURATION_SEC}s.`,
  };

  // 2. Format vertikal 9:16
  // Rasio "9:16" itu vertikal menurut definisi (9 < 16). Kalau angka
  // lebar/tinggi ada, pakai angka itu (pengukuran mengalahkan label).
  // Kalau angkanya tidak ada, tentukan dari string rasio — jangan pernah
  // menyatakan rasio 9:16 sebagai "bukan vertikal" hanya karena angkanya hilang.
  const ratioClean = params.aspectRatio.trim();
  const ratioParts = ratioClean.split(':').map((part) => Number(part.trim()));
  const ratioVertical =
    ratioParts.length === 2 &&
    Number.isFinite(ratioParts[0]) &&
    Number.isFinite(ratioParts[1]) &&
    ratioParts[1] > 0
      ? ratioParts[1] > ratioParts[0]
      : null;
  const dimensionsVertical =
    params.width !== undefined && params.height !== undefined
      ? params.height > params.width
      : ratioVertical;
  const verticalPass = ratioClean === '9:16' && dimensionsVertical === true;
  const verticalItem: ShortsQaItem = {
    id: 'aspect_vertical_9_16',
    label: 'Rasio Vertikal 9:16',
    status: verticalPass ? 'pass' : 'fail',
    detail: verticalPass
      ? params.width && params.height
        ? `Format vertikal 9:16 terverifikasi (${params.width}x${params.height}).`
        : 'Format rasio aspek 9:16 vertikal (dinilai dari rasio 9:16, dimensi angka tidak tersedia).'
      : ratioClean === '9:16'
      ? 'Rasio 9:16 tetapi dimensi angka menunjukkan bukan vertikal.'
      : `Rasio aspek "${ratioClean || 'tidak diketahui'}" bukan format vertikal 9:16.`,
  };

  // 3. Hook dalam 5 detik pertama
  const voiceClips = edl
    ? edl.clips.filter((c) => c.track === 'voice').slice().sort((a, b) => a.startSec - b.startSec)
    : [];
  const resolvedHookDur =
    params.hookDurationSec !== undefined
      ? params.hookDurationSec
      : params.script?.script[0]?.durationSec !== undefined
      ? params.script.script[0].durationSec
      : voiceClips[0]?.sentenceTimestamps?.[0]?.endSec ?? voiceClips[0]?.durationSec;

  const firstVoiceStart = voiceClips[0]?.startSec ?? 0;
  const hookPresent =
    resolvedDurationSec > 0 &&
    (resolvedHookDur !== undefined ? resolvedHookDur > 0 && resolvedHookDur <= SHORTS_HOOK_WINDOW_SEC : firstVoiceStart < SHORTS_HOOK_WINDOW_SEC);
  const hookPass =
    Boolean(hookPresent) &&
    firstVoiceStart < SHORTS_HOOK_WINDOW_SEC &&
    (resolvedHookDur === undefined || resolvedHookDur <= SHORTS_HOOK_WINDOW_SEC);

  const hookItem: ShortsQaItem = {
    id: 'hook_first_5s',
    label: `Hook di ${SHORTS_HOOK_WINDOW_SEC} detik pertama`,
    status: hookPass ? 'pass' : 'fail',
    detail: hookPass
      ? `Hook pembuka berada pada ${firstVoiceStart.toFixed(1)}s (durasi segmen pembuka ${(resolvedHookDur ?? 0).toFixed(1)}s <= ${SHORTS_HOOK_WINDOW_SEC}s).`
      : `Hook tidak ditemukan atau melewati batas ${SHORTS_HOOK_WINDOW_SEC} detik pertama.`,
  };

  // 4. Subtitle terbaca tersedia
  const cues: readonly SubtitleCue[] = params.subtitleCues
    ? params.subtitleCues
    : edl
    ? extractSubtitleCuesFromEdl(edl)
    : [];
  const readableCue = (text: string, durationSec: number) => {
    const clean = text.trim();
    if (!clean || durationSec <= 0) return false;
    const charsPerSecond = clean.length / durationSec;
    const longestLine = Math.max(...clean.split('\n').map((line) => line.trim().length));
    return charsPerSecond <= 25 && longestLine <= 48;
  };
  const hasEdlOrExplicitSubtitles =
    cues.length > 0 && cues.every((c) => readableCue(c.text, c.endSec - c.startSec));
  const hasScriptSubtitles = Boolean(
    !edl &&
      params.script &&
      params.script.script.length > 0 &&
      params.script.script.every((s) => readableCue(s.onScreenText, s.durationSec))
  );
  const readablePass = hasEdlOrExplicitSubtitles || hasScriptSubtitles;

  const subtitleItem: ShortsQaItem = {
    id: 'readable_subtitles',
    label: 'Subtitle Terbaca Tersedia',
    status: readablePass ? 'pass' : 'fail',
    detail: readablePass
      ? `${cues.length > 0 ? cues.length : params.script?.script.length ?? 0} segmen subtitle/teks layar siap ditampilkan.`
      : 'Subtitle/teks layar belum tersedia atau tidak terbaca (terlalu panjang/cepat: maks 25 karakter/detik, 48 karakter per baris).',
  };

  const items = [durationItem, verticalItem, hookItem, subtitleItem];
  const status = items.every((item) => item.status === 'pass') ? 'pass' : 'fail';

  return ShortsQaReportSchema.parse({
    checkedAt: new Date().toISOString(),
    status,
    durationSec: Math.max(0, Math.round(resolvedDurationSec * 100) / 100),
    aspectRatio: ratioClean || 'unknown',
    items,
  });
}
