import type { ScriptwriterOutput } from './agentSchemas';
import type { EdlClipTextStyle, EdlProject, EdlTextPosition } from './edl';
import type { Platform } from './schemas';

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  position: EdlTextPosition;
  sourceRef?: string;
  textStyle?: Partial<EdlClipTextStyle>;
  fromSentenceTimestamp?: boolean;
  voiceClipId?: string;
  sentenceIndex?: number;
}

function clampNonNegSec(sec: number): number {
  if (!Number.isFinite(sec) || sec < 0) return 0;
  return sec;
}

/**
 * Format timestamp SubRip (.srt): HH:MM:SS,mmm
 */
export function formatSrtTimestamp(sec: number): string {
  const totalMs = Math.round(clampNonNegSec(sec) * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

/**
 * Format timestamp Advanced SubStation Alpha (.ass): H:MM:SS.cc
 */
export function formatAssTimestamp(sec: number): string {
  const totalCs = Math.round(clampNonNegSec(sec) * 100);
  const cs = totalCs % 100;
  const totalSeconds = Math.floor(totalCs / 100);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);

  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(
    2,
    '0'
  )}`;
}

/**
 * Mengekstrak daftar cue subtitle dari EDL aktif:
 * - Memprioritaskan estimasi timestamp per kalimat (`sentenceTimestamps`) pada klip voice bila tersedia.
 * - Fallback ke waktu section (`text` clips atau durasi klip voice) untuk kompatibilitas mundur EDL lama.
 */
export function extractSubtitleCuesFromEdl(edl: EdlProject): SubtitleCue[] {
  const textClips = edl.clips
    .filter((c) => c.track === 'text' && Boolean(c.text?.trim()))
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.layer - b.layer);

  const voiceClips = edl.clips
    .filter((c) => c.track === 'voice')
    .slice()
    .sort((a, b) => a.startSec - b.startSec);

  const hasAnySentenceTimestamps = voiceClips.some(
    (v) => v.sentenceTimestamps && v.sentenceTimestamps.length > 0
  );

  if (hasAnySentenceTimestamps) {
    const cues: SubtitleCue[] = [];
    for (const vClip of voiceClips) {
      const matchingTextClip = vClip.sourceRef
        ? textClips.find((t) => t.sourceRef === vClip.sourceRef)
        : undefined;
      const defaultPos: EdlTextPosition =
        matchingTextClip?.textPosition ??
        (edl.targetPlatform === 'youtube_long' ? 'bottom' : 'bottom');
      const style = matchingTextClip?.textStyle ?? textClips[0]?.textStyle;

      if (vClip.sentenceTimestamps && vClip.sentenceTimestamps.length > 0) {
        vClip.sentenceTimestamps.forEach((st, sentenceIdx) => {
          cues.push({
            index: cues.length + 1,
            startSec: clampNonNegSec(st.startSec),
            endSec: clampNonNegSec(st.endSec),
            text: st.sentence.trim(),
            position: defaultPos,
            sourceRef: vClip.sourceRef,
            textStyle: style,
            fromSentenceTimestamp: true,
            voiceClipId: vClip.id,
            sentenceIndex: sentenceIdx,
          });
        });
      } else if (matchingTextClip && matchingTextClip.text?.trim()) {
        cues.push({
          index: cues.length + 1,
          startSec: clampNonNegSec(matchingTextClip.startSec),
          endSec: clampNonNegSec(matchingTextClip.startSec + matchingTextClip.durationSec),
          text: matchingTextClip.text.trim(),
          position: defaultPos,
          sourceRef: matchingTextClip.sourceRef,
          textStyle: style,
        });
      } else if (vClip.text?.trim()) {
        cues.push({
          index: cues.length + 1,
          startSec: clampNonNegSec(vClip.startSec),
          endSec: clampNonNegSec(vClip.startSec + vClip.durationSec),
          text: vClip.text.trim(),
          position: defaultPos,
          sourceRef: vClip.sourceRef,
          textStyle: style,
        });
      }
    }
    if (cues.length > 0) return cues;
  }

  if (textClips.length > 0) {
    return textClips.map((clip, idx) => ({
      index: idx + 1,
      startSec: clampNonNegSec(clip.startSec),
      endSec: clampNonNegSec(clip.startSec + clip.durationSec),
      text: (clip.text ?? '').trim(),
      position: clip.textPosition ?? 'bottom',
      sourceRef: clip.sourceRef,
      textStyle: clip.textStyle,
    }));
  }

  return voiceClips
    .filter((v) => Boolean(v.text?.trim()))
    .map((clip, idx) => ({
      index: idx + 1,
      startSec: clampNonNegSec(clip.startSec),
      endSec: clampNonNegSec(clip.startSec + clip.durationSec),
      text: (clip.text ?? '').trim(),
      position: 'bottom',
      sourceRef: clip.sourceRef,
    }));
}

/**
 * Mengekstrak cue subtitle langsung dari output `ScriptwriterOutput` (`onScreenText` + `durationSec`).
 */
export function extractSubtitleCuesFromScript(
  scriptOutput: ScriptwriterOutput,
  defaultPosition: EdlTextPosition = 'bottom'
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let cursor = 0;

  scriptOutput.script.forEach((sec, idx) => {
    const dur = Math.max(0.1, Number.isFinite(sec.durationSec) ? sec.durationSec : 1);
    const text = sec.onScreenText.trim() || sec.section.trim();
    if (text) {
      cues.push({
        index: cues.length + 1,
        startSec: Math.round(cursor * 100) / 100,
        endSec: Math.round((cursor + dur) * 100) / 100,
        text,
        position: defaultPosition,
        sourceRef: `script_section_${idx + 1}`,
      });
    }
    cursor += dur;
  });

  return cues;
}

/**
 * Menghasilkan isi file subtitle SubRip (.srt) standar.
 */
export function generateSrt(cues: readonly SubtitleCue[]): string {
  if (cues.length === 0) return '';
  return cues
    .map((cue, idx) => {
      const start = formatSrtTimestamp(cue.startSec);
      const end = formatSrtTimestamp(Math.max(cue.endSec, cue.startSec + 0.1));
      const cleanText = cue.text.replace(/\r\n/g, '\n').trim();
      return `${idx + 1}\n${start} --> ${end}\n${cleanText}`;
    })
    .join('\n\n')
    .concat('\n');
}

function hexRgbToAssBgr(hex: string | undefined, fallback: string): string {
  const clean = (hex && /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : fallback).slice(1);
  const rr = clean.slice(0, 2).toUpperCase();
  const gg = clean.slice(2, 4).toUpperCase();
  const bb = clean.slice(4, 6).toUpperCase();
  return `&H00${bb}${gg}${rr}`;
}

function assAlignmentForPosition(pos: EdlTextPosition): number {
  if (pos === 'top') return 8;
  if (pos === 'center') return 5;
  return 2;
}

/**
 * Menghasilkan isi file subtitle Advanced SubStation Alpha (.ass) standar.
 */
export function generateAss(
  cues: readonly SubtitleCue[],
  options: { title?: string; targetPlatform?: Platform; targetAspectRatio?: '9:16' | '16:9' | '1:1' } = {}
): string {
  const title = (options.title ?? 'Faceless Studio Subtitle').replace(/[\r\n]+/g, ' ').trim();
  const ratio =
    options.targetAspectRatio ?? (options.targetPlatform === 'youtube_long' ? '16:9' : '9:16');
  const playResX = ratio === '16:9' ? 1920 : 1080;
  const playResY = ratio === '9:16' ? 1920 : 1080;

  const firstStyle = cues[0]?.textStyle;
  const primaryColor = hexRgbToAssBgr(firstStyle?.textColor, '#f8fafc');
  const backColor = hexRgbToAssBgr(firstStyle?.bgColor, '#020617');
  const fontSize = Math.max(24, (firstStyle?.fontSize ?? 16) * 3);
  const boldFlag = (firstStyle?.fontWeight ?? 'bold') === 'bold' ? -1 : 0;

  const header = [
    '[Script Info]',
    `Title: ${title}`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Arial,${fontSize},${primaryColor},&H000000FF,&H00000000,${backColor},${boldFlag},0,0,0,100,100,0,0,1,2,1,2,40,40,60,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events = cues.map((cue) => {
    const start = formatAssTimestamp(cue.startSec);
    const end = formatAssTimestamp(Math.max(cue.endSec, cue.startSec + 0.1));
    const alignTag = `{\\an${assAlignmentForPosition(cue.position)}}`;
    const escapedText = cue.text.replace(/[{}]/g, '').replace(/\r?\n/g, '\\N').trim();
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${alignTag}${escapedText}`;
  });

  return [...header, ...events].join('\n').concat('\n');
}
