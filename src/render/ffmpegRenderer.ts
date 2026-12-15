import type { FFmpeg } from '@ffmpeg/ffmpeg';
import {
  COLOR_PRESET_VALUES,
  DEFAULT_CLIP_AUDIO,
  DEFAULT_CLIP_COLOR_GRADING,
  DEFAULT_CLIP_MOTION,
  DEFAULT_CLIP_TEXT_STYLE,
  DEFAULT_TRACK_AUDIO,
  resolveTargetRenderDimensions,
  type EdlAspectRatio,
  type EdlClip,
  type EdlClipColorGrading,
  type EdlProject,
  type EdlRenderResolutionTier,
  type RenderTargetSpec,
} from '../../shared/edl';
import {
  parseFfmpegVolumeStats,
  parseFfprobeJson,
  runRenderedVideoQc,
  validateRenderedOutput,
  type QcReport,
  type RenderedVideoProbe,
  type RenderValidationResult,
} from '../../shared/renderQc';
import { getAsset } from '../state/assetManager';
import {
  extractSubtitleCuesFromEdl,
  type SubtitleCue,
} from '../../shared/subtitles';

/**
 * Cue subtitle TERBAKAR pada render: sumber yang sama persis dengan
 * SRT/ASS (extractSubtitleCuesFromEdl — timestamp per kalimat bila ada),
 * bukan klip teks per adegan. Teks/waktu yang terbakar = teks/waktu SRT/ASS.
 */
export function burnedSubtitleCues(edl: EdlProject): SubtitleCue[] {
  return extractSubtitleCuesFromEdl(edl).filter(
    (cue) => cue.text.trim().length > 0 && cue.endSec > cue.startSec
  );
}

export interface RenderProgressInfo {
  percent: number;
  step: string;
}

export interface RenderEdlParams {
  edl: EdlProject;
  aspectRatio?: EdlAspectRatio;
  tier?: EdlRenderResolutionTier;
}

export interface RenderSuccessResult {
  blob: Blob;
  mimeType: 'video/mp4';
  fileName: string;
  target: RenderTargetSpec;
  probe: RenderedVideoProbe;
  validation: RenderValidationResult;
  qcReport: QcReport;
  logs: string[];
}

export type RenderRunnerFn = (
  params: RenderEdlParams,
  options?: {
    signal?: AbortSignal;
    onProgress?: (info: RenderProgressInfo) => void;
  }
) => Promise<RenderSuccessResult>;

export class RenderOutputValidationError extends Error {
  readonly validation: RenderValidationResult;
  readonly qcReport: QcReport;
  readonly probe: RenderedVideoProbe;
  readonly logs: string[];

  constructor(
    message: string,
    details: {
      validation: RenderValidationResult;
      qcReport: QcReport;
      probe: RenderedVideoProbe;
      logs: string[];
    }
  ) {
    super(message);
    this.name = 'RenderOutputValidationError';
    this.validation = details.validation;
    this.qcReport = details.qcReport;
    this.probe = details.probe;
    this.logs = details.logs;
  }
}

export class RenderCancelledError extends Error {
  constructor(message = 'Proses render video dibatalkan oleh pengguna.') {
    super(message);
    this.name = 'RenderCancelledError';
  }
}

interface VisualSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
  clip: EdlClip | null;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RenderCancelledError();
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 4);
}

function hexToRgba(hex: string | undefined, alpha: number): string {
  const clean = (hex && /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : '#020617').slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0.72));
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

async function canvasToPngUint8Array(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Gagal membuat gambar PNG dari kanvas browser.'));
      },
      'image/png'
    );
  });
  const ab = await blob.arrayBuffer();
  return new Uint8Array(ab);
}

async function renderSlatePngBytes(
  width: number,
  height: number,
  heading: string,
  subtext: string
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Konteks Canvas 2D tidak tersedia untuk membuat slate visual.');
  }

  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, width, height);

  const pad = Math.round(Math.min(width, height) * 0.05);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = Math.max(2, Math.round(width / 360));
  ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

  const headSize = Math.max(18, Math.round(width * 0.032));
  const bodySize = Math.max(16, Math.round(width * 0.028));

  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${headSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(heading, width / 2, height / 2 - bodySize * 1.4);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `500 ${bodySize}px sans-serif`;
  const lines = wrapTextLines(ctx, subtext, width - pad * 4);
  lines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, height / 2 + idx * (bodySize * 1.35));
  });

  return canvasToPngUint8Array(canvas);
}

