import { z } from 'zod';
import {
  computeEdlTotalDuration,
  DEFAULT_TRACK_AUDIO,
  EdlAspectRatioSchema,
  EdlClipSchema,
  EdlProjectSchema,
  hasMockTtsInEdl,
  roundSec,
  type EdlClip,
  type EdlProject,
  type RenderTargetSpec,
} from './edl';
import { IssueSeveritySchema, type PipelineRun } from './schemas';
import { extractSubtitleCuesFromEdl, type SubtitleCue } from './subtitles';
import { QA_FINAL_CHECKLIST } from './qaFinalChecklist';
import {
  SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC,
  SYNC_SEGMENT_TOLERANCE_SEC,
} from './ttsTimestamps';

export const DURATION_TOLERANCE_SEC = 2.0;
export const DURATION_WARNING_DELTA_SEC = 0.5;
export const CLIPPING_MAX_DB_THRESHOLD = -0.3;
export const SILENT_MEAN_DB_THRESHOLD = -60;
export const LOW_MEAN_DB_THRESHOLD = -30;

export const VideoStreamProbeSchema = z.object({
  present: z.boolean(),
  codecName: z.string().max(64).optional(),
  width: z.number().int().min(0).max(16384).optional(),
  height: z.number().int().min(0).max(16384).optional(),
  fps: z.number().finite().min(0).max(240).optional(),
  durationSec: z.number().finite().min(0).max(86400).optional(),
});
export type VideoStreamProbe = z.infer<typeof VideoStreamProbeSchema>;

export const AudioStreamProbeSchema = z.object({
  present: z.boolean(),
  codecName: z.string().max(64).optional(),
  sampleRate: z.number().int().min(0).max(384000).optional(),
  channels: z.number().int().min(0).max(32).optional(),
  durationSec: z.number().finite().min(0).max(86400).optional(),
  meanVolumeDb: z.number().finite().min(-144).max(12).nullable().optional(),
  maxVolumeDb: z.number().finite().min(-144).max(12).nullable().optional(),
});
export type AudioStreamProbe = z.infer<typeof AudioStreamProbeSchema>;

export const RenderedVideoProbeSchema = z.object({
  sizeBytes: z.number().int().min(0),
  containerFormat: z.string().max(120).default('mp4'),
  durationSec: z.number().finite().min(0).max(86400),
  videoStream: VideoStreamProbeSchema,
  audioStream: AudioStreamProbeSchema,
});
export type RenderedVideoProbe = z.infer<typeof RenderedVideoProbeSchema>;

export const RenderValidationResultSchema = z.object({
  ok: z.boolean(),
  errors: z.array(z.string()),
  targetAspectRatio: EdlAspectRatioSchema,
  targetWidth: z.number().int().min(1),
  targetHeight: z.number().int().min(1),
  expectedDurationSec: z.number().finite().min(0),
  actualDurationSec: z.number().finite().min(0),
});
export type RenderValidationResult = z.infer<typeof RenderValidationResultSchema>;

export const QcVerdictSchema = z.enum(['PASS', 'PASS WITH WARNINGS', 'REJECT']);
export type QcVerdict = z.infer<typeof QcVerdictSchema>;

export const QcFindingCategorySchema = z.enum(['resolution', 'duration', 'audio', 'subtitle']);
export type QcFindingCategory = z.infer<typeof QcFindingCategorySchema>;

export const QcAutoFixActionSchema = z.enum([
  'none',
  'rerender_target',
  'adjust_edl_duration',
  'normalize_audio_level',
  'clamp_subtitles_to_duration',
  'fix_subtitle_overlaps',
  'sync_subtitles_to_voice',
]);
export type QcAutoFixAction = z.infer<typeof QcAutoFixActionSchema>;

export const QcFindingSchema = z.object({
  id: z.string().min(1).max(120),
  category: QcFindingCategorySchema,
  severity: IssueSeveritySchema,
  timeSec: z.number().finite().min(0),
  timecode: z.string().min(1).max(32),
  title: z.string().min(1).max(300),
  detail: z.string().min(1).max(2000),
  autoFixable: z.boolean(),
  autoFixAction: QcAutoFixActionSchema,
  clipId: z.string().max(120).optional(),
});
export type QcFinding = z.infer<typeof QcFindingSchema>;

export const QcReportSchema = z.object({
  verdict: QcVerdictSchema,
  checkedAt: z.string().min(1).max(64),
  summary: z.string().min(1).max(1000),
  metrics: z.object({
    width: z.number().int().min(0),
    height: z.number().int().min(0),
    targetWidth: z.number().int().min(1),
    targetHeight: z.number().int().min(1),
    durationSec: z.number().finite().min(0),
    edlDurationSec: z.number().finite().min(0),
    durationDeltaSec: z.number().finite().min(0),
    hasAudioStream: z.boolean(),
    meanVolumeDb: z.number().finite().nullable(),
    maxVolumeDb: z.number().finite().nullable(),
    subtitleCount: z.number().int().min(0),
  }),
  findings: z.array(QcFindingSchema).max(100),
});
export type QcReport = z.infer<typeof QcReportSchema>;


export function hasValidMusicLicenseProof(assetSource?: string | null): boolean {
  const source = (assetSource ?? '').trim();
  const lower = source.toLowerCase();
  const id = source.match(/\bID:\s*([^|]+)/i)?.[1]?.trim() ?? '';
  const downloaded =
    source.match(/\b(?:Downloaded|Dibuat|Generated):\s*(\d{4}-\d{2}-\d{2})\b/i)?.[1] ?? '';
  const hasRealId = id.length >= 3 && !/^(yal-|placeholder|contoh|dummy|test)/i.test(id);
  const hasDate = downloaded.length === 10 && !Number.isNaN(Date.parse(downloaded));
  const youtubeLibrary =
    lower.includes('youtube audio library') &&
    lower.includes('attribution not required') &&
    hasRealId &&
    hasDate;
  const credit = source.match(/credit(?: cc-by)?:\s*([^|]+)/i)?.[1]?.trim() ?? '';
  const ccBy = lower.includes('cc-by') && credit.length >= 3 && hasDate;
  // Musik yang benar-benar dibuat lewat ElevenLabs: sumbernya tercatat
  // beserta ID aset hasil generate + tanggal pembuatan. Prompt rencana
  // produksi saja ("Musik ElevenLabs: <prompt>") BUKAN bukti dan tetap gagal.
  const elevenLabs = lower.includes('elevenlabs') && hasRealId && hasDate;
  // File musik yang diunggah user sendiri beserta pernyataan hak milik
  // pengunggah (dicentang di UI saat unggah) + ID aset + tanggal unggah.
  // Pernyataan sepihak tanpa ID/tanggal tetap gagal.
  const ownMusic =
    lower.includes('musik sendiri') &&
    lower.includes('hak milik pengunggah') &&
    hasRealId &&
    hasDate;
  return youtubeLibrary || ccBy || elevenLabs || ownMusic;
}

