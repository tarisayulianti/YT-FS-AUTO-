import { z } from 'zod';
import type { AnalyticsLoopSummary } from './analyticsLoop';
import type { PackagingOutput, ResearcherOutput, VisualOutput } from './agentSchemas';
import { PLATFORMS } from './constants';
import type { ChannelProfile, HistoryEntry, Platform } from './schemas';

const PlatformSchema = z.enum(PLATFORMS);

export const ThumbnailConceptDraftSchema = z.object({
  mainText: z.string().trim().min(1).max(200),
  visualElements: z.string().trim().min(1).max(1000),
  colors: z.string().trim().min(1).max(300),
});
export type ThumbnailConceptDraft = z.infer<typeof ThumbnailConceptDraftSchema>;

export const DraftTitleThumbnailOptionSchema = z.object({
  title: z.string().trim().min(1).max(300),
  thumbnail: ThumbnailConceptDraftSchema,
});
export type DraftTitleThumbnailOption = z.infer<typeof DraftTitleThumbnailOptionSchema>;

export const DraftTitleThumbnailSchema = z.object({
  generatedAt: z.string().min(1).max(64),
  topic: z.string().trim().min(1).max(500),
  platform: PlatformSchema,
  options: z.array(DraftTitleThumbnailOptionSchema).min(3).max(5),
  selectedIndex: z.number().int().min(0).max(4),
  customTitle: z.string().trim().max(300).optional(),
  customThumbnail: ThumbnailConceptDraftSchema.optional(),
});
export type DraftTitleThumbnail = z.infer<typeof DraftTitleThumbnailSchema>;

export const DraftTitleThumbnailBriefSchema = z.object({
  selectedTitle: z.string().trim().min(1).max(300),
  thumbnailConcept: ThumbnailConceptDraftSchema,
  optionCount: z.number().int().min(1).max(5),
  selectedIndex: z.number().int().min(0).max(4),
});
export type DraftTitleThumbnailBrief = z.infer<typeof DraftTitleThumbnailBriefSchema>;

export interface GenerateDraftTitleThumbnailParams {
  topic: string;
  platform: Platform;
  profile?: ChannelProfile;
  researchResult?: ResearcherOutput;
  analyticsSummary?: AnalyticsLoopSummary | null;
}

function cleanTopicSnippet(topic: string): string {
  return topic.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Topik Video';
}

function extractMainOverlayWords(text: string): string {
  const words = text
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (words.length === 0) return 'FAKTA UTAMA';
  return words.join(' ').toUpperCase().slice(0, 40);
}

/**
 * Langkah 4 Workflow v2: menghasilkan 3-5 opsi judul + konsep thumbnail
 * SEBELUM penulisan naskah dimulai, sehingga Scriptwriter menerima arah judul & visual thumbnail yang jelas.
 */