async function renderSubtitleOverlayPngBytes(
  width: number,
  height: number,
  cue: SubtitleCue
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Konteks Canvas 2D tidak tersedia untuk membuat overlay subtitle.');
  }

  ctx.clearRect(0, 0, width, height);

  const content = cue.text.trim();
  if (!content) {
    return canvasToPngUint8Array(canvas);
  }

  const style = { ...DEFAULT_CLIP_TEXT_STYLE, ...(cue.textStyle ?? {}) };
  const weightNum = style.fontWeight === 'normal' ? '400' : '700';
  const scaleFactor = Math.max(1.4, height / 568);
  const fontSize = Math.max(20, Math.min(96, Math.round((style.fontSize ?? 16) * scaleFactor)));
  const lineHeight = Math.round(fontSize * 1.35);

  ctx.font = `${weightNum} ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';

  const horizontalMargin = Math.round(width * 0.06);
  const lines = wrapTextLines(ctx, content, width - horizontalMargin * 2.5);
  const boxHeight = lines.length * lineHeight + Math.round(fontSize * 1.1);
  const pos = cue.position ?? 'bottom';
  const boxY =
    pos === 'top'
      ? Math.round(height * 0.06)
      : pos === 'center'
      ? Math.round((height - boxHeight) / 2)
      : Math.round(height - boxHeight - height * 0.07);

  ctx.fillStyle = hexToRgba(style.bgColor, style.bgOpacity ?? 0.72);
  ctx.fillRect(horizontalMargin, boxY, width - horizontalMargin * 2, boxHeight);

  lines.forEach((line, idx) => {
    const textY = boxY + Math.round(fontSize * 0.55) + fontSize + idx * lineHeight;
    if (style.outline) {
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.14));
      ctx.strokeStyle = '#020617';
      ctx.strokeText(line, width / 2, textY);
    }
    ctx.fillStyle = style.textColor || '#f8fafc';
    ctx.fillText(line, width / 2, textY);
  });

  return canvasToPngUint8Array(canvas);
}

function buildVisualSegments(edl: EdlProject): VisualSegment[] {
  const total = Math.max(0.1, edl.totalDurationSec);
  const visuals = edl.clips.filter((c) => c.track === 'video' || c.track === 'image');
  const boundaries = new Set<number>([0, total]);
  for (const clip of visuals) {
    const start = Math.max(0, Math.min(total, clip.startSec));
    const end = Math.max(start, Math.min(total, clip.startSec + clip.durationSec));
    boundaries.add(Math.round(start * 100) / 100);
    boundaries.add(Math.round(end * 100) / 100);
  }
  const sortedPoints = Array.from(boundaries).sort((a, b) => a - b);

  const rawSegments: VisualSegment[] = [];
  for (let i = 0; i < sortedPoints.length - 1; i += 1) {
    const startSec = sortedPoints[i];
    const endSec = sortedPoints[i + 1];
    const durationSec = Math.round((endSec - startSec) * 100) / 100;
    if (durationSec < 0.05) continue;
    const mid = (startSec + endSec) / 2;
    const covering = visuals
      .filter((c) => mid >= c.startSec && mid < c.startSec + c.durationSec)
      .sort((a, b) => a.layer - b.layer);
    const chosen = covering.length > 0 ? covering[covering.length - 1] : null;
    rawSegments.push({ startSec, endSec, durationSec, clip: chosen });
  }

  // Merge adjacent segments pointing to the exact same clip (or both null)
  const merged: VisualSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && (prev.clip?.id ?? null) === (seg.clip?.id ?? null)) {
      prev.endSec = seg.endSec;
      prev.durationSec = Math.round((prev.endSec - prev.startSec) * 100) / 100;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

function buildColorFilters(grading?: Partial<EdlClipColorGrading>): string[] {
  const preset = grading?.preset ?? DEFAULT_CLIP_COLOR_GRADING.preset;
  const presetInfo = COLOR_PRESET_VALUES[preset];
  const bPct = grading?.brightness ?? presetInfo.brightness;
  const cPct = grading?.contrast ?? presetInfo.contrast;
  const sPct = grading?.saturation ?? presetInfo.saturation;

  if (preset === 'none' && bPct === 100 && cPct === 100 && sPct === 100) {
    return [];
  }

  const eqBrightness = Math.max(-0.8, Math.min(0.8, ((bPct - 100) / 100) * 0.45));
  const eqContrast = Math.max(0.2, Math.min(2.5, cPct / 100));
  const eqSaturation = Math.max(0, Math.min(3.0, sPct / 100));

  const filters = [
    `eq=brightness=${eqBrightness.toFixed(3)}:contrast=${eqContrast.toFixed(3)}:saturation=${eqSaturation.toFixed(3)}`,
  ];
  if (preset === 'warm') {
    filters.push('colorbalance=rs=0.06:gs=0.01:bs=-0.06');
  } else if (preset === 'cool') {
    filters.push('colorbalance=rs=-0.05:bs=0.06');
  } else if (preset === 'muted') {
    filters.push('colorbalance=rs=0.02:gs=0.01:bs=-0.02');
  }
  return filters;
}

function buildImageMotionFilter(
  clip: EdlClip | null,
  durationSec: number,
  target: RenderTargetSpec
): string {
  const motion = clip?.motion ?? DEFAULT_CLIP_MOTION;
  const preset = motion.preset ?? 'none';
  const intensity = Math.max(0, Math.min(1, motion.intensity ?? 0.25));
  const { width, height, fps } = target;
  const totalFrames = Math.max(1, Math.round(durationSec * fps));

  if (!clip || preset === 'none' || intensity <= 0.01) {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps}`;
  }

  const maxZoom = (1 + intensity * 0.35).toFixed(3);
  const upW = Math.round(width * 1.25);
  const upH = Math.round(height * 1.25);
  const zoomStep = Math.max(0.0005, (intensity * 0.35) / totalFrames).toFixed(5);

  let zoomExpr = '1.0';
  let xExpr = 'iw/2-(iw/zoom/2)';
  let yExpr = 'ih/2-(ih/zoom/2)';

  if (preset === 'zoom_in') {
    zoomExpr = `'min(zoom+${zoomStep},${maxZoom})'`;
  } else if (preset === 'zoom_out') {
    zoomExpr = `'if(lte(on,1),${maxZoom},max(1.0,zoom-${zoomStep}))'`;
  } else if (preset === 'pan_left') {
    const panZoom = (1 + intensity * 0.25).toFixed(3);
    zoomExpr = `'${panZoom}'`;
    xExpr = `'max(0,(iw-iw/zoom)*(1-on/${totalFrames}))'`;
  } else if (preset === 'pan_right') {
    const panZoom = (1 + intensity * 0.25).toFixed(3);
    zoomExpr = `'${panZoom}'`;
    xExpr = `'min(iw-iw/zoom,(iw-iw/zoom)*(on/${totalFrames}))'`;
  }

  return `scale=${upW}:${upH}:force_original_aspect_ratio=increase,crop=${upW}:${upH},zoompan=z=${zoomExpr}:x=${xExpr}:y=${yExpr}:d=${totalFrames}:s=${width}x${height}:fps=${fps},setsar=1`;
}