/**
 * Catatan sumber jujur untuk musik yang selesai dibuat lewat API ElevenLabs.
 * Distempel ke assetSource klip musik saat audio hasil generate terpasang,
 * agar lolos bukti lisensi dan kreditnya masuk metadata upload. Model
 * berasal dari Pengaturan Model (tidak di-hardcode di sini).
 */
export function formatElevenLabsMusicLicenseAssetSource(params: {
  assetId: string;
  model?: string | null;
  generatedAt?: string | null;
}): string {
  const clean = (value: string) => value.replace(/[|\r\n]+/g, ' ').trim().slice(0, 200);
  const datePart = (params.generatedAt ?? '').trim().slice(0, 10);
  const date =
    /^\d{4}-\d{2}-\d{2}$/.test(datePart) && !Number.isNaN(Date.parse(datePart))
      ? datePart
      : new Date().toISOString().slice(0, 10);
  const modelPart = params.model?.trim() ? ` | Model: ${clean(params.model)}` : '';
  return (
    `Musik ElevenLabs | Sumber: ElevenLabs (dibuat via API ElevenLabs)${modelPart}` +
    ` | ID: ${clean(params.assetId)} | Downloaded: ${date}` +
    ' | Credit: Musik dibuat dengan ElevenLabs'
  ).slice(0, 1000);
}

/**
 * Catatan sumber jujur untuk file musik yang diunggah user sendiri beserta
 * pernyataan hak milik pengunggah (dicentang di UI saat unggah).
 * Distempel ke assetSource klip musik saat file terpasang, agar lolos bukti
 * lisensi dan tidak diklaim sebagai musik katalog/ElevenLabs.
 */
export function formatOwnMusicLicenseAssetSource(params: {
  assetId: string;
  uploadedAt?: string | null;
}): string {
  const clean = (value: string) => value.replace(/[|\r\n]+/g, ' ').trim().slice(0, 200);
  const datePart = (params.uploadedAt ?? '').trim().slice(0, 10);
  const date =
    /^\d{4}-\d{2}-\d{2}$/.test(datePart) && !Number.isNaN(Date.parse(datePart))
      ? datePart
      : new Date().toISOString().slice(0, 10);
  return (
    'Musik sendiri | Sumber: file diunggah user, hak milik pengunggah' +
    ` | ID: ${clean(params.assetId)} | Dibuat: ${date}` +
    ' | Credit: Musik milik pengunggah'
  ).slice(0, 1000);
}

export function formatQcTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function parseFfmpegVolumeStats(logs: readonly string[]): {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
} {
  let meanVolumeDb: number | null = null;
  let maxVolumeDb: number | null = null;

  for (const line of logs) {
    const meanMatch = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(line);
    if (meanMatch) {
      const val = Number.parseFloat(meanMatch[1]);
      if (Number.isFinite(val)) meanVolumeDb = Math.max(-144, Math.min(12, val));
    }
    const maxMatch = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(line);
    if (maxMatch) {
      const val = Number.parseFloat(maxMatch[1]);
      if (Number.isFinite(val)) maxVolumeDb = Math.max(-144, Math.min(12, val));
    }
  }
  return { meanVolumeDb, maxVolumeDb };
}

