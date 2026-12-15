import type { ElevenLabsAudioRequest } from './api';
import { ELEVENLABS_AUDIO_SLOT_BY_KIND } from './constants';
import { mergeProductionModelConfigs } from './defaults';
import { episodeMusicPrompt, type ProductionPlan } from './production';
import type { ProductionModelConfig, TtsConfig } from './schemas';
import { splitTextIntoSentences, type SentenceTimestamp } from './ttsTimestamps';

export const ELEVENLABS_DIALOGUE_MAX_LINES = 20;
export const ELEVENLABS_DIALOGUE_LINE_MAX_CHARS = 1000;
export const ELEVENLABS_SFX_PROMPT_MAX_CHARS = 1000;
export const ELEVENLABS_MUSIC_PROMPT_MAX_CHARS = 2000;

export type ElevenLabsAudioKind = 'dialogue' | 'sound_effect' | 'music';

export type BuildElevenLabsAudioRequestResult =
  | {
      ok: true;
      request: ElevenLabsAudioRequest;
      /** Model utama yang dikirim (cadangan bila model utama kosong). */
      model: string;
      /** Model cadangan slot yang ikut dikirim ke server (bila ada & berbeda). */
      fallbackModel?: string;
      /** True bila model utama slot kosong sehingga cadangan dipakai sebagai utama. */
      usedFallbackForEmptyModel?: boolean;
    }
  | { ok: false; error: string };

const SLOT_LABEL_BY_KIND: Record<ElevenLabsAudioKind, string> = {
  dialogue: 'Dialog ElevenLabs',
  sound_effect: 'SFX ElevenLabs',
  music: 'Musik ElevenLabs',
};

/**
 * Config slot ElevenLabs untuk satu jenis audio dari daftar slot Pengaturan
 * Model. Konfigurasi lama berslot tunggal dimigrasi dulu (disalin ke tiga
 * slot), jadi nilai lama tetap terpakai jujur sebelum user membuka tab.
 */
export function resolveElevenLabsAudioConfig(
  configs: ProductionModelConfig[] | undefined,
  kind: ElevenLabsAudioKind
): ProductionModelConfig {
  const slotId = ELEVENLABS_AUDIO_SLOT_BY_KIND[kind];
  return mergeProductionModelConfigs(configs).find((c) => c.slotId === slotId)!;
}

type SlotPrecheck =
  | { ok: true; model: string; fallbackModel?: string; usedFallbackForEmptyModel?: boolean }
  | { ok: false; error: string };

/**
 * Pre-check slot per jenis: provider harus ElevenLabs; model utama kosong
 * memakai model cadangan slot bila user mengisinya (ditandai, bukan default
 * diam-diam); keduanya kosong diblokir menyebut slotnya.
 */
function precheckAudioSlot(
  kind: ElevenLabsAudioKind,
  audioConfig: ProductionModelConfig
): SlotPrecheck {
  const label = SLOT_LABEL_BY_KIND[kind];
  if (audioConfig.providerId === 'mock') {
    return {
      ok: false,
      error: `Slot ${label} di Pengaturan Model masih provider Mock (Simulasi), jadi audio nyata tidak dibuat. Ubah provider slot ke ElevenLabs untuk membuat audio.`,
    };
  }
  if (audioConfig.providerId !== 'elevenlabs') {
    return {
      ok: false,
      error: `Slot ${label} di Pengaturan Model memakai provider "${audioConfig.providerId}", bukan ElevenLabs. Ubah provider slot terlebih dahulu.`,
    };
  }
  const model = audioConfig.model.trim();
  const fallbackModel = audioConfig.fallbackModel.trim();
  if (!model && !fallbackModel) {
    return {
      ok: false,
      error: `Model slot ${label} belum diatur di Pengaturan Model. Isi model atau model cadangannya terlebih dahulu (tidak diganti default diam-diam).`,
    };
  }
  if (!model) {
    return { ok: true, model: fallbackModel, usedFallbackForEmptyModel: true };
  }
  return {
    ok: true,
    model,
    ...(fallbackModel && fallbackModel !== model ? { fallbackModel } : {}),
  };
}

function withSlotModel<T extends ElevenLabsAudioRequest>(
  request: T,
  precheck: Extract<SlotPrecheck, { ok: true }>
): BuildElevenLabsAudioRequestResult {
  return {
    ok: true,
    model: precheck.model,
    ...(precheck.fallbackModel ? { fallbackModel: precheck.fallbackModel } : {}),
    ...(precheck.usedFallbackForEmptyModel ? { usedFallbackForEmptyModel: true } : {}),
    request: {
      ...request,
      model: precheck.model,
      ...(precheck.fallbackModel ? { fallbackModel: precheck.fallbackModel } : {}),
    },
  };
}