export function generateDraftTitleThumbnailOptions(
  params: GenerateDraftTitleThumbnailParams
): DraftTitleThumbnail {
  const baseTopic = cleanTopicSnippet(params.topic);
  const shortOverlay = extractMainOverlayWords(baseTopic);
  const topIdeaTitle = params.researchResult?.ideas?.[0]?.title?.trim();
  const isShorts = params.platform !== 'youtube_long';
  const hasAnalyticsSignal = Boolean(
    params.analyticsSummary && params.analyticsSummary.totalVideos > 0
  );
  const analyticsHint =
    hasAnalyticsSignal && params.analyticsSummary?.topPerformer
      ? ` (pola teratas: ${params.analyticsSummary.topPerformer.title.slice(0, 40)})`
      : '';

  const options: DraftTitleThumbnailOption[] = [
    {
      title: topIdeaTitle
        ? topIdeaTitle.slice(0, 140)
        : `Fakta Penting: ${baseTopic}`.slice(0, 140),
      thumbnail: {
        mainText: `${shortOverlay}?`,
        visualElements: isShorts
          ? `Close-up objek utama terkait ${baseTopic} di tengah frame vertikal 9:16${analyticsHint}`
          : `Komposisi rule-of-thirds fokus subjek ${baseTopic} dengan kontras latar bersih${analyticsHint}`,
        colors: 'Biru gelap #0F172A, putih #F8FAFC, aksen amber #F59E0B',
      },
    },
    {
      title: `Kenapa ${baseTopic} Bisa Terjadi? Ini Penjelasannya`.slice(0, 140),
      thumbnail: {
        mainText: 'KENAPA BISA?',
        visualElements: `Perbandingan visual sebab-akibat untuk ${baseTopic} dengan panah penunjuk bersih`,
        colors: 'Hitam arang #090D16, cyan terang #38BDF8, putih #FFFFFF',
      },
    },
    {
      title: isShorts
        ? `${baseTopic} dalam 60 Detik: Hal yang Sering Terlewat`
        : `Bedah Lengkap ${baseTopic}: Data, Mekanisme, dan Dampaknya`,
      thumbnail: {
        mainText: isShorts ? '60 DETIK PAHAM' : 'BEDAH DATA',
        visualElements: `Infografik ringkas / ikon fokus tunggal mengenai ${baseTopic} tanpa teks berlebih`,
        colors: 'Hijau zamrud #10B981, slate gelap #1E293B, putih bersih #F1F5F9',
      },
    },
    {
      title: `Kesalahan Umum Soal ${baseTopic} (Dan Fakta Sebenarnya)`.slice(0, 140),
      thumbnail: {
        mainText: 'MITOS VS FAKTA',
        visualElements: `Split-screen kiri-kanan membandingkan asumsi keliru vs fakta ${baseTopic}`,
        colors: 'Merah koral #F43F5E, biru tua #0F172A, putih #FFFFFF',
      },
    },
  ];

  return DraftTitleThumbnailSchema.parse({
    generatedAt: new Date().toISOString(),
    topic: baseTopic,
    platform: params.platform,
    options,
    selectedIndex: 0,
  });
}

export function resolveSelectedDraftTitleThumbnail(
  draft: DraftTitleThumbnail
): { title: string; thumbnail: ThumbnailConceptDraft } {
  const safeIndex = Math.max(0, Math.min(draft.options.length - 1, draft.selectedIndex));
  const chosenOption = draft.options[safeIndex];
  const title = draft.customTitle?.trim() || chosenOption.title;
  const thumbnail = draft.customThumbnail ?? chosenOption.thumbnail;
  return { title, thumbnail };
}

export function toDraftTitleThumbnailBrief(
  draft: DraftTitleThumbnail
): DraftTitleThumbnailBrief {
  const resolved = resolveSelectedDraftTitleThumbnail(draft);
  return DraftTitleThumbnailBriefSchema.parse({
    selectedTitle: resolved.title,
    thumbnailConcept: resolved.thumbnail,
    optionCount: draft.options.length,
    selectedIndex: draft.selectedIndex,
  });
}

export interface FinalTitleThumbnailReviewData {
  draftTitle: string;
  draftThumbnail?: ThumbnailConceptDraft;
  visualShotsSummary: Array<{
    no: number;
    visual: string;
    durationSec: number;
  }>;
  suggestedTitles: string[];
  suggestedThumbnails: ThumbnailConceptDraft[];
  currentHistoryTitle: string;
}

/**
 * Langkah 10 Workflow v2: menampilkan draft judul+thumbnail bersama shot list visual kunci
 * agar pengguna dapat merevisi dan menetapkan judul+thumbnail final setelah visual selesai.
 */