function parseFrameRate(rawRate: unknown): number | undefined {
  if (typeof rawRate !== 'string' || !rawRate.trim()) return undefined;
  const parts = rawRate.split('/');
  if (parts.length === 2) {
    const num = Number.parseFloat(parts[0]);
    const den = Number.parseFloat(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const single = Number.parseFloat(rawRate);
  return Number.isFinite(single) && single > 0 ? single : undefined;
}

export function parseFfprobeJson(
  jsonText: string,
  sizeBytes: number,
  volumeStats?: { meanVolumeDb?: number | null; maxVolumeDb?: number | null }
): RenderedVideoProbe {
  const parsed = JSON.parse(jsonText) as {
    format?: { format_name?: string; duration?: string | number };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string | number;
      sample_rate?: string | number;
      channels?: number;
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');

  const formatDuration = Number.parseFloat(String(parsed.format?.duration ?? ''));
  const videoDuration = Number.parseFloat(String(video?.duration ?? ''));
  const audioDuration = Number.parseFloat(String(audio?.duration ?? ''));
  const resolvedDuration = Number.isFinite(formatDuration)
    ? formatDuration
    : Number.isFinite(videoDuration)
    ? videoDuration
    : Number.isFinite(audioDuration)
    ? audioDuration
    : 0;

  return RenderedVideoProbeSchema.parse({
    sizeBytes: Math.max(0, Math.round(sizeBytes)),
    containerFormat: String(parsed.format?.format_name ?? 'mp4').slice(0, 120),
    durationSec: roundSec(Math.max(0, resolvedDuration)),
    videoStream: {
      present: Boolean(video),
      codecName: video?.codec_name,
      width: typeof video?.width === 'number' ? video.width : undefined,
      height: typeof video?.height === 'number' ? video.height : undefined,
      fps: parseFrameRate(video?.avg_frame_rate ?? video?.r_frame_rate),
      durationSec: Number.isFinite(videoDuration) ? roundSec(Math.max(0, videoDuration)) : undefined,
    },
    audioStream: {
      present: Boolean(audio),
      codecName: audio?.codec_name,
      sampleRate: audio?.sample_rate ? Number.parseInt(String(audio.sample_rate), 10) : undefined,
      channels: typeof audio?.channels === 'number' ? audio.channels : undefined,
      durationSec: Number.isFinite(audioDuration) ? roundSec(Math.max(0, audioDuration)) : undefined,
      meanVolumeDb: volumeStats?.meanVolumeDb ?? null,
      maxVolumeDb: volumeStats?.maxVolumeDb ?? null,
    },
  });
}

/**
 * Validasi keras file output hasil render sebelum boleh dinyatakan berhasil (Tahap 3 #2):
 * - Ukuran file > 0 byte
 * - Video stream ada & resolusi sesuai target
 * - Durasi file sesuai totalDurationSec EDL (±2 detik)
 * - Audio stream wajib tersedia
 */
export function validateRenderedOutput(
  probeInput: RenderedVideoProbe,
  edlInput: EdlProject,
  target: RenderTargetSpec
): RenderValidationResult {
  const probe = RenderedVideoProbeSchema.parse(probeInput);
  const edl = EdlProjectSchema.parse(edlInput);
  const errors: string[] = [];

  if (probe.sizeBytes <= 0) {
    errors.push('File video hasil render kosong (0 byte).');
  }

  if (!probe.videoStream.present) {
    errors.push('Stream video tidak ditemukan di file hasil render.');
  } else if (
    probe.videoStream.width !== target.width ||
    probe.videoStream.height !== target.height
  ) {
    errors.push(
      `Resolusi video (${probe.videoStream.width ?? 0}x${probe.videoStream.height ?? 0}) tidak sesuai target ${target.aspectRatio} (${target.width}x${target.height}).`
    );
  }

  if (edl.totalDurationSec <= 0) {
    errors.push('Durasi EDL 0 detik; tidak ada konten timeline untuk dirender.');
  } else {
    const delta = Math.abs(probe.durationSec - edl.totalDurationSec);
    if (delta > DURATION_TOLERANCE_SEC) {
      errors.push(
        `Durasi output (${probe.durationSec.toFixed(2)}s) menyimpang ${delta.toFixed(2)}s dari EDL (${edl.totalDurationSec.toFixed(2)}s), melebihi toleransi ±${DURATION_TOLERANCE_SEC}s.`
      );
    }
  }

  if (!probe.audioStream.present) {
    errors.push('Audio stream tidak ditemukan di file video hasil render.');
  }

  return RenderValidationResultSchema.parse({
    ok: errors.length === 0,
    errors,
    targetAspectRatio: target.aspectRatio,
    targetWidth: target.width,
    targetHeight: target.height,
    expectedDurationSec: edl.totalDurationSec,
    actualDurationSec: probe.durationSec,
  });
}

/**
 * Quality Control otomatis pada file hasil render (Tahap 3 #3):
 * memeriksa resolusi, durasi, audio (ada/tidak & level), serta sinkronisasi subtitle.
 */
export function runRenderedVideoQc(
  probeInput: RenderedVideoProbe,
  edlInput: EdlProject,
  target: RenderTargetSpec,
  cuesInput?: readonly SubtitleCue[]
): QcReport {
  const probe = RenderedVideoProbeSchema.parse(probeInput);
  const edl = EdlProjectSchema.parse(edlInput);
  const cues = cuesInput ? [...cuesInput] : extractSubtitleCuesFromEdl(edl);

  const findings: QcFinding[] = [];
  let seq = 1;
  const pushFinding = (f: Omit<QcFinding, 'id' | 'timecode'>) => {
    findings.push({
      ...f,
      id: `qc_${seq++}_${f.category}`,
      timecode: formatQcTimecode(f.timeSec),
    });
  };

  // 1. Pemeriksaan Resolusi
  const actualW = probe.videoStream.width ?? 0;
  const actualH = probe.videoStream.height ?? 0;
  if (!probe.videoStream.present || probe.sizeBytes <= 0) {
    pushFinding({
      category: 'resolution',
      severity: 'high',
      timeSec: 0,
      title: 'Stream video tidak valid atau file kosong',
      detail: `File render (${probe.sizeBytes} byte) tidak memiliki stream video yang dapat diverifikasi.`,
      autoFixable: true,
      autoFixAction: 'rerender_target',
    });
  } else if (actualW !== target.width || actualH !== target.height) {
    pushFinding({
      category: 'resolution',
      severity: 'high',
      timeSec: 0,
      title: 'Resolusi tidak sesuai target platform',
      detail: `Terdeteksi ${actualW}x${actualH}, sedangkan target ${target.aspectRatio} mewajibkan ${target.width}x${target.height}.`,
      autoFixable: true,
      autoFixAction: 'rerender_target',
    });
  }

  // 2. Pemeriksaan Durasi
  const durationDelta = roundSec(Math.abs(probe.durationSec - edl.totalDurationSec));
  if (edl.totalDurationSec <= 0 || durationDelta > DURATION_TOLERANCE_SEC) {
    pushFinding({
      category: 'duration',
      severity: 'high',
      timeSec: roundSec(probe.durationSec),
      title: 'Durasi video menyimpang di luar batas ±2 detik',
      detail: `Durasi hasil render ${probe.durationSec.toFixed(2)}s vs EDL ${edl.totalDurationSec.toFixed(2)}s (selisih ${durationDelta.toFixed(2)}s).`,
      autoFixable: true,
      autoFixAction: 'adjust_edl_duration',
    });
  } else if (durationDelta > DURATION_WARNING_DELTA_SEC) {
    pushFinding({
      category: 'duration',
      severity: 'low',
      timeSec: roundSec(probe.durationSec),
      title: 'Selisih minor durasi output terhadap EDL',
      detail: `Durasi render ${probe.durationSec.toFixed(2)}s berbeda ${durationDelta.toFixed(2)}s dari EDL (${edl.totalDurationSec.toFixed(2)}s), masih dalam batas ±${DURATION_TOLERANCE_SEC}s.`,
      autoFixable: false,
      autoFixAction: 'none',
    });
  }

  // 3. Pemeriksaan Audio (ada/tidak & level)
  if (!probe.audioStream.present) {
    pushFinding({
      category: 'audio',
      severity: 'high',
      timeSec: 0,
      title: 'Audio stream tidak ditemukan',
      detail: 'Kontainer MP4 hasil render tidak mengandung track audio AAC.',
      autoFixable: true,
      autoFixAction: 'rerender_target',
    });
  } else {
    const meanDb = probe.audioStream.meanVolumeDb ?? null;
    const maxDb = probe.audioStream.maxVolumeDb ?? null;
    const hasAttachedAudioAssets = edl.clips.some(
      (c) =>
        (c.track === 'voice' || c.track === 'music' || c.track === 'sfx' || c.track === 'video') &&
        Boolean(c.assetId)
    );

    if (maxDb !== null && maxDb > CLIPPING_MAX_DB_THRESHOLD) {
      pushFinding({
        category: 'audio',
        severity: 'medium',
        timeSec: 0,
        title: 'Potensi kliping audio (puncak mendekati 0 dBFS)',
        detail: `Level puncak audio terukur ${maxDb.toFixed(1)} dB (di atas ambang aman ${CLIPPING_MAX_DB_THRESHOLD} dB).`,
        autoFixable: true,
        autoFixAction: 'normalize_audio_level',
      });
    } else if (meanDb !== null && meanDb <= SILENT_MEAN_DB_THRESHOLD) {
      pushFinding({
        category: 'audio',
        severity: 'medium',
        timeSec: 0,
        title: 'Track audio senyap / tidak terdengar',
        detail: `Rata-rata volume terukur ${meanDb.toFixed(1)} dB (<= ${SILENT_MEAN_DB_THRESHOLD} dB). ${
          hasAttachedAudioAssets
            ? 'Periksa status bisu (mute) / volume mixer pada klip & track audio.'
            : 'Belum ada aset suara/TTS terpasang; render memakai audio hening AAC.'
        }`,
        autoFixable: hasAttachedAudioAssets,
        autoFixAction: hasAttachedAudioAssets ? 'normalize_audio_level' : 'none',
      });
    } else if (meanDb !== null && meanDb < LOW_MEAN_DB_THRESHOLD) {
      pushFinding({
        category: 'audio',
        severity: 'low',
        timeSec: 0,
        title: 'Level audio rata-rata agak pelan',
        detail: `Rata-rata volume terukur ${meanDb.toFixed(1)} dB (disarankan di antara -24 dB sampai -12 dB).`,
        autoFixable: true,
        autoFixAction: 'normalize_audio_level',
      });
    }
  }

  // 4. Pemeriksaan Subtitle Tersinkron & Drift Kumulatif
  const voiceClips = edl.clips
    .filter((c) => c.track === 'voice')
    .slice()
    .sort((a, b) => a.startSec - b.startSec);

  const textClips = edl.clips
    .filter((c) => c.track === 'text' && Boolean(c.text?.trim()))
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.layer - b.layer);

  if (cues.length === 0) {
    if (voiceClips.length > 0) {
      pushFinding({
        category: 'subtitle',
        severity: 'medium',
        timeSec: 0,
        title: 'Subtitle belum tersedia untuk segmen narasi',
        detail: `Terdapat ${voiceClips.length} klip narasi voice tetapi track teks layar/subtitle masih kosong.`,
        autoFixable: false,
        autoFixAction: 'none',
      });
    }
  } else {
    const effectiveEnd = Math.max(probe.durationSec, 0.1);
    let runningCumulativeDrift = 0;
    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i];
      const clipId = textClips[i]?.id;

      if (cue.startSec >= effectiveEnd) {
        pushFinding({
          category: 'subtitle',
          severity: 'high',
          timeSec: roundSec(cue.startSec),
          title: `Subtitle #${cue.index} berada di luar durasi video`,
          detail: `Cue "${cue.text.slice(0, 48)}" mulai pada ${cue.startSec.toFixed(2)}s, melewati akhir video (${effectiveEnd.toFixed(2)}s).`,
          autoFixable: true,
          autoFixAction: 'clamp_subtitles_to_duration',
          clipId,
        });
      } else if (cue.endSec > effectiveEnd + 0.5) {
        pushFinding({
          category: 'subtitle',
          severity: 'medium',
          timeSec: roundSec(cue.endSec),
          title: `Subtitle #${cue.index} melewati akhir video`,
          detail: `Cue "${cue.text.slice(0, 48)}" berakhir pada ${cue.endSec.toFixed(2)}s sementara durasi video ${effectiveEnd.toFixed(2)}s.`,
          autoFixable: true,
          autoFixAction: 'clamp_subtitles_to_duration',
          clipId,
        });
      }

      if (i < cues.length - 1) {
        const nextCue = cues[i + 1];
        if (cue.endSec > nextCue.startSec + 0.05) {
          pushFinding({
            category: 'subtitle',
            severity: 'medium',
            timeSec: roundSec(nextCue.startSec),
            title: `Subtitle #${cue.index} tumpang tindih dengan #${nextCue.index}`,
            detail: `Cue #${cue.index} berakhir pada ${cue.endSec.toFixed(2)}s sebelum cue #${nextCue.index} selesai/mulai (${nextCue.startSec.toFixed(2)}s).`,
            autoFixable: true,
            autoFixAction: 'fix_subtitle_overlaps',
            clipId,
          });
        }
      }

      const matchedVoice =
        (cue.voiceClipId ? voiceClips.find((v) => v.id === cue.voiceClipId) : undefined) ??
        (cue.sourceRef ? voiceClips.find((v) => v.sourceRef === cue.sourceRef) : undefined) ??
        voiceClips[i];
      if (matchedVoice) {
        let expectedStart = matchedVoice.startSec;
        let expectedDuration = matchedVoice.durationSec;

        if (matchedVoice.sentenceTimestamps && matchedVoice.sentenceTimestamps.length > 0) {
          const matchedSentence =
            (cue.sentenceIndex !== undefined
              ? matchedVoice.sentenceTimestamps[cue.sentenceIndex]
              : undefined) ??
            matchedVoice.sentenceTimestamps.find((st) => st.sentence.trim() === cue.text.trim()) ??
            matchedVoice.sentenceTimestamps.reduce((best, st) => {
              const dist = Math.abs(st.startSec - cue.startSec);
              const bestDist = Math.abs(best.startSec - cue.startSec);
              return dist < bestDist ? st : best;
            });
          if (matchedSentence) {
            expectedStart = matchedSentence.startSec;
            expectedDuration = matchedSentence.durationSec;
          }
        }

        const startGap = Math.abs(cue.startSec - expectedStart);
        const durGap = Math.abs(cue.endSec - cue.startSec - expectedDuration);
        runningCumulativeDrift += cue.startSec - expectedStart;
        const absCumulativeDrift = Math.abs(runningCumulativeDrift);
        if (
          startGap > SYNC_SEGMENT_TOLERANCE_SEC ||
          durGap > SYNC_SEGMENT_TOLERANCE_SEC ||
          absCumulativeDrift > SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC
        ) {
          pushFinding({
            category: 'subtitle',
            severity: 'high',
            timeSec: roundSec(cue.startSec),
            title: `Subtitle #${cue.index} tidak sinkron (toleransi >${SYNC_SEGMENT_TOLERANCE_SEC}s atau drift kumulatif >${SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC}s)`,
            detail: `Subtitle (${cue.startSec.toFixed(1)}s–${cue.endSec.toFixed(1)}s) bergeser ${startGap.toFixed(2)}s dari rujukan voice (${expectedStart.toFixed(1)}s), drift kumulatif ${absCumulativeDrift.toFixed(2)}s.`,
            autoFixable: true,
            autoFixAction: 'sync_subtitles_to_voice',
            clipId,
          });
        }
      }
    }

    // Validasi tambahan sinkronisasi track text vs voice clips (bila subtitle utama memakai timestamp kalimat)
    if (cues.some((c) => c.fromSentenceTimestamp) && textClips.length > 0 && voiceClips.length > 0) {
      let textCumDrift = 0;
      for (let ti = 0; ti < textClips.length; ti += 1) {
        const tClip = textClips[ti];
        const vClip =
          (tClip.sourceRef ? voiceClips.find((v) => v.sourceRef === tClip.sourceRef) : undefined) ??
          voiceClips[ti];
        if (!vClip) continue;
        // Subtitle satu adegan dapat menaungi >1 dialog: bandingkan ke
        // rentang gabungan dialog yang tumpang tindih, bukan dialog pertama
        // saja (itu membuat adegan multi-dialog sah selalu REJECT).
        const overlappingVoices = voiceClips.filter(
          (v) =>
            v.startSec < tClip.startSec + tClip.durationSec &&
            v.startSec + v.durationSec > tClip.startSec
        );
        const spanVoices = overlappingVoices.length > 0 ? overlappingVoices : [vClip];
        const expectedStart = Math.min(...spanVoices.map((v) => v.startSec));
        const expectedEnd = Math.max(...spanVoices.map((v) => v.startSec + v.durationSec));
        const startGap = Math.abs(tClip.startSec - expectedStart);
        const durGap = Math.abs(tClip.durationSec - (expectedEnd - expectedStart));
        textCumDrift += tClip.startSec - expectedStart;
        const absTextDrift = Math.abs(textCumDrift);
        if (
          startGap > SYNC_SEGMENT_TOLERANCE_SEC ||
          durGap > SYNC_SEGMENT_TOLERANCE_SEC ||
          absTextDrift > SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC
        ) {
          pushFinding({
            category: 'subtitle',
            severity: 'high',
            timeSec: roundSec(tClip.startSec),
            title: `Klip teks #${ti + 1} tidak sinkron dengan narasi voice (toleransi >${SYNC_SEGMENT_TOLERANCE_SEC}s / drift >${SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC}s)`,
            detail: `Klip teks "${tClip.label || tClip.id}" bergeser ${startGap.toFixed(2)}s dari klip voice, drift kumulatif ${absTextDrift.toFixed(2)}s.`,
            autoFixable: true,
            autoFixAction: 'sync_subtitles_to_voice',
            clipId: tClip.id,
          });
        }
      }
    }
  }

  // 4b. Pemeriksaan Sinkronisasi Visual Shot terikat kalimat terhadap timestamp TTS
  const allVoiceSentences = voiceClips.flatMap((v) => v.sentenceTimestamps ?? []);
  if (allVoiceSentences.length > 0) {
    const visualClips = edl.clips
      .filter((c) => (c.track === 'video' || c.track === 'image') && Boolean(c.boundSentenceRange))
      .slice()
      .sort((a, b) => a.startSec - b.startSec);

    let visualCumDrift = 0;
    for (const vClip of visualClips) {
      const range = vClip.boundSentenceRange!;
      const startSt = allVoiceSentences[range.startSentenceIndex];
      const endSt = allVoiceSentences[range.endSentenceIndex];
      if (!startSt || !endSt) continue;

      const expectedStart = startSt.startSec;
      const expectedDur = Math.max(0.1, endSt.endSec - startSt.startSec);
      const startGap = Math.abs(vClip.startSec - expectedStart);
      const durGap = Math.abs(vClip.durationSec - expectedDur);
      visualCumDrift += vClip.startSec - expectedStart;
      const absVisualDrift = Math.abs(visualCumDrift);

      if (
        startGap > SYNC_SEGMENT_TOLERANCE_SEC ||
        durGap > SYNC_SEGMENT_TOLERANCE_SEC ||
        absVisualDrift > SYNC_CUMULATIVE_DRIFT_TOLERANCE_SEC
      ) {
        pushFinding({
          category: 'duration',
          severity: 'high',
          timeSec: roundSec(vClip.startSec),
          title: `Visual "${vClip.label || vClip.id}" tidak sinkron dengan timestamp kalimat TTS`,
          detail: `Shot visual (${vClip.startSec.toFixed(2)}s, durasi ${vClip.durationSec.toFixed(2)}s) menyimpang dari rentang kalimat #${range.startSentenceIndex + 1}–#${range.endSentenceIndex + 1} (${expectedStart.toFixed(2)}s, durasi ${expectedDur.toFixed(2)}s).`,
          autoFixable: false,
          autoFixAction: 'none',
          clipId: vClip.id,
        });
      }
    }
  }

  // 5. Pemeriksaan Checklist QA Final (QA_FINAL_CHECKLIST: Musik, Label AI, Kebijakan)
  const musicClips = edl.clips.filter((c) => c.track === 'music');
  const musicItem = QA_FINAL_CHECKLIST.find((item) => item.category === 'music_license');
  for (const musicClip of musicClips) {
    if (!hasValidMusicLicenseProof(musicClip.assetSource)) {
      pushFinding({
        category: 'audio',
        severity: 'high',
        timeSec: musicClip.startSec,
        title: `${musicItem?.title ?? 'Lisensi Musik'} - Bukti Lisensi Tidak Tercatat`,
        detail: `Klip musik "${musicClip.label || musicClip.id}" tanpa bukti lisensi asli tercatat. Untuk musik katalog YouTube Audio Library: isi ID lagu asli (bukan placeholder YAL-*), URL, dan tanggal unduh asli pada panel Katalog Musik di halaman Rakit Video, lalu simpan bukti lisensinya. Alternatif: CC-BY dengan kredit + tanggal, atau ElevenLabs hasil generate dengan ID + tanggal. Prompt atau URL generik saja tidak cukup untuk lolos QA.`,
        autoFixable: false,
        autoFixAction: 'none',
        clipId: musicClip.id,
      });
    }
  }

  const aiLabelItem = QA_FINAL_CHECKLIST.find((item) => item.category === 'ai_label');
  if (aiLabelItem && !edl.aiLabelConfirmed) {
    pushFinding({
      category: 'subtitle',
      severity: 'high',
      timeSec: 0,
      title: `${aiLabelItem.title}: Belum Dikonfirmasi`,
      detail: aiLabelItem.description,
      autoFixable: false,
      autoFixAction: 'none',
    });
  }

  const contentPolicyItem = QA_FINAL_CHECKLIST.find((item) => item.category === 'content_policy');
  if (contentPolicyItem && !edl.contentPolicyConfirmed) {
    pushFinding({
      category: 'subtitle',
      severity: 'high',
      timeSec: 0,
      title: `${contentPolicyItem.title}: Belum Dikonfirmasi`,
      detail: contentPolicyItem.description,
      autoFixable: false,
      autoFixAction: 'none',
    });
  }

  // 6. Kejujuran audio mock: valid untuk pengujian pipeline, wajib dicatat sebagai warning non-fatal
  if (hasMockTtsInEdl(edl)) {
    pushFinding({
      category: 'audio',
      severity: 'medium',
      timeSec: 0,
      title: 'Audio narasi mock — bukan suara asli',
      detail:
        'Timeline memakai audio placeholder [SIMULASI MOCK] (audio narasi mock — bukan suara asli). Audio ini valid untuk pengujian pipeline, tetapi ganti ke TTS OpenRouter atau rekaman asli sebelum publikasi.',
      autoFixable: false,
      autoFixAction: 'none',
    });
  }

  let verdict: QcVerdict = 'PASS';
  if (findings.some((f) => f.severity === 'high')) {
    verdict = 'REJECT';
  } else if (findings.length > 0) {
    verdict = 'PASS WITH WARNINGS';
  }

  const summary =
    verdict === 'PASS'
      ? `Semua pemeriksaan QC lolos (${actualW}x${actualH}, ${probe.durationSec.toFixed(1)}s, audio & ${cues.length} subtitle tersinkron).`
      : verdict === 'PASS WITH WARNINGS'
      ? `QC selesai dengan ${findings.length} peringatan non-fatal. Periksa daftar temuan sebelum publikasi.`
      : `QC menolak output (${findings.filter((f) => f.severity === 'high').length} temuan berat). Perbaiki masalah lalu render ulang.`;

  return QcReportSchema.parse({
    verdict,
    checkedAt: new Date().toISOString(),
    summary,
    metrics: {
      width: actualW,
      height: actualH,
      targetWidth: target.width,
      targetHeight: target.height,
      durationSec: probe.durationSec,
      edlDurationSec: edl.totalDurationSec,
      durationDeltaSec: durationDelta,
      hasAudioStream: probe.audioStream.present,
      meanVolumeDb: probe.audioStream.meanVolumeDb ?? null,
      maxVolumeDb: probe.audioStream.maxVolumeDb ?? null,
      subtitleCount: cues.length,
    },
    findings,
  });
}