/**
 * Susun request audio ElevenLabs dari config tab Pengaturan Model (slot
 * dialog/SFX/musik sesuai jenisnya) + rencana produksi, pre-check SEBELUM jaringan:
 * provider/model slot, maks 20 baris dialog, panjang prompt, dan Voice ID
 * (aktor, fallback ke Voice ID config TTS bila provider TTS memang ElevenLabs).
 * Tidak ada model/Voice ID yang diganti diam-diam dan prompt tidak dipotong diam-diam.
 */
export function buildElevenLabsAudioRequest(params: {
  plan: ProductionPlan;
  kind: ElevenLabsAudioKind;
  audioConfig: ProductionModelConfig;
  ttsConfig: TtsConfig;
}): BuildElevenLabsAudioRequestResult {
  const { plan, kind, audioConfig, ttsConfig } = params;
  const precheck = precheckAudioSlot(kind, audioConfig);
  if (!precheck.ok) return precheck;

  if (kind === 'dialogue') {
    const fallbackVoiceId =
      ttsConfig.providerId === 'elevenlabs' ? ttsConfig.voice.trim() : '';
    const lines: Array<{ text: string; voiceId: string; emotion?: string }> = [];
    const missingVoiceActors = new Set<string>();
    for (const shot of plan.shots) {
      for (const line of shot.dialogue) {
        const actor = plan.actors.find((a) => a.id === line.actorId);
        const voiceId = actor?.voiceId?.trim() || fallbackVoiceId;
        if (!voiceId) {
          missingVoiceActors.add(actor?.characterName ?? line.actorId);
        }
        // Emosi per baris dialog ikut ke request (server menjadikannya
        // audio tag arahan; kalimat terucap tidak diubah).
        lines.push({ text: line.text, voiceId, ...(line.emotion?.trim() ? { emotion: line.emotion.trim() } : {}) });
      }
    }
    if (lines.length === 0) {
      return { ok: false, error: 'Rencana produksi tidak memiliki baris dialog untuk dibuat audionya.' };
    }
    if (lines.length > ELEVENLABS_DIALOGUE_MAX_LINES) {
      return {
        ok: false,
        error: `Dialog berisi ${lines.length} baris, melebihi batas ${ELEVENLABS_DIALOGUE_MAX_LINES} baris per request ElevenLabs. Kurangi dialog atau pecah rencana produksi sebelum membuat audio.`,
      };
    }
    const tooLong = lines.findIndex(
      (l) => l.text.trim().length + (l.emotion ? l.emotion.length + 3 : 0) > ELEVENLABS_DIALOGUE_LINE_MAX_CHARS
    );
    if (tooLong >= 0) {
      return {
        ok: false,
        error: `Baris dialog ke-${tooLong + 1} melebihi ${ELEVENLABS_DIALOGUE_LINE_MAX_CHARS} karakter. Persingkat baris itu sebelum membuat audio.`,
      };
    }
    if (missingVoiceActors.size > 0) {
      return {
        ok: false,
        error: `Voice ID belum ada untuk aktor: ${Array.from(missingVoiceActors).join(', ')}. Isi Voice ID aktor, atau atur provider TTS ke ElevenLabs + Voice ID di Pengaturan Model sebagai fallback.`,
      };
    }
    return withSlotModel({ kind, lines, model: precheck.model }, precheck);
  }

  if (kind === 'sound_effect') {
    const prompt = plan.shots.flatMap((shot) => shot.soundEffects).join(', ').trim();
    if (!prompt) {
      return { ok: false, error: 'Rencana produksi tidak memiliki arahan SFX untuk dibuat audionya.' };
    }
    if (prompt.length > ELEVENLABS_SFX_PROMPT_MAX_CHARS) {
      return {
        ok: false,
        error: `Prompt SFX ${prompt.length} karakter melebihi batas ${ELEVENLABS_SFX_PROMPT_MAX_CHARS} karakter. Kurangi arahan SFX sebelum membuat audio (prompt tidak dipotong diam-diam).`,
      };
    }
    return withSlotModel(
      {
        kind,
        prompt,
        durationSec: Math.min(22, Math.max(0.5, plan.targetDurationSec)),
        model: precheck.model,
      },
      precheck
    );
  }

  // Satu permintaan musik episode: arahan sama di semua shot tidak diulang.
  const prompt = episodeMusicPrompt(plan.shots);
  if (!prompt) {
    return { ok: false, error: 'Rencana produksi tidak memiliki arahan musik untuk dibuat audionya.' };
  }
  if (prompt.length > ELEVENLABS_MUSIC_PROMPT_MAX_CHARS) {
    return {
      ok: false,
      error: `Prompt musik ${prompt.length} karakter melebihi batas ${ELEVENLABS_MUSIC_PROMPT_MAX_CHARS} karakter. Kurangi arahan musik sebelum membuat audio (prompt tidak dipotong diam-diam).`,
    };
  }
  return withSlotModel(
    {
      kind,
      prompt,
      durationSec: Math.max(10, Math.min(60, plan.targetDurationSec)),
      model: precheck.model,
    },
    precheck
  );
}

