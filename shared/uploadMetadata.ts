import { z } from 'zod';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  type PackagingOutput,
  type ScriptwriterOutput,
} from './agentSchemas';
import { PLATFORMS } from './constants';
import { hasMockTtsInEdl, type EdlProject } from './edl';
import { hasValidMusicLicenseProof } from './renderQc';
import type { Platform, VoiceSource } from './schemas';
import { voiceSourceLabel } from './voiceSource';

const PlatformSchema = z.enum(PLATFORMS);

export const UploadMetadataChapterSchema = z.object({
  startSec: z.number().finite().min(0),
  timestampLabel: z.string().trim().min(4).max(16),
  title: z.string().trim().min(1).max(120),
});
export type UploadMetadataChapter = z.infer<typeof UploadMetadataChapterSchema>;

export const UploadMetadataSchema = z.object({
  generatedAt: z.string().min(1).max(64),
  platform: PlatformSchema,
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1).max(5000),
  tags: z.array(z.string().trim().min(1).max(60)).max(30),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(15),
  chapters: z.array(UploadMetadataChapterSchema).max(50),
  chaptersText: z.string().max(3000),
  tagsText: z.string().max(1000),
  copyPasteBlock: z.string().trim().min(1).max(8000),
  usedTtsSentenceTimestamps: z.boolean(),
  hasMockTtsAudio: z.boolean().optional(),
  /**
   * Sumber suara narasi episode ini ('video' | 'elevenlabs'); tidak ada =
   * belum diketahui/dipilih — jangan ditebak di export.
   */
  voiceSource: z.enum(['video', 'elevenlabs']).optional(),
  aiDisclosure: z.string().trim().min(1).max(500),
  musicCredits: z.array(z.string().trim().min(1).max(500)).max(20),
});
export type UploadMetadata = z.infer<typeof UploadMetadataSchema>;

/**
 * Memformat detik menjadi timestamp chapter YouTube Studio (`MM:SS` atau `HH:MM:SS`).
 */