/**
 * Menerapkan perbaikan otomatis pada EDL untuk temuan QC yang `autoFixable`.
 */
export function applyQcAutoFixToEdl(
  edlInput: EdlProject,
  finding: QcFinding,
  renderedDurationSec?: number
): EdlProject {
  const edl = EdlProjectSchema.parse(edlInput);
  if (!finding.autoFixable || finding.autoFixAction === 'none') {
    return edl;
  }

  let nextClips: EdlClip[] = edl.clips.map((c) => ({ ...c }));
  let nextTrackAudio = edl.trackAudio ? { ...edl.trackAudio } : { ...DEFAULT_TRACK_AUDIO };

  if (finding.autoFixAction === 'clamp_subtitles_to_duration') {
    const capSec = Math.max(0.2, renderedDurationSec ?? edl.totalDurationSec);
    nextClips = nextClips
      .filter((c) => c.track !== 'text' || c.startSec < capSec - 0.1)
      .map((c) => {
        if (c.track !== 'text') return c;
        const maxDur = roundSec(Math.max(0.1, capSec - c.startSec));
        if (c.durationSec > maxDur) {
          return EdlClipSchema.parse({ ...c, durationSec: maxDur });
        }
        return c;
      });
  } else if (finding.autoFixAction === 'fix_subtitle_overlaps') {
    const textSorted = nextClips
      .filter((c) => c.track === 'text')
      .sort((a, b) => a.startSec - b.startSec || a.layer - b.layer);
    const trimmedDurations = new Map<string, number>();
    for (let i = 0; i < textSorted.length - 1; i += 1) {
      const curr = textSorted[i];
      const next = textSorted[i + 1];
      if (curr.startSec + curr.durationSec > next.startSec) {
        const clamped = roundSec(Math.max(0.1, next.startSec - curr.startSec));
        trimmedDurations.set(curr.id, clamped);
      }
    }
    nextClips = nextClips.map((c) => {
      const updatedDur = trimmedDurations.get(c.id);
      if (updatedDur === undefined) return c;
      return EdlClipSchema.parse({ ...c, durationSec: updatedDur });
    });
  } else if (finding.autoFixAction === 'sync_subtitles_to_voice') {
    const voiceSorted = nextClips
      .filter((c) => c.track === 'voice')
      .sort((a, b) => a.startSec - b.startSec);
    let textIdx = 0;
    nextClips = nextClips.map((c) => {
      if (c.track !== 'text') return c;
      const matchedVoice =
        (c.sourceRef ? voiceSorted.find((v) => v.sourceRef === c.sourceRef) : undefined) ??
        voiceSorted[textIdx];
      textIdx += 1;
      if (!matchedVoice) return c;
      return EdlClipSchema.parse({
        ...c,
        startSec: matchedVoice.startSec,
        durationSec: matchedVoice.durationSec,
      });
    });
  } else if (finding.autoFixAction === 'normalize_audio_level') {
    nextTrackAudio = {
      video: { ...(nextTrackAudio.video ?? DEFAULT_TRACK_AUDIO.video), volume: 0.9, muted: false },
      voice: { ...(nextTrackAudio.voice ?? DEFAULT_TRACK_AUDIO.voice), volume: 1.0, muted: false },
      music: { ...(nextTrackAudio.music ?? DEFAULT_TRACK_AUDIO.music), volume: 0.35, muted: false },
      sfx: { ...(nextTrackAudio.sfx ?? DEFAULT_TRACK_AUDIO.sfx), volume: 0.75, muted: false },
    };
    nextClips = nextClips.map((c) => {
      if (c.track === 'voice' || c.track === 'music' || c.track === 'sfx' || c.track === 'video') {
        const prevAudio = c.audio ?? { volume: 1, muted: false, fadeInSec: 0, fadeOutSec: 0 };
        return EdlClipSchema.parse({
          ...c,
          audio: {
            ...prevAudio,
            muted: false,
            volume: Math.min(1.0, Math.max(0.5, prevAudio.volume || 1.0)),
          },
        });
      }
      return c;
    });
  } else if (finding.autoFixAction === 'adjust_edl_duration') {
    const targetEnd = Math.max(1, renderedDurationSec ?? edl.totalDurationSec);
    nextClips = nextClips.map((c) => {
      if (c.startSec + c.durationSec > targetEnd) {
        const nextDur = roundSec(Math.max(0.1, targetEnd - c.startSec));
        return EdlClipSchema.parse({ ...c, durationSec: nextDur });
      }
      return c;
    });
  }

  return EdlProjectSchema.parse({
    ...edl,
    trackAudio: nextTrackAudio,
    clips: nextClips,
    totalDurationSec: computeEdlTotalDuration(nextClips),
    updatedAt: new Date().toISOString(),
  });
}