/**
 * Request audio ElevenLabs untuk SATU klip EDL hasil productionPlan
 * (dialog per baris / SFX per adegan / musik), memakai model slot dialog/SFX/
 * musik ElevenLabs dari Pengaturan Model. Pre-check sama jujurnya: provider/model
 * slot dan Voice ID tidak diganti diam-diam.
 */
export function buildElevenLabsClipAudioRequest(params: {
  kind: ElevenLabsAudioKind;
  /** Teks dialog (kind=dialogue) atau prompt SFX/musik. */
  text: string;
  voiceId?: string;
  /** Emosi baris dialog (kind=dialogue; dari voiceDirection klip EDL). */
  emotion?: string;
  durationSec: number;
  audioConfig: ProductionModelConfig;
  ttsConfig: TtsConfig;
}): BuildElevenLabsAudioRequestResult {
  const { kind, text, voiceId, emotion, durationSec, audioConfig, ttsConfig } = params;
  const precheck = precheckAudioSlot(kind, audioConfig);
  if (!precheck.ok) return precheck;
  const cleanText = text.trim();
  if (!cleanText) {
    return { ok: false, error: 'Klip audio rencana produksi tidak memiliki teks/prompt.' };
  }
  if (kind === 'dialogue') {
    const fallbackVoiceId =
      ttsConfig.providerId === 'elevenlabs' ? ttsConfig.voice.trim() : '';
    const resolvedVoiceId = voiceId?.trim() || fallbackVoiceId;
    if (!resolvedVoiceId) {
      return {
        ok: false,
        error:
          'Voice ID belum ada untuk aktor dialog ini. Isi Voice ID aktor, atau atur provider TTS ke ElevenLabs + Voice ID di Pengaturan Model sebagai fallback.',
      };
    }
    const cleanEmotion = emotion?.trim() ?? '';
    if (cleanText.length + (cleanEmotion ? cleanEmotion.length + 3 : 0) > ELEVENLABS_DIALOGUE_LINE_MAX_CHARS) {
      return {
        ok: false,
        error: `Baris dialog melebihi ${ELEVENLABS_DIALOGUE_LINE_MAX_CHARS} karakter. Persingkat baris itu sebelum membuat audio.`,
      };
    }
    return withSlotModel(
      {
        kind,
        lines: [{ text: cleanText, voiceId: resolvedVoiceId, ...(cleanEmotion ? { emotion: cleanEmotion } : {}) }],
        model: precheck.model,
      },
      precheck
    );
  }
  if (kind === 'sound_effect') {
    if (cleanText.length > ELEVENLABS_SFX_PROMPT_MAX_CHARS) {
      return {
        ok: false,
        error: `Prompt SFX ${cleanText.length} karakter melebihi batas ${ELEVENLABS_SFX_PROMPT_MAX_CHARS} karakter. Kurangi arahan SFX sebelum membuat audio (prompt tidak dipotong diam-diam).`,
      };
    }
    return withSlotModel(
      {
        kind,
        prompt: cleanText,
        durationSec: Math.min(22, Math.max(0.5, durationSec)),
        model: precheck.model,
      },
      precheck
    );
  }
  if (cleanText.length > ELEVENLABS_MUSIC_PROMPT_MAX_CHARS) {
    return {
      ok: false,
      error: `Prompt musik ${cleanText.length} karakter melebihi batas ${ELEVENLABS_MUSIC_PROMPT_MAX_CHARS} karakter. Kurangi arahan musik sebelum membuat audio (prompt tidak dipotong diam-diam).`,
    };
  }
  return withSlotModel(
    {
      kind,
      prompt: cleanText,
      durationSec: Math.max(10, Math.min(60, durationSec)),
      model: precheck.model,
    },
    precheck
  );
}