function getEffectiveAudioGain(edl: EdlProject, clip: EdlClip): number {
  const trackKey =
    clip.track === 'video' || clip.track === 'voice' || clip.track === 'music' || clip.track === 'sfx'
      ? clip.track
      : 'voice';
  const trackLevel = edl.trackAudio?.[trackKey] ?? DEFAULT_TRACK_AUDIO[trackKey];
  const clipAudio = clip.audio ?? DEFAULT_CLIP_AUDIO;
  if (trackLevel.muted || clipAudio.muted) return 0;
  return Math.max(0, Math.min(2, trackLevel.volume * clipAudio.volume));
}

function extFromMimeOrName(name: string, mimeType: string, fallback: string): string {
  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(name);
  if (extMatch) return extMatch[1].toLowerCase();
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('ogg')) return 'ogg';
  return fallback;
}

let cachedFfmpeg: FFmpeg | null = null;

async function getOrLoadFfmpeg(
  logs: string[],
  signal?: AbortSignal
): Promise<FFmpeg> {
  throwIfAborted(signal);

  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
    throw new Error(
      'Browser/lingkungan ini tidak mendukung Web Worker atau WebAssembly untuk FFmpeg WASM. Alternatif: unduh file EDL (.json) dan subtitle (.srt/.ass) lalu gunakan renderer FFmpeg di server/lokal.'
    );
  }

  if (cachedFfmpeg && cachedFfmpeg.loaded) {
    return cachedFfmpeg;
  }

  const [{ FFmpeg }, coreUrlMod, wasmUrlMod] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/core?url'),
    import('@ffmpeg/core/wasm?url'),
  ]);

  throwIfAborted(signal);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const coreURL = new URL(coreUrlMod.default, origin).href;
  const wasmURL = new URL(wasmUrlMod.default, origin).href;

  const instance = new FFmpeg();
  instance.on('log', ({ message }) => {
    if (message) logs.push(message);
  });

  try {
    await instance.load({ coreURL, wasmURL }, { signal });
  } catch (err) {
    try {
      instance.terminate();
    } catch {
      // Abaikan cleanup
    }
    if (signal?.aborted) {
      throw new RenderCancelledError();
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Gagal memuat mesin FFmpeg WASM di browser (${reason}). Alternatif: ekspor paket EDL + subtitle untuk diproses melalui render server.`
    );
  }

  cachedFfmpeg = instance;
  return instance;
}

async function cleanupVirtualFiles(ffmpeg: FFmpeg, paths: string[]): Promise<void> {
  for (const p of paths) {
    try {
      await ffmpeg.deleteFile(p);
    } catch {
      // Abaikan jika file sudah terhapus
    }
  }
}

export async function renderEdlInBrowser(
  params: RenderEdlParams,
  options: {
    signal?: AbortSignal;
    onProgress?: (info: RenderProgressInfo) => void;
  } = {}
): Promise<RenderSuccessResult> {
  const { edl, aspectRatio, tier = '720p' } = params;
  const { signal, onProgress } = options;
  const target = resolveTargetRenderDimensions(
    edl.targetPlatform,
    aspectRatio ?? edl.outputAspectRatio,
    tier
  );

  if (edl.totalDurationSec <= 0 || edl.clips.length === 0) {
    throw new Error('Timeline EDL masih kosong (durasi 0 detik). Tambahkan atau impor klip terlebih dahulu.');
  }

  const logs: string[] = [];
  const createdFiles: string[] = [];

  const report = (percent: number, step: string) => {
    onProgress?.({
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      step,
    });
  };

  report(5, 'Memuat modul FFmpeg WASM secara lazy-load...');
  const ffmpeg = await getOrLoadFfmpeg(logs, signal);

  const onAbort = () => {
    try {
      ffmpeg.terminate();
    } catch {
      // Abaikan
    }
    cachedFfmpeg = null;
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    report(35 + pct * 50, `Merender video H.264 & audio AAC (${Math.round(pct * 100)}%)...`);
  };
  ffmpeg.on('progress', progressHandler);

  try {
    throwIfAborted(signal);
    report(15, 'Menyiapkan aset IndexedDB, slate, & overlay subtitle...');

    // 1. Siapkan aset media dari IndexedDB yang ditautkan pada klip
    const uniqueAssetIds = Array.from(
      new Set(edl.clips.map((c) => c.assetId).filter((id): id is string => Boolean(id)))
    );
    const assetMemfsMap = new Map<
      string,
      { path: string; kind: 'video' | 'image' | 'audio'; hasAudioStream: boolean }
    >();

    for (let i = 0; i < uniqueAssetIds.length; i += 1) {
      throwIfAborted(signal);
      const assetId = uniqueAssetIds[i];
      const rec = await getAsset(assetId);
      if (!rec) continue;
      const ext = extFromMimeOrName(
        rec.name,
        rec.mimeType,
        rec.kind === 'video' ? 'mp4' : rec.kind === 'image' ? 'png' : 'mp3'
      );
      const vfsPath = `asset_${i}.${ext}`;
      const bytes = new Uint8Array(await rec.blob.arrayBuffer());
      await ffmpeg.writeFile(vfsPath, bytes, { signal });
      createdFiles.push(vfsPath);

      let hasAudioStream = rec.kind === 'audio';
      if (rec.kind === 'video') {
        const probeOut = `asset_probe_${i}.json`;
        const rc = await ffmpeg.ffprobe(
          ['-v', 'error', '-print_format', 'json', '-show_streams', vfsPath, '-o', probeOut],
          -1,
          { signal }
        );
        if (rc === 0) {
          createdFiles.push(probeOut);
          try {
            const rawJson = (await ffmpeg.readFile(probeOut, 'utf8', { signal })) as string;
            const parsed = JSON.parse(rawJson) as { streams?: Array<{ codec_type?: string }> };
            hasAudioStream = Boolean(
              parsed.streams?.some((s) => s.codec_type === 'audio')
            );
          } catch {
            hasAudioStream = false;
          }
        }
      }

      assetMemfsMap.set(assetId, {
        path: vfsPath,
        kind: rec.kind,
        hasAudioStream,
      });
    }

    throwIfAborted(signal);
    report(25, 'Menyusun komposisi segmen visual & overlay teks...');

    const totalSec = Math.max(0.2, edl.totalDurationSec);
    const visualSegments = buildVisualSegments(edl);

    const inputArgs: string[] = [];
    const filterChains: string[] = [];
    let nextInputIndex = 0;

    // 2. Bangun input & filter tiap segmen visual
    const segLabels: string[] = [];
    for (let i = 0; i < visualSegments.length; i += 1) {
      throwIfAborted(signal);
      const seg = visualSegments[i];
      const clip = seg.clip;
      const assetInfo = clip?.assetId ? assetMemfsMap.get(clip.assetId) : undefined;
      const inputIdx = nextInputIndex++;

      if (assetInfo && assetInfo.kind === 'video') {
        inputArgs.push('-stream_loop', '-1', '-t', seg.durationSec.toFixed(2), '-i', assetInfo.path);
        const baseScale = `scale=${target.width}:${target.height}:force_original_aspect_ratio=increase,crop=${target.width}:${target.height},setsar=1,fps=${target.fps}`;
        const colorFilters = buildColorFilters(clip?.colorGrading);
        const chain = [baseScale, ...colorFilters, 'format=yuv420p'].join(',');
        filterChains.push(`[${inputIdx}:v]${chain}[vseg_${i}]`);
      } else if (assetInfo && assetInfo.kind === 'image') {
        inputArgs.push('-loop', '1', '-t', seg.durationSec.toFixed(2), '-i', assetInfo.path);
        const motionFilter = buildImageMotionFilter(clip, seg.durationSec, target);
        const colorFilters = buildColorFilters(clip?.colorGrading);
        const chain = [motionFilter, ...colorFilters, 'format=yuv420p'].join(',');
        filterChains.push(`[${inputIdx}:v]${chain}[vseg_${i}]`);
      } else {
        const slatePath = `slate_${i}.png`;
        const slateBytes = await renderSlatePngBytes(
          target.width,
          target.height,
          clip ? 'Aset visual shot belum diisi' : 'Slate Netral',
          clip?.label || clip?.assetSource || `${edl.title} (${seg.startSec.toFixed(1)}s)`
        );
        await ffmpeg.writeFile(slatePath, slateBytes, { signal });
        createdFiles.push(slatePath);
        inputArgs.push('-loop', '1', '-t', seg.durationSec.toFixed(2), '-i', slatePath);
        const motionFilter = buildImageMotionFilter(clip, seg.durationSec, target);
        const colorFilters = buildColorFilters(clip?.colorGrading);
        const chain = [motionFilter, ...colorFilters, 'format=yuv420p'].join(',');
        filterChains.push(`[${inputIdx}:v]${chain}[vseg_${i}]`);
      }
      segLabels.push(`[vseg_${i}]`);
    }

    if (segLabels.length === 1) {
      filterChains.push(`${segLabels[0]}copy[vbase]`);
    } else {
      filterChains.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=1:a=0[vbase]`);
    }

    // 3. Overlay PNG subtitle terbakar per cue — cue yang sama dengan
    // SRT/ASS (timestamp per kalimat), bukan klip teks per adegan.
    const subtitleCues = burnedSubtitleCues(edl);

    let currentVideoLabel = '[vbase]';
    for (let i = 0; i < subtitleCues.length; i += 1) {
      throwIfAborted(signal);
      const cue = subtitleCues[i];
      const subPngPath = `sub_overlay_${i}.png`;
      const pngBytes = await renderSubtitleOverlayPngBytes(target.width, target.height, cue);
      await ffmpeg.writeFile(subPngPath, pngBytes, { signal });
      createdFiles.push(subPngPath);

      const subIdx = nextInputIndex++;
      inputArgs.push('-loop', '1', '-t', totalSec.toFixed(2), '-i', subPngPath);
      const start = Math.max(0, cue.startSec).toFixed(2);
      const end = Math.min(totalSec, cue.endSec).toFixed(2);
      const nextLabel = i === subtitleCues.length - 1 ? '[vout]' : `[vtxt_${i}]`;
      filterChains.push(
        `${currentVideoLabel}[${subIdx}:v]overlay=0:0:enable='between(t,${start},${end})'${nextLabel}`
      );
      currentVideoLabel = nextLabel;
    }

    if (subtitleCues.length === 0) {
      filterChains.push(`${currentVideoLabel}copy[vout]`);
    }

    // 4. Audio mixing: baseline anullsrc + klip audio (voice / music / sfx / video ber-audio)
    const audioBaseIdx = nextInputIndex++;
    inputArgs.push(
      '-f',
      'lavfi',
      '-t',
      totalSec.toFixed(2),
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100'
    );
    filterChains.push(`[${audioBaseIdx}:a]atrim=0:${totalSec.toFixed(2)},asetpts=PTS-STARTPTS[abase]`);

    const audioMixInputs: string[] = ['[abase]'];
    const audioClips = edl.clips.filter(
      (c) =>
        (c.track === 'voice' || c.track === 'music' || c.track === 'sfx' || c.track === 'video') &&
        Boolean(c.assetId)
    );

    let audioCounter = 0;
    for (const aClip of audioClips) {
      throwIfAborted(signal);
      if (!aClip.assetId) continue;
      const info = assetMemfsMap.get(aClip.assetId);
      if (!info || !info.hasAudioStream) continue;

      const gain = getEffectiveAudioGain(edl, aClip);
      if (gain <= 0) continue;

      const aIdx = nextInputIndex++;
      inputArgs.push('-i', info.path);
      const clipAudio = aClip.audio ?? DEFAULT_CLIP_AUDIO;
      const delayMs = Math.max(0, Math.round(aClip.startSec * 1000));
      const sourceOffsetSec = Math.max(0, aClip.sourceOffsetSec ?? 0);
      const parts = [
        `atrim=${sourceOffsetSec.toFixed(2)}:${(sourceOffsetSec + aClip.durationSec).toFixed(2)}`,
        'asetpts=PTS-STARTPTS',
        'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo',
      ];
      if (clipAudio.fadeInSec > 0 && clipAudio.fadeInSec < aClip.durationSec) {
        parts.push(`afade=t=in:st=0:d=${clipAudio.fadeInSec.toFixed(2)}`);
      }
      if (clipAudio.fadeOutSec > 0 && clipAudio.fadeOutSec < aClip.durationSec) {
        const fadeStart = Math.max(0, aClip.durationSec - clipAudio.fadeOutSec);
        parts.push(`afade=t=out:st=${fadeStart.toFixed(2)}:d=${clipAudio.fadeOutSec.toFixed(2)}`);
      }
      parts.push(`volume=${gain.toFixed(3)}`);
      if (delayMs > 0) {
        parts.push(`adelay=${delayMs}|${delayMs}`);
      }
      const aLabel = `[aud_${audioCounter++}]`;
      filterChains.push(`[${aIdx}:a]${parts.join(',')}${aLabel}`);
      audioMixInputs.push(aLabel);
    }

    if (audioMixInputs.length === 1) {
      filterChains.push('[abase]acopy[aout]');
    } else {
      filterChains.push(
        `${audioMixInputs.join('')}amix=inputs=${audioMixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
      );
    }

    const outPath = 'render_output.mp4';
    createdFiles.push(outPath);

    report(35, 'Merender video H.264 & audio AAC dengan FFmpeg WASM...');
    const execArgs = [
      ...inputArgs,
      '-filter_complex',
      filterChains.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-t',
      totalSec.toFixed(2),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      outPath,
    ];

    const execCode = await ffmpeg.exec(execArgs, -1, { signal });
    throwIfAborted(signal);
    if (execCode !== 0) {
      throw new Error(
        `FFmpeg WASM berhenti dengan kode keluar ${execCode}. Periksa format aset media atau coba resolusi lebih ringan.`
      );
    }

    const outBytes = (await ffmpeg.readFile(outPath, 'binary', { signal })) as Uint8Array;
    if (!(outBytes instanceof Uint8Array) || outBytes.byteLength === 0) {
      throw new Error('File output MP4 tidak dihasilkan atau berukuran 0 byte setelah render.');
    }

    // 5. Probe file output + volumedetect untuk validasi keras & QC otomatis
    report(88, 'Memeriksa metadata stream output (ffprobe & volumedetect)...');
    const outProbePath = 'render_output_probe.json';
    createdFiles.push(outProbePath);
    const probeCode = await ffmpeg.ffprobe(
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', outPath, '-o', outProbePath],
      -1,
      { signal }
    );
    if (probeCode !== 0) {
      throw new Error(`FFprobe gagal membaca metadata file hasil render (kode ${probeCode}).`);
    }

    const probeJson = (await ffmpeg.readFile(outProbePath, 'utf8', { signal })) as string;
    const volLogs: string[] = [];
    const volListener = ({ message }: { message: string }) => {
      if (message) volLogs.push(message);
    };
    ffmpeg.on('log', volListener);
    try {
      await ffmpeg.exec(
        ['-i', outPath, '-af', 'volumedetect', '-vn', '-sn', '-dn', '-f', 'null', '-'],
        -1,
        { signal }
      );
    } finally {
      ffmpeg.off('log', volListener);
    }

    const volumeStats = parseFfmpegVolumeStats(volLogs);
    const probe = parseFfprobeJson(probeJson, outBytes.byteLength, volumeStats);

    report(95, 'Menjalankan validasi output & Quality Control otomatis...');
    const validation = validateRenderedOutput(probe, edl, target);
    const qcReport = runRenderedVideoQc(probe, edl, target);

    // File tetap dikembalikan walau validasi/QC menolak: gerbang export
    // memblokir final, tetapi draft berlabel tetap boleh diunduh untuk
    // peninjauan. Membuang blob di sini membuat draft ikut hilang.
    const rejected = !validation.ok || qcReport.verdict === 'REJECT';

    const slug = edl.projectId.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const safeBytes = new Uint8Array(outBytes.byteLength);
    safeBytes.set(outBytes);
    const blob = new Blob([safeBytes.buffer], { type: 'video/mp4' });

    report(
      100,
      rejected
        ? 'Render selesai tetapi QC menolak final; file hanya tersedia sebagai draft berlabel.'
        : 'Render & validasi QC selesai.'
    );
    return {
      blob,
      mimeType: 'video/mp4',
      fileName: `${slug}_${target.aspectRatio.replace(':', 'x')}.mp4`,
      target,
      probe,
      validation,
      qcReport,
      logs,
    };
  } catch (err) {
    if (signal?.aborted || err instanceof RenderCancelledError) {
      throw new RenderCancelledError();
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    ffmpeg.off('progress', progressHandler);
    if (!signal?.aborted && cachedFfmpeg === ffmpeg && ffmpeg.loaded) {
      await cleanupVirtualFiles(ffmpeg, createdFiles);
    }
  }
}