export interface FinalQaBlockingResult {
  blocked: boolean;
  verdict: QcVerdict;
  reasons: string[];
}

/**
 * Mengevaluasi apakah gerbang QA final memblokir workflow/pipeline (bukan sekadar peringatan).
 * Memblokir bila qcReport berstatus REJECT atau ada item QA_FINAL_CHECKLIST wajib yang belum terpenuhi.
 */
export function evaluateFinalQaBlocking(params: {
  qcReport?: QcReport | null;
  edl?: EdlProject | null;
}): FinalQaBlockingResult {
  const reasons: string[] = [];

  if (params.qcReport) {
    // Temuan berat memblokir walau verdict tercatat bukan REJECT (data QC
    // tidak konsisten tidak boleh meloloskan final).
    const highFindings = params.qcReport.findings.filter((f) => f.severity === 'high');
    if (highFindings.length > 0) {
      for (const f of highFindings) {
        reasons.push(f.title);
      }
    } else if (params.qcReport.verdict === 'REJECT') {
      reasons.push(params.qcReport.summary);
    }
  }

  if (params.edl) {
    const musicClips = params.edl.clips.filter((c) => c.track === 'music');
    for (const musicClip of musicClips) {
      if (!hasValidMusicLicenseProof(musicClip.assetSource) && !reasons.some((r) => r.includes('Lisensi Musik'))) {
        reasons.push('Lisensi Musik belum tercatat pada klip musik: lengkapi ID lagu asli (bukan placeholder YAL-*), URL, dan tanggal unduh asli pada panel Katalog Musik di halaman Rakit Video (atau bukti CC-BY/ElevenLabs hasil generate).');
      }
    }
    if (!params.edl.aiLabelConfirmed && !reasons.some((r) => r.includes('Label AI'))) {
      reasons.push('Konfirmasi Label AI / Konten Sintetis belum dicentang.');
    }
    if (!params.edl.contentPolicyConfirmed && !reasons.some((r) => r.includes('Kebijakan Konten'))) {
      reasons.push('Konfirmasi Kepatuhan Kebijakan Konten AI YouTube belum dicentang.');
    }
  }

  const blocked = reasons.length > 0 || params.qcReport?.verdict === 'REJECT';
  const verdict: QcVerdict = blocked
    ? 'REJECT'
    : params.qcReport?.verdict ?? 'PASS';

  return {
    blocked,
    verdict,
    reasons: Array.from(new Set(reasons)),
  };
}