export function prepareFinalTitleThumbnailReview(params: {
  draft?: DraftTitleThumbnail | DraftTitleThumbnailBrief | null;
  visualOutput?: VisualOutput | null;
  packagingOutput?: PackagingOutput | null;
  historyEntry?: HistoryEntry | null;
}): FinalTitleThumbnailReviewData {
  const pkg = params.packagingOutput;
  const entry = params.historyEntry;
  const currentTitleIdx = entry?.selection.titleIndex ?? 0;
  const currentHistoryTitle =
    pkg?.titles?.[currentTitleIdx]?.trim() ||
    pkg?.titles?.[0]?.trim() ||
    entry?.input.topic.trim() ||
    '';

  let draftTitle = '';
  let draftThumbnail: ThumbnailConceptDraft | undefined;
  if (params.draft) {
    if ('options' in params.draft) {
      const resolved = resolveSelectedDraftTitleThumbnail(params.draft);
      draftTitle = resolved.title;
      draftThumbnail = resolved.thumbnail;
    } else {
      draftTitle = params.draft.selectedTitle;
      draftThumbnail = params.draft.thumbnailConcept;
    }
  }

  const visualShotsSummary = (params.visualOutput?.shotList ?? [])
    .slice(0, 6)
    .map((shot) => ({
      no: shot.no,
      visual: shot.visual,
      durationSec: shot.durationSec,
    }));

  const suggestedTitles = Array.from(
    new Set(
      [
        draftTitle,
        ...(pkg?.titles ?? []),
        currentHistoryTitle,
      ]
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).slice(0, 8);

  const suggestedThumbnails: ThumbnailConceptDraft[] = [];
  if (draftThumbnail) suggestedThumbnails.push(draftThumbnail);
  for (const tc of pkg?.thumbnailConcepts ?? []) {
    suggestedThumbnails.push(tc);
  }

  return {
    draftTitle: draftTitle || currentHistoryTitle,
    draftThumbnail,
    visualShotsSummary,
    suggestedTitles,
    suggestedThumbnails: suggestedThumbnails.slice(0, 5),
    currentHistoryTitle,
  };
}

/**
 * Memperbarui judul final pada field riwayat YANG SUDAH ADA (`packaging.titles[selection.titleIndex]`),
 * tanpa menambahkan field judul duplikat pada HistoryEntry.
 */
export function applyFinalTitleToHistoryEntry(
  entry: HistoryEntry,
  params: {
    title: string;
    selectionIndex?: number;
    thumbnailConcept?: ThumbnailConceptDraft;
  }
): HistoryEntry {
  const cleanTitle = params.title.trim();
  if (!cleanTitle) {
    throw new Error('Judul final tidak boleh kosong.');
  }

  const existingPackaging = entry.run.steps.packaging.result?.output as PackagingOutput | undefined;
  const targetIndex =
    params.selectionIndex !== undefined && params.selectionIndex >= 0
      ? params.selectionIndex
      : entry.selection.titleIndex;

  if (existingPackaging && Array.isArray(existingPackaging.titles)) {
    const nextTitles = [...existingPackaging.titles];
    if (targetIndex < nextTitles.length) {
      nextTitles[targetIndex] = cleanTitle;
    } else {
      nextTitles.push(cleanTitle);
    }
    const finalIndex = targetIndex < nextTitles.length ? targetIndex : nextTitles.length - 1;

    const nextThumbnails = params.thumbnailConcept
      ? [
          params.thumbnailConcept,
          ...(existingPackaging.thumbnailConcepts ?? []).slice(1),
        ]
      : existingPackaging.thumbnailConcepts;

    const updatedPackaging: PackagingOutput = {
      ...existingPackaging,
      titles: nextTitles,
      thumbnailConcepts: nextThumbnails,
    };

    const existingPkgResult = entry.run.steps.packaging.result!;
    return {
      ...entry,
      selection: {
        ...entry.selection,
        titleIndex: finalIndex,
      },
      run: {
        ...entry.run,
        steps: {
          ...entry.run.steps,
          packaging: {
            ...entry.run.steps.packaging,
            result: {
              ...existingPkgResult,
              output: updatedPackaging,
            },
          },
        },
      },
    };
  }

  // Jika langkah packaging di-skip atau belum berjalan, buat struktur packaging tunggal minimal
  const minimalPackaging: PackagingOutput = {
    titles: [cleanTitle],
    thumbnailConcepts: [
      params.thumbnailConcept ?? {
        mainText: extractMainOverlayWords(cleanTitle),
        visualElements: `Visual utama sesuai topik ${entry.input.topic.slice(0, 80)}`,
        colors: 'Gelap kontras tinggi, teks putih bersih',
      },
    ],
    captions: [entry.input.topic],
    keywords: [entry.input.topic.slice(0, 80)],
    hashtags: ['#Edukasi'],
    playlistSuggestion: 'Utama',
  };

  return {
    ...entry,
    selection: {
      ...entry.selection,
      titleIndex: 0,
    },
    run: {
      ...entry.run,
      steps: {
        ...entry.run.steps,
        packaging: {
          status: entry.run.steps.packaging.status === 'idle' ? 'done' : entry.run.steps.packaging.status,
          result: {
            agentId: 'packaging',
            output: minimalPackaging,
            model: 'manual-final-title',
            latencyMs: 0,
          },
        },
      },
    },
  };
}
