import { z } from 'zod';
import type { AnalyticsLoopSummary } from './analyticsLoop';
import type { PackagingOutput, ResearcherOutput, VisualOutput } from './agentSchemas';
import { PLATFORMS } from './constants';
import type { ChannelProfile, HistoryEntry, Platform, StyleProfile } from './schemas';
import { findSelectedResearchIdea } from './researchContext';
import { ProfileLabelSchema, type ProfileLabel } from './profileLabel';

const PlatformSchema = z.enum(PLATFORMS);

/**
 * Aturan Packaging yang sama untuk draft/final judul+thumbnail:
 * judul maks 70 karakter, teks thumbnail maks 4 kata/24 karakter.
 * Draft tidak boleh melanggar aturan yang nanti mengikat Packaging.
 */
export const TITLE_MAX_CHARS = 70;
export const THUMBNAIL_MAIN_TEXT_MAX_WORDS = 4;
export const THUMBNAIL_MAIN_TEXT_MAX_CHARS = 24;

export function countTitleWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Daftar pelanggaran aturan Packaging untuk satu judul + teks thumbnail. */
export function titleThumbnailViolations(
  title: string,
  mainText?: string
): string[] {
  const violations: string[] = [];
  const cleanTitle = title.trim();
  if (!cleanTitle) violations.push('Judul tidak boleh kosong.');
  if (cleanTitle.length > TITLE_MAX_CHARS) {
    violations.push(
      `Judul ${cleanTitle.length} karakter melebihi batas Packaging ${TITLE_MAX_CHARS} karakter.`
    );
  }
  if (mainText !== undefined) {
    const cleanMain = mainText.trim();
    if (!cleanMain) violations.push('Teks thumbnail tidak boleh kosong.');
    if (countTitleWords(cleanMain) > THUMBNAIL_MAIN_TEXT_MAX_WORDS) {
      violations.push(
        `Teks thumbnail ${countTitleWords(cleanMain)} kata melebihi batas Packaging ${THUMBNAIL_MAIN_TEXT_MAX_WORDS} kata.`
      );
    }
    if (cleanMain.length > THUMBNAIL_MAIN_TEXT_MAX_CHARS) {
      violations.push(
        `Teks thumbnail ${cleanMain.length} karakter melebihi batas Packaging ${THUMBNAIL_MAIN_TEXT_MAX_CHARS} karakter.`
      );
    }
  }
  return violations;
}

/** Potong judul ke batas Packaging tanpa memotong di tengah kata bila bisa. */
export function clampTitleToPackagingLimit(title: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= TITLE_MAX_CHARS) return clean;
  const cut = clean.slice(0, TITLE_MAX_CHARS);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= 20 ? cut.slice(0, lastSpace) : cut).trim();
}

/** Potong teks thumbnail ke maks 4 kata/24 karakter (aturan Packaging). */
export function clampThumbnailMainText(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const kept: string[] = [];
  for (const word of words.slice(0, THUMBNAIL_MAIN_TEXT_MAX_WORDS)) {
    const candidate = [...kept, word].join(' ');
    if (candidate.length > THUMBNAIL_MAIN_TEXT_MAX_CHARS) break;
    kept.push(word);
  }
  if (kept.length === 0 && words.length > 0) {
    return words[0].slice(0, THUMBNAIL_MAIN_TEXT_MAX_CHARS);
  }
  return kept.join(' ');
}

/**
 * Skema simpan draft: data lama yang judul/teksnya melebihi aturan
 * Packaging dipotong aman saat dibaca (migrasi), bukan ditolak sampai
 * riwayat hilang. Input baru divalidasi UI lewat titleThumbnailViolations.
 */
const DraftTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .transform((value) => clampTitleToPackagingLimit(value));
const DraftMainTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .transform((value) => clampThumbnailMainText(value));

export const ThumbnailConceptDraftSchema = z.object({
  mainText: DraftMainTextSchema,
  visualElements: z.string().trim().min(1).max(1000),
  colors: z.string().trim().min(1).max(300),
});
export type ThumbnailConceptDraft = z.infer<typeof ThumbnailConceptDraftSchema>;

export const DraftTitleThumbnailOptionSchema = z.object({
  title: DraftTitleSchema,
  thumbnail: ThumbnailConceptDraftSchema,
});
export type DraftTitleThumbnailOption = z.infer<typeof DraftTitleThumbnailOptionSchema>;