export interface ExportGateResult {
  /** Export final terblokir bila ada alasan apa pun. */
  finalBlocked: boolean;
  reasons: string[];
  /** Draft berlabel boleh diunduh selama file render ada (bukan untuk publikasi). */
  draftAllowed: boolean;
}

/**
 * Gerbang export MP4 final. Final diblokir bila: belum ada render/QC/EDL,
 * QC REJECT/temuan berat (termasuk checklist QA final), Shorts QA gagal
 * atau belum dicek untuk target Shorts/TikTok, render basi (EDL/proyek
 * berubah setelah render), aset visual belum terpasang/ada celah timeline
 * (slate), aset tertaut hilang dari IndexedDB atau jenisnya salah, audio
 * voice/musik/SFX belum terpasang atau mute/volume 0 (senyap walau track
 * lain terdengar), level audio render senyap/belum terverifikasi, atau
 * audio mock. Unduhan draft tetap tersedia berlabel selama file render ada.
 */
export function evaluateExportGate(params: {
  hasRenderedVideo: boolean;
  renderStale?: boolean;
  qcReport?: QcReport | null;
  edl?: EdlProject | null;
  shortsQaStatus?: 'pass' | 'fail' | null;
  isShortFormTarget?: boolean;
  /** Aset yang benar-benar ada di IndexedDB proyek ini; bila diberikan,
   *  assetId yang tidak ditemukan/jenisnya salah = aset hilang. */
  availableAssets?: readonly { id: string; kind?: string }[] | null;
}): ExportGateResult {
  const reasons: string[] = [];
  if (!params.hasRenderedVideo) reasons.push('Video belum dirender.');
  if (!params.qcReport) reasons.push('Laporan QC render belum tersedia.');
  if (!params.edl) reasons.push('EDL proyek belum tersedia, final tidak bisa diverifikasi.');
  reasons.push(...evaluateFinalQaBlocking({ qcReport: params.qcReport, edl: params.edl }).reasons);
  if (params.isShortFormTarget && params.shortsQaStatus === 'fail') {
    reasons.push('Shorts QA gagal untuk target Shorts/TikTok.');
  } else if (params.isShortFormTarget && params.shortsQaStatus !== 'pass') {
    reasons.push('Shorts QA belum dicek untuk target Shorts/TikTok.');
  }
  if (params.renderStale) reasons.push('Render basi: EDL berubah setelah render terakhir, render ulang wajib.');
  const edl = params.edl;
  if (edl) {
    const visualClips = edl.clips.filter((c) => c.track === 'video' || c.track === 'image');
    const slateClips = visualClips.filter((c) => !c.assetId);
    if (visualClips.length === 0) {
      reasons.push('Aset visual belum terpasang: tidak ada klip visual di timeline (slate).');
    } else if (slateClips.length > 0) {
      reasons.push(`Aset visual belum terpasang pada ${slateClips.length} klip (slate/placeholder).`);
    } else if (edl.totalDurationSec > 0) {
      // Celah timeline tanpa klip visual dirender sebagai slate netral.
      const intervals = visualClips
        .map((c) => [Math.max(0, c.startSec), Math.min(edl.totalDurationSec, c.startSec + c.durationSec)] as const)
        .filter(([a, b]) => b > a)
        .sort((a, b) => a[0] - b[0]);
      let coveredUntil = 0;
      let hasGap = intervals.length === 0;
      for (const [start, end] of intervals) {
        if (start > coveredUntil + 0.05) hasGap = true;
        coveredUntil = Math.max(coveredUntil, end);
      }
      if (coveredUntil < edl.totalDurationSec - 0.05) hasGap = true;
      if (hasGap) {
        reasons.push('Ada celah timeline tanpa klip visual yang dirender sebagai slate.');
      }
    }
    const audioClips = edl.clips.filter(
      (c) => c.track === 'voice' || c.track === 'music' || c.track === 'sfx'
    );
    if (audioClips.some((c) => c.track === 'voice' && !c.assetId)) {
      reasons.push('Audio narasi belum terpasang pada sebagian klip voice (hasil senyap).');
    }
    if (audioClips.some((c) => c.track === 'music' && !c.assetId)) {
      reasons.push('File musik belum terpasang pada klip musik (hasil senyap).');
    }
    if (audioClips.some((c) => c.track === 'sfx' && !c.assetId)) {
      reasons.push('File SFX belum terpasang pada klip SFX (hasil senyap).');
    }
    // Mute/volume 0 pada klip atau track audio = senyap, walau musik/track
    // lain membuat level rata-rata render tetap terdengar.
    const silentAudio = audioClips.some((c) => {
      const trackLevel = edl.trackAudio?.[c.track];
      return (
        c.audio?.muted === true ||
        c.audio?.volume === 0 ||
        trackLevel?.muted === true ||
        trackLevel?.volume === 0
      );
    });
    if (silentAudio) {
      reasons.push('Sebagian audio voice/musik/SFX mute atau volume 0 (hasil senyap).');
    }
    if (params.availableAssets) {
      const byId = new Map(params.availableAssets.map((a) => [a.id, a]));
      const missing = edl.clips.filter((c) => {
        if (!c.assetId) return false;
        const asset = byId.get(c.assetId);
        if (!asset) return true;
        if (c.track === 'video' || c.track === 'image') {
          return asset.kind !== 'video' && asset.kind !== 'image';
        }
        if (c.track === 'voice' || c.track === 'music' || c.track === 'sfx') {
          return asset.kind !== 'audio';
        }
        return false;
      });
      if (missing.length > 0) {
        reasons.push(
          `Aset hilang dari IndexedDB proyek ini atau jenisnya salah pada ${missing.length} klip (${missing
            .map((c) => c.label || c.id)
            .join(', ')}); render memakai slate/senyap untuk klip itu.`
        );
      }
    }
    if (hasMockTtsInEdl(edl)) {
      reasons.push('Audio narasi masih mock [SIMULASI MOCK], bukan suara asli.');
    }
  }
  const qc = params.qcReport;
  if (qc && !qc.metrics.hasAudioStream) {
    reasons.push('Audio hasil render senyap/tidak ada.');
  } else if (qc && qc.metrics.meanVolumeDb === null) {
    reasons.push('Level audio hasil render belum terverifikasi (senyap tidak bisa disingkirkan).');
  } else if (qc && qc.metrics.meanVolumeDb !== null && qc.metrics.meanVolumeDb <= SILENT_MEAN_DB_THRESHOLD) {
    reasons.push('Audio hasil render senyap/tidak ada.');
  }
  const unique = Array.from(new Set(reasons));
  return { finalBlocked: unique.length > 0, reasons: unique, draftAllowed: params.hasRenderedVideo };
}

/**
 * Mengubah status PipelineRun menjadi 'blocked' dan menghentikan progres ketika QA Final menolak.
 */
export function applyFinalQaBlockToRun(
  run: PipelineRun,
  reasons: readonly string[]
): PipelineRun {
  const reasonText =
    reasons.length > 0
      ? `Gerbang QA Final memblokir paket: ${reasons.join('; ')}`
      : 'Gerbang QA Final memblokir paket.';
  return {
    ...run,
    pendingRevision: undefined,
    status: 'blocked',
    steps: {
      ...run.steps,
      compliance: {
        ...run.steps.compliance,
        status: 'failed',
        error: reasonText.slice(0, 2000),
      },
    },
  };
}