interface ElevenLabsAlignment {
  characters?: unknown;
  character_start_times_seconds?: unknown;
  character_end_times_seconds?: unknown;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Ubah alignment per karakter ElevenLabs menjadi timestamp per kalimat
 * (isEstimated=false) yang digeser ke posisi klip di timeline, untuk
 * subtitle. Null bila alignment tidak berbentuk yang diharapkan.
 */
export function sentenceTimestampsFromElevenLabsAlignment(
  alignment: unknown,
  text: string,
  clipStartSec: number
): SentenceTimestamp[] | null {
  if (!alignment || typeof alignment !== 'object') return null;
  const raw = alignment as ElevenLabsAlignment;
  const characters = raw.characters;
  const starts = raw.character_start_times_seconds;
  const ends = raw.character_end_times_seconds;
  if (!Array.isArray(characters) || !Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (characters.length === 0 || characters.length !== starts.length || characters.length !== ends.length) {
    return null;
  }
  const joined = characters.map((c) => (typeof c === 'string' ? c : '')).join('');
  const sentences = splitTextIntoSentences(text);
  if (sentences.length === 0) return null;

  const out: SentenceTimestamp[] = [];
  let searchFrom = 0;
  for (const sentence of sentences) {
    const idx = joined.indexOf(sentence, searchFrom);
    if (idx === -1) return null;
    const endIdx = idx + sentence.length - 1;
    const start = starts[idx];
    const end = ends[endIdx];
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) {
      return null;
    }
    const startSec = round2(clipStartSec + Math.max(0, start));
    const endSec = round2(Math.max(startSec + 0.01, clipStartSec + Math.max(0, end)));
    out.push({
      sentence,
      startSec,
      endSec,
      durationSec: round2(Math.max(0.01, endSec - startSec)),
      isEstimated: false,
    });
    searchFrom = idx + sentence.length;
  }
  return out;
}

export interface DialogueBatchClipInput {
  clipId: string;
  text: string;
  voiceId?: string;
  /** Emosi baris dialog klip (voiceDirection EDL dari rencana produksi). */
  emotion?: string;
}

export interface ElevenLabsDialogueBatch {
  clipIds: string[];
  request: ElevenLabsAudioRequest;
  model: string;
  fallbackModel?: string;
  usedFallbackForEmptyModel?: boolean;
}

export type BuildElevenLabsDialogueBatchesResult =
  | { ok: true; batches: ElevenLabsDialogueBatch[] }
  | { ok: false; error: string };

/**
 * Susun request dialog ElevenLabs GABUNGAN untuk klip-klip dialog EDL:
 * seluruh episode dalam satu request (maks 20 baris; lebih dari itu dipecah
 * per 20 baris, bukan ditolak). Urutan klip dipertahankan apa adanya —
 * pemanggil wajib mengurutkan klip sesuai timeline. Pre-check slot/Voice ID
 * sama jujurnya dengan jalur per klip.
 */
export function buildElevenLabsDialogueBatchRequests(params: {
  clips: DialogueBatchClipInput[];
  audioConfig: ProductionModelConfig;
  ttsConfig: TtsConfig;
}): BuildElevenLabsDialogueBatchesResult {
  const { clips, audioConfig, ttsConfig } = params;
  const precheck = precheckAudioSlot('dialogue', audioConfig);
  if (!precheck.ok) return precheck;
  if (clips.length === 0) {
    return { ok: false, error: 'Tidak ada klip dialog untuk dibuat audionya.' };
  }
  const fallbackVoiceId =
    ttsConfig.providerId === 'elevenlabs' ? ttsConfig.voice.trim() : '';
  const lines: Array<{ clipId: string; text: string; voiceId: string; emotion?: string }> = [];
  for (const [index, clip] of clips.entries()) {
    const text = clip.text.trim();
    if (!text) {
      return { ok: false, error: `Klip dialog ke-${index + 1} tidak memiliki teks.` };
    }
    const emotion = clip.emotion?.trim() ?? '';
    if (text.length + (emotion ? emotion.length + 3 : 0) > ELEVENLABS_DIALOGUE_LINE_MAX_CHARS) {
      return {
        ok: false,
        error: `Baris dialog ke-${index + 1} melebihi ${ELEVENLABS_DIALOGUE_LINE_MAX_CHARS} karakter. Persingkat baris itu sebelum membuat audio.`,
      };
    }
    const voiceId = clip.voiceId?.trim() || fallbackVoiceId;
    if (!voiceId) {
      return {
        ok: false,
        error:
          'Voice ID belum ada untuk aktor dialog ini. Isi Voice ID aktor, atau atur provider TTS ke ElevenLabs + Voice ID di Pengaturan Model sebagai fallback.',
      };
    }
    lines.push({ clipId: clip.clipId, text, voiceId, ...(emotion ? { emotion } : {}) });
  }
  const batches: ElevenLabsDialogueBatch[] = [];
  for (let i = 0; i < lines.length; i += ELEVENLABS_DIALOGUE_MAX_LINES) {
    const chunk = lines.slice(i, i + ELEVENLABS_DIALOGUE_MAX_LINES);
    const built = withSlotModel(
      {
        kind: 'dialogue' as const,
        lines: chunk.map((l) => ({
          text: l.text,
          voiceId: l.voiceId,
          ...(l.emotion ? { emotion: l.emotion } : {}),
        })),
        model: precheck.model,
      },
      precheck
    );
    if (!built.ok) return built;
    batches.push({
      clipIds: chunk.map((l) => l.clipId),
      request: built.request,
      model: built.model,
      ...(built.fallbackModel ? { fallbackModel: built.fallbackModel } : {}),
      ...(built.usedFallbackForEmptyModel ? { usedFallbackForEmptyModel: true } : {}),
    });
  }
  return { ok: true, batches };
}

export interface DialogueAudioSegment {
  clipId: string;
  /** Offset mulai segmen di dalam audio gabungan (detik). */
  sourceOffsetSec: number;
  /** Durasi segmen termasuk jeda sampai baris berikutnya (detik). */
  durationSec: number;
  /** Timestamp kalimat relatif terhadap awal segmen (belum digeser ke timeline). */
  sentenceTimestamps: SentenceTimestamp[];
}

/**
 * Pecah alignment audio dialog gabungan menjadi segmen per klip: tiap baris
 * dicari berurutan di teks alignment, offset = waktu mulai karakter pertama
 * baris, durasi = sampai awal baris berikutnya (jeda antarbaris dipertahankan)
 * atau sampai akhir audio untuk baris terakhir. Null bila alignment tidak
 * cocok — pemanggil harus gagal jujur, bukan menebak offset.
 */
export function dialogueSegmentsFromElevenLabsAlignment(
  alignment: unknown,
  lines: Array<{ clipId: string; text: string }>,
  totalDurationSec?: number | null
): DialogueAudioSegment[] | null {
  if (!alignment || typeof alignment !== 'object') return null;
  const raw = alignment as ElevenLabsAlignment;
  const characters = raw.characters;
  const starts = raw.character_start_times_seconds;
  const ends = raw.character_end_times_seconds;
  if (!Array.isArray(characters) || !Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (
    characters.length === 0 ||
    characters.length !== starts.length ||
    characters.length !== ends.length
  ) {
    return null;
  }
  const joined = characters.map((c) => (typeof c === 'string' ? c : '')).join('');
  const spans: Array<{ clipId: string; text: string; start: number; end: number }> = [];
  let searchFrom = 0;
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) return null;
    const idx = joined.indexOf(text, searchFrom);
    if (idx === -1) return null;
    const endIdx = idx + text.length - 1;
    const start = starts[idx];
    const end = ends[endIdx];
    if (
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    ) {
      return null;
    }
    spans.push({ clipId: line.clipId, text, start: Math.max(0, start), end: Math.max(0, end) });
    searchFrom = idx + text.length;
  }
  const audioEnd =
    totalDurationSec && Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? totalDurationSec
      : spans[spans.length - 1].end;
  return spans.map((span, i) => {
    const nextStart = i + 1 < spans.length ? spans[i + 1].start : audioEnd;
    const durationSec = round2(Math.max(0.1, nextStart - span.start));
    const sentenceTimestamps =
      sentenceTimestampsFromElevenLabsAlignment(alignment, span.text, -span.start) ?? [];
    // sentenceTimestampsFromElevenLabsAlignment mencari dari awal teks; untuk
    // baris berulang hasilnya bisa menunjuk kemunculan pertama. Koreksi hanya
    // bila timestamp kalimat pertama tidak sejajar awal segmen ini.
    const corrected =
      sentenceTimestamps.length > 0 && Math.abs(sentenceTimestamps[0].startSec) > 0.011
        ? sentenceTimestamps.map((st) => {
            const shift = -sentenceTimestamps[0].startSec;
            const startSec = round2(Math.max(0, st.startSec + shift));
            const endSec = round2(Math.max(startSec + 0.01, st.endSec + shift));
            return { ...st, startSec, endSec, durationSec: round2(endSec - startSec) };
          })
        : sentenceTimestamps;
    return {
      clipId: span.clipId,
      sourceOffsetSec: round2(span.start),
      durationSec,
      sentenceTimestamps: corrected,
    };
  });
}