export const DraftTitleThumbnailSchema = z.object({
  generatedAt: z.string().min(1).max(64),
  topic: z.string().trim().min(1).max(500),
  platform: PlatformSchema,
  /**
   * Sidik konteks saat draft dibuat (topik/platform/profil/gaya/riset/
   * analitik). Bila konteks berubah, draft ditandai basi dan tidak
   * diteruskan diam-diam ke Penulis.
   */
  contextFingerprint: z.string().min(1).max(64).optional(),
  /** Ringkasan konteks yang benar-benar dipakai draft (jujur bila tanpa riset/gaya). */
  contextSummary: z.string().min(1).max(1000).optional(),
  /** Profil pemilik draft; draft lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  options: z.array(DraftTitleThumbnailOptionSchema).min(3).max(5),
  selectedIndex: z.number().int().min(0).max(4),
  customTitle: z
    .preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      DraftTitleSchema.optional()
    )
    .optional(),
  customThumbnail: ThumbnailConceptDraftSchema.optional(),
});
export type DraftTitleThumbnail = z.infer<typeof DraftTitleThumbnailSchema>;

export const DraftTitleThumbnailBriefSchema = z.object({
  selectedTitle: DraftTitleSchema,
  /** Topik + sidik konteks asal draft, agar brief basi terdeteksi. */
  topic: z.string().trim().min(1).max(500).optional(),
  contextFingerprint: z.string().min(1).max(64).optional(),
  contextSummary: z.string().min(1).max(1000).optional(),
  thumbnailConcept: ThumbnailConceptDraftSchema,
  optionCount: z.number().int().min(1).max(5),
  selectedIndex: z.number().int().min(0).max(4),
});
export type DraftTitleThumbnailBrief = z.infer<typeof DraftTitleThumbnailBriefSchema>;

/**
 * Bukti judul+thumbnail final benar-benar ditetapkan user (bukan sekadar
 * Packaging selesai / riwayat ada). Opsional di riwayat agar data lama
 * tetap terbaca; tanpa field ini langkah final tidak boleh Pass.
 */
export const FinalTitleThumbnailSchema = z.object({
  title: z.string().trim().min(1).max(TITLE_MAX_CHARS),
  thumbnailConcept: z.object({
    mainText: z
      .string()
      .trim()
      .min(1)
      .max(THUMBNAIL_MAIN_TEXT_MAX_CHARS)
      .refine(
        (value) => countTitleWords(value) <= THUMBNAIL_MAIN_TEXT_MAX_WORDS,
        {
          message: `Teks thumbnail final maks ${THUMBNAIL_MAIN_TEXT_MAX_WORDS} kata.`,
        }
      ),
    visualElements: z.string().trim().min(1).max(1000),
    colors: z.string().trim().min(1).max(300),
  }),
  savedAt: z.string().min(1).max(64),
});
export type FinalTitleThumbnail = z.infer<typeof FinalTitleThumbnailSchema>;

/** Bukti final valid: judul + thumbnail tersimpan dan menaati aturan Packaging. */
export function hasFinalTitleThumbnailEvidence(
  entry:
    | { finalTitleThumbnail?: FinalTitleThumbnail | null }
    | null
    | undefined
): boolean {
  const evidence = entry?.finalTitleThumbnail;
  if (!evidence) return false;
  return (
    FinalTitleThumbnailSchema.safeParse(evidence).success &&
    titleThumbnailViolations(evidence.title, evidence.thumbnailConcept.mainText)
      .length === 0
  );
}

export interface GenerateDraftTitleThumbnailParams {
  topic: string;
  platform: Platform;
  profile?: ChannelProfile;
  styleProfile?: StyleProfile;
  researchResult?: ResearcherOutput;
  selectedResearchIdeaTitle?: string;
  /** Periset pipeline akan dijalankan ulang: draft lama berbasis riset lain jadi basi. */
  includeResearch?: boolean;
  analyticsSummary?: AnalyticsLoopSummary | null;
  /** Profil aktif; ganti profil membuat draft lama basi. */
  profileLabel?: ProfileLabel;
}

function cleanTopicSnippet(topic: string): string {
  return topic.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Topik Video';
}

function extractMainOverlayWords(text: string): string {
  const words = text
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, THUMBNAIL_MAIN_TEXT_MAX_WORDS);
  if (words.length === 0) return 'INTI CERITA';
  return clampThumbnailMainText(words.join(' ').toUpperCase());
}