export function formatChapterTimestamp(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildChaptersFromEdlAndScript(params: {
  edl?: EdlProject | null;
  script?: ScriptwriterOutput | null;
}): { chapters: UploadMetadataChapter[]; usedTtsSentenceTimestamps: boolean } {
  const chapters: UploadMetadataChapter[] = [];
  let usedTtsSentenceTimestamps = false;

  if (params.edl) {
    const voiceClips = params.edl.clips
      .filter((c) => c.track === 'voice')
      .slice()
      .sort((a, b) => a.startSec - b.startSec);

    if (voiceClips.length > 0) {
      for (let i = 0; i < voiceClips.length; i += 1) {
        const vClip = voiceClips[i];
        const tsList = vClip.sentenceTimestamps;
        const firstSentence = tsList && tsList.length > 0 ? tsList[0] : undefined;
        if (firstSentence) {
          usedTtsSentenceTimestamps = true;
        }
        const rawStart = i === 0 ? 0 : (firstSentence?.startSec ?? vClip.startSec);
        const label =
          vClip.label?.trim() ||
          firstSentence?.sentence?.trim().slice(0, 60) ||
          `Segmen ${i + 1}`;
        chapters.push({
          startSec: Math.max(0, Math.round(rawStart * 100) / 100),
          timestampLabel: formatChapterTimestamp(rawStart),
          title: label.slice(0, 120),
        });
      }
      return { chapters, usedTtsSentenceTimestamps };
    }
  }

  if (params.script && params.script.script.length > 0) {
    let cursor = 0;
    params.script.script.forEach((sec, idx) => {
      const startSec = idx === 0 ? 0 : cursor;
      chapters.push({
        startSec,
        timestampLabel: formatChapterTimestamp(startSec),
        title: (sec.section.trim() || `Segmen ${idx + 1}`).slice(0, 120),
      });
      cursor += Math.max(1, sec.durationSec);
    });
  }

  return { chapters, usedTtsSentenceTimestamps };
}

export interface GenerateUploadMetadataParams {
  title: string;
  platform: Platform;
  edl?: EdlProject | null;
  script?: ScriptwriterOutput | null;
  packaging?: PackagingOutput | null;
  summaryNote?: string;
  /**
   * Sumber suara episode ini; bila tidak diisi, diambil dari edl.voiceSource
   * (bila ada). Tidak ada = label suara tidak ditulis (jujur, bukan ditebak).
   */
  voiceSource?: VoiceSource;
}

/**
 * Langkah 12 Workflow v2: menghasilkan TEKS metadata upload siap salin-tempel
 * untuk YouTube Studio / TikTok secara manual (tanpa API upload otomatis).
 */
export function generateUploadMetadata(
  params: GenerateUploadMetadataParams
): UploadMetadata {
  const cleanTitle = params.title.trim() || params.edl?.title?.trim() || 'Judul Video';
  const { chapters, usedTtsSentenceTimestamps } = buildChaptersFromEdlAndScript({
    edl: params.edl,
    script: params.script,
  });

  const chaptersText = chapters
    .map((c) => `${c.timestampLabel} ${c.title}`)
    .join('\n');

  const rawKeywords = params.packaging?.keywords ?? [];
  const tags = Array.from(
    new Set(
      rawKeywords
        .map((t) => t.trim().slice(0, 60))
        .filter((t) => t && !t.includes('SIMULASI') && !t.includes('MOCK'))
    )
  ).slice(0, 20);

  const hashtags = (params.packaging?.hashtags ?? [])
    .map((h) => (h.startsWith('#') ? h.trim() : `#${h.trim()}`))
    .filter((h) => h.length > 1)
    .slice(0, 10);

  const captionIntro =
    params.packaging?.captions?.[0]?.trim() ||
    params.summaryNote?.trim() ||
    `Pembahasan ringkas dan terstruktur tentang ${cleanTitle}.`;

  const ctaLine = params.script?.cta?.trim()
    ? `\n\n${params.script.cta.trim()}`
    : '';

  const chaptersBlock = chaptersText
    ? `\n\nChapters:\n${chaptersText}`
    : '';

  const hashtagBlock = hashtags.length > 0 ? `\n\n${hashtags.join(' ')}` : '';
  const aiDisclosure = AI_DISCLOSURE_PLANNED_TEXT;
  const musicCredits = Array.from(
    new Set(
      (params.edl?.clips ?? [])
        .filter((clip) => clip.track === 'music')
        .map((clip) => clip.assetSource?.trim() ?? '')
        // Hanya sumber yang tercatat sah (CC-BY, atau ElevenLabs hasil
        // generate dengan ID+tanggal) yang diklaim sebagai kredit; prompt
        // rencana produksi saja tidak diklaim.
        .filter(
          (source) =>
            /cc-by/i.test(source) ||
            (/elevenlabs/i.test(source) && hasValidMusicLicenseProof(source))
        )
        .map((source) => {
          const credit = source.match(/credit(?: cc-by)?:\s*([^|]+)/i)?.[1]?.trim();
          if (/elevenlabs/i.test(source)) {
            return credit && /elevenlabs/i.test(credit)
              ? `Musik ElevenLabs: ${credit}`
              : 'Musik ElevenLabs: Musik dibuat dengan ElevenLabs';
          }
          return credit ? `Musik CC-BY: ${credit}` : `Musik: ${source}`;
        })
    )
  ).slice(0, 20);
  const disclosureBlock = `\n\n${aiDisclosure}${musicCredits.length ? `\n${musicCredits.join('\n')}` : ''}`;
  const description = `${captionIntro}${ctaLine}${chaptersBlock}${disclosureBlock}${hashtagBlock}`.trim();
  const tagsText = tags.join(', ');

  const hasMockTtsAudio = params.edl ? hasMockTtsInEdl(params.edl) : false;

  const voiceSource = params.voiceSource ?? params.edl?.voiceSource;
  const voiceSourceLine = voiceSource
    ? `SUARA:\n${voiceSourceLabel(voiceSource)}`
    : null;

  const copyPasteBlock = [
    ...(hasMockTtsAudio
      ? [
          'CATATAN AUDIO:\n[SIMULASI MOCK] Audio narasi menggunakan placeholder sunyi mock — bukan suara narasi asli.',
        ]
      : []),
    ...(voiceSourceLine ? [voiceSourceLine] : []),
    `JUDUL:\n${cleanTitle}`,
    `DESKRIPSI:\n${description}`,
    `TAG:\n${tagsText || '-'}`,
    chaptersText ? `CHAPTER:\n${chaptersText}` : 'CHAPTER:\n(Tidak ada chapter)',
  ].join('\n\n---\n\n');

  return UploadMetadataSchema.parse({
    generatedAt: new Date().toISOString(),
    platform: params.platform,
    title: cleanTitle.slice(0, 300),
    description: description.slice(0, 5000),
    tags,
    hashtags,
    chapters,
    chaptersText,
    tagsText,
    copyPasteBlock,
    usedTtsSentenceTimestamps,
    hasMockTtsAudio,
    ...(voiceSource ? { voiceSource } : {}),
    aiDisclosure,
    musicCredits,
  });
}