function resolveProfileField(value?: string, custom?: string): string {
  const clean = (value ?? '').trim();
  if (clean === 'Lainnya' && custom?.trim()) return custom.trim();
  return clean;
}

function snippet(text: string | undefined, max: number): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}…` : clean;
}

interface DraftContext {
  topic: string;
  niche: string;
  tone: string;
  audience: string;
  visualTemplate: string;
  styleName: string;
  thumbnailPattern: string;
  hookVisual: string;
  styleColors: string;
  selectedIdeaTitle: string;
  originalAngle: string;
  evidence: string;
  pillarNames: string[];
  seriesNames: string[];
  analyticsTopTitle: string;
  analyticsTotal: number;
}

function extractDraftContext(params: GenerateDraftTitleThumbnailParams): DraftContext {
  const profile = params.profile;
  const style = params.styleProfile;
  const ignored = new Set(style?.ignoredAttributes ?? []);
  const selectedIdea = params.researchResult
    ? findSelectedResearchIdea(
        params.researchResult,
        params.selectedResearchIdeaTitle,
        params.topic
      )
    : undefined;
  // Ide riset hanya dipakai sebagai acuan judul/sudut bila memang cocok
  // dengan topik saat ini; topik yang sudah diganti tidak mewarisi ide lama.
  const ideaMatchesTopic =
    selectedIdea &&
    cleanTopicSnippet(selectedIdea.title).toLowerCase() ===
      cleanTopicSnippet(params.topic).toLowerCase()
      ? selectedIdea
      : undefined;
  const dominantColors =
    style && !ignored.has('color')
      ? style.attributes.color.value.dominantColors.filter(Boolean)
      : [];
  return {
    topic: cleanTopicSnippet(params.topic),
    niche: resolveProfileField(profile?.niche, profile?.customNiche),
    tone: resolveProfileField(profile?.tone, profile?.customTone),
    audience: [
      resolveProfileField(profile?.audience.ageRange, profile?.audience.customAgeRange),
      ...(profile?.audience.interests ?? []),
      profile?.audience.customInterests ?? '',
    ]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(', '),
    visualTemplate: resolveProfileField(
      profile?.visualStyle.template,
      profile?.visualStyle.customTemplate
    ),
    styleName: style?.name ?? '',
    thumbnailPattern:
      style && !ignored.has('thumbnail') ? style.attributes.thumbnail.value : '',
    hookVisual:
      style && !ignored.has('hookVisual') ? style.attributes.hookVisual.value : '',
    styleColors: dominantColors.join(', '),
    selectedIdeaTitle: ideaMatchesTopic?.title ?? '',
    originalAngle: ideaMatchesTopic?.originalAngle?.trim() ?? '',
    evidence: ideaMatchesTopic?.evidence?.trim() ?? '',
    pillarNames: (params.researchResult?.contentPillars ?? []).map((p) => p.name),
    seriesNames: (params.researchResult?.series ?? []).map((s) => s.name),
    analyticsTopTitle: params.analyticsSummary?.topPerformer?.title ?? '',
    analyticsTotal: params.analyticsSummary?.totalVideos ?? 0,
  };
}

/** Sidik konteks draft (FNV-1a atas JSON ternormalisasi); berubah bila konteks berubah. */
export function computeDraftContextFingerprint(
  params: GenerateDraftTitleThumbnailParams
): string {
  const ctx = extractDraftContext(params);
  const material = JSON.stringify({
    profileId: params.profileLabel?.profileId ?? '',
    platform: params.platform,
    includeResearch: Boolean(params.includeResearch),
    topic: ctx.topic.toLowerCase(),
    niche: ctx.niche,
    tone: ctx.tone,
    audience: ctx.audience,
    visualTemplate: ctx.visualTemplate,
    styleName: ctx.styleName,
    thumbnailPattern: ctx.thumbnailPattern,
    hookVisual: ctx.hookVisual,
    styleColors: ctx.styleColors,
    selectedIdeaTitle: ctx.selectedIdeaTitle,
    originalAngle: ctx.originalAngle,
    evidence: ctx.evidence,
    pillarNames: ctx.pillarNames,
    seriesNames: ctx.seriesNames,
    analyticsTopTitle: ctx.analyticsTopTitle,
    analyticsTotal: ctx.analyticsTotal,
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < material.length; i += 1) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `ctx-${hash.toString(16).padStart(8, '0')}-${material.length}`;
}

/**
 * Draft basi bila konteks saat ini (topik/platform/profil/gaya/riset/
 * analitik) berbeda dari konteks saat draft dibuat. Draft lama tanpa
 * sidik konteks dinilai dari topik + platform saja.
 */
export function isDraftTitleThumbnailStale(
  draft: DraftTitleThumbnail,
  currentParams: GenerateDraftTitleThumbnailParams
): boolean {
  if (draft.contextFingerprint) {
    return draft.contextFingerprint !== computeDraftContextFingerprint(currentParams);
  }
  return (
    draft.topic.toLowerCase() !== cleanTopicSnippet(currentParams.topic).toLowerCase() ||
    draft.platform !== currentParams.platform
  );
}

function summarizeDraftContext(ctx: DraftContext, hasResearch: boolean): string {
  const parts = [
    ctx.niche ? `niche ${ctx.niche}` : 'tanpa niche profil',
    ctx.tone ? `nada ${ctx.tone}` : 'tanpa nada profil',
    ctx.audience ? `audiens ${ctx.audience}` : 'tanpa audiens profil',
    ctx.styleName
      ? `profil gaya ${ctx.styleName}`
      : ctx.visualTemplate
        ? `gaya visual profil ${ctx.visualTemplate}`
        : 'tanpa profil gaya',
    hasResearch
      ? ctx.selectedIdeaTitle
        ? `riset ide terpilih + ${ctx.pillarNames.length} pilar + ${ctx.seriesNames.length} seri`
        : `hasil riset (${ctx.pillarNames.length} pilar, ${ctx.seriesNames.length} seri; tanpa ide yang cocok persis dengan topik)`
      : 'tanpa hasil riset',
    ctx.analyticsTotal > 0
      ? `analitik ${ctx.analyticsTotal} video`
      : 'tanpa data analitik',
  ];
  return `Konteks draft: ${parts.join('; ')}.`;
}

/**
 * Langkah 4 Workflow v2: menghasilkan 4 opsi judul + konsep thumbnail
 * SEBELUM penulisan naskah, memakai konteks riset (ide terpilih, sudut
 * orisinal, pilar/seri), profil channel (niche/nada/audiens/gaya visual),
 * dan profil gaya (pola thumbnail/warna/hook) yang benar-benar tersedia —
 * bukan pola template edukasi generik. Konteks yang tidak ada dinyatakan
 * jujur di contextSummary, bukan dikarang.
 */
export function generateDraftTitleThumbnailOptions(
  params: GenerateDraftTitleThumbnailParams
): DraftTitleThumbnail {
  const ctx = extractDraftContext(params);
  const baseTopic = ctx.topic;
  const isShorts = params.platform !== 'youtube_long';
  const frameNote = isShorts
    ? 'frame vertikal 9:16, subjek aman dari UI Shorts, hook visual 3-5 detik pertama'
    : 'komposisi horizontal dengan subjek utama jelas';
  const styleVisual = ctx.thumbnailPattern || ctx.hookVisual || ctx.visualTemplate;
  const colors =
    ctx.styleColors ||
    'Biru gelap #0F172A, putih #F8FAFC, aksen amber #F59E0B';
  const pillar = ctx.pillarNames[0] ?? '';
  const series = ctx.seriesNames[0] ?? '';
  const analyticsHint = ctx.analyticsTopTitle
    ? ` Pola judul teratas analitik: ${snippet(ctx.analyticsTopTitle, 60)}.`
    : '';

  const options: DraftTitleThumbnailOption[] = [
    {
      title: clampTitleToPackagingLimit(ctx.selectedIdeaTitle || baseTopic),
      thumbnail: {
        mainText: clampThumbnailMainText(`${extractMainOverlayWords(baseTopic)}?`),
        visualElements: snippet(
          `${styleVisual ? `${styleVisual}. ` : ''}Subjek utama terkait ${baseTopic} di ${frameNote}.${pillar ? ` Pilar: ${pillar}.` : ''}${analyticsHint}`,
          500
        ),
        colors,
      },
    },
    {
      title: clampTitleToPackagingLimit(
        ctx.originalAngle
          ? `${baseTopic}: ${snippet(ctx.originalAngle, 80)}`
          : ctx.niche
            ? `${baseTopic} — ${ctx.niche}${ctx.tone ? `, ${ctx.tone.toLowerCase()}` : ''}`
            : baseTopic
      ),
      thumbnail: {
        mainText: extractMainOverlayWords(ctx.originalAngle || ctx.niche || baseTopic),
        visualElements: snippet(
          `${ctx.hookVisual ? `${ctx.hookVisual}. ` : ''}Ekspresi/momen kunci ${baseTopic} di ${frameNote}.${ctx.originalAngle ? ` Sudut orisinal: ${snippet(ctx.originalAngle, 160)}` : ''}${ctx.evidence ? ` Dasar riset: ${snippet(ctx.evidence, 120)}` : ''}`,
          500
        ),
        colors,
      },
    },
    {
      title: clampTitleToPackagingLimit(
        series
          ? `[${snippet(series, 40)}] ${baseTopic}`
          : pillar
            ? `${snippet(pillar, 50)}: ${baseTopic}`
            : baseTopic
      ),
      thumbnail: {
        mainText: extractMainOverlayWords(series || pillar || baseTopic),
        visualElements: snippet(
          `${series ? `Identitas seri ${series}; ` : pillar ? `Identitas pilar ${pillar}; ` : ''}satu subjek dominan terkait ${baseTopic} di ${frameNote}.${ctx.audience ? ` Audiens: ${ctx.audience}.` : ''}`,
          500
        ),
        colors,
      },
    },
    {
      title: clampTitleToPackagingLimit(
        ctx.pillarNames[1]
          ? `${baseTopic} (${snippet(ctx.pillarNames[1], 50)})`
          : ctx.tone
            ? `${baseTopic} — diceritakan ${ctx.tone.toLowerCase()}`
            : baseTopic
      ),
      thumbnail: {
        mainText: extractMainOverlayWords(ctx.pillarNames[1] || baseTopic),
        visualElements: snippet(
          `Momen pembuka ${baseTopic} yang langsung terbaca di layar kecil, ${frameNote}.${styleVisual ? ` Acuan gaya: ${snippet(styleVisual, 160)}` : ''}`,
          500
        ),
        colors,
      },
    },
  ];

  // Aturan Packaging juga melarang judul duplikat: opsi draft wajib unik.
  const seenTitles = new Set<string>();
  const angleSuffixes = ['Fakta Kuncinya', 'Kenapa Penting', 'Sudut Lainnya'];
  for (const [index, option] of options.entries()) {
    let title = option.title;
    if (seenTitles.has(title.toLowerCase())) {
      const suffix = angleSuffixes[index - 1] ?? `Bagian ${index + 1}`;
      title = clampTitleToPackagingLimit(
        `${clampTitleToPackagingLimit(title).slice(0, TITLE_MAX_CHARS - suffix.length - 3).trim()} — ${suffix}`
      );
      option.title = title;
    }
    seenTitles.add(title.toLowerCase());
  }

  return DraftTitleThumbnailSchema.parse({
    generatedAt: new Date().toISOString(),
    topic: baseTopic,
    platform: params.platform,
    contextFingerprint: computeDraftContextFingerprint(params),
    ...(params.profileLabel ? { profileLabel: params.profileLabel } : {}),
    contextSummary: summarizeDraftContext(ctx, Boolean(params.researchResult)),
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
    topic: draft.topic,
    ...(draft.contextFingerprint
      ? { contextFingerprint: draft.contextFingerprint }
      : {}),
    ...(draft.contextSummary ? { contextSummary: draft.contextSummary } : {}),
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
  const violations = titleThumbnailViolations(
    cleanTitle,
    params.thumbnailConcept?.mainText
  );
  if (violations.length > 0) {
    throw new Error(violations.join(' '));
  }
  const finalEvidence = (
    thumbnailConcept: ThumbnailConceptDraft
  ): FinalTitleThumbnail =>
    FinalTitleThumbnailSchema.parse({
      title: cleanTitle,
      thumbnailConcept: {
        mainText: thumbnailConcept.mainText.trim(),
        visualElements: thumbnailConcept.visualElements.trim(),
        colors: thumbnailConcept.colors.trim(),
      },
      savedAt: new Date().toISOString(),
    });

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
      finalTitleThumbnail: finalEvidence(
        nextThumbnails[0] ?? {
          mainText: extractMainOverlayWords(cleanTitle),
          visualElements: `Visual utama sesuai topik ${entry.input.topic.slice(0, 80)}`,
          colors: 'Gelap kontras tinggi, teks putih bersih',
        }
      ),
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
    finalTitleThumbnail: finalEvidence(minimalPackaging.thumbnailConcepts[0]),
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
