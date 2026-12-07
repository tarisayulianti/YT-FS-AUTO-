import { z } from 'zod';
import { PLATFORMS } from './constants';

const PlatformSchema = z.enum(PLATFORMS);

export const VideoAnalyticsEntrySchema = z.object({
  id: z.string().trim().min(1).max(120),
  recordedAt: z.string().min(1).max(64),
  title: z.string().trim().min(1, 'Judul video wajib diisi.').max(300),
  platform: PlatformSchema,
  views: z.number().finite().min(0),
  impressions: z.number().finite().min(0),
  ctrPercent: z.number().finite().min(0).max(100),
  avgViewPercent: z.number().finite().min(0).max(100),
  retentionEarlyPercent: z.number().finite().min(0).max(100).optional(),
  retention30sPercent: z.number().finite().min(0).max(100).optional(),
  durationSec: z.number().finite().min(1).max(86400),
  notes: z.string().max(1000).optional(),
});
export type VideoAnalyticsEntry = z.infer<typeof VideoAnalyticsEntrySchema>;

export const AnalyticsPerformerDigestSchema = z.object({
  title: z.string().min(1).max(300),
  ctrPercent: z.number().finite().min(0).max(100),
  avgViewPercent: z.number().finite().min(0).max(100),
  views: z.number().finite().min(0),
});

export const AnalyticsLoopSummarySchema = z.object({
  generatedAt: z.string().min(1).max(64),
  batchMode: z.literal('catat_saja'),
  blockingThresholdsActive: z.literal(false),
  totalVideos: z.number().int().min(0),
  totals: z.object({
    views: z.number().finite().min(0),
    impressions: z.number().finite().min(0),
  }),
  averages: z.object({
    ctrPercent: z.number().finite().min(0).max(100),
    avgViewPercent: z.number().finite().min(0).max(100),
    retentionEarlyPercent: z.number().finite().min(0).max(100).nullable(),
    retention30sPercent: z.number().finite().min(0).max(100).nullable(),
    durationSec: z.number().finite().min(0),
  }),
  topPerformer: AnalyticsPerformerDigestSchema.optional(),
  weakestPerformer: AnalyticsPerformerDigestSchema.optional(),
  observations: z.array(z.string().max(500)).max(12),
  recentEntries: z.array(VideoAnalyticsEntrySchema).max(50),
});
export type AnalyticsLoopSummary = z.infer<typeof AnalyticsLoopSummarySchema>;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Langkah 14 Workflow v2 (Loop Analitik):
 * Membangun ringkasan JSON dari data performa per-video yang diinput manual.
 * Mode batch 1 adalah 'catat_saja' (tanpa ambang pemblokiran otomatis).
 */
export function buildAnalyticsSummary(
  entries: readonly VideoAnalyticsEntry[]
): AnalyticsLoopSummary {
  const validEntries = entries.slice(0, 50).map((e) => VideoAnalyticsEntrySchema.parse(e));
  const totalVideos = validEntries.length;

  if (totalVideos === 0) {
    return AnalyticsLoopSummarySchema.parse({
      generatedAt: new Date().toISOString(),
      batchMode: 'catat_saja',
      blockingThresholdsActive: false,
      totalVideos: 0,
      totals: { views: 0, impressions: 0 },
      averages: {
        ctrPercent: 0,
        avgViewPercent: 0,
        retentionEarlyPercent: null,
        retention30sPercent: null,
        durationSec: 0,
      },
      observations: [
        'Belum ada data performa video yang dicatat. Mode aktif: catat saja (tanpa blokir ambang).',
      ],
      recentEntries: [],
    });
  }

  let totalViews = 0;
  let totalImpressions = 0;
  let sumCtr = 0;
  let sumApv = 0;
  let sumDuration = 0;
  let retEarlySum = 0;
  let retEarlyCount = 0;
  let ret30Sum = 0;
  let ret30Count = 0;

  for (const e of validEntries) {
    totalViews += e.views;
    totalImpressions += e.impressions;
    sumCtr += e.ctrPercent;
    sumApv += e.avgViewPercent;
    sumDuration += e.durationSec;
    if (typeof e.retentionEarlyPercent === 'number') {
      retEarlySum += e.retentionEarlyPercent;
      retEarlyCount += 1;
    }
    if (typeof e.retention30sPercent === 'number') {
      ret30Sum += e.retention30sPercent;
      ret30Count += 1;
    }
  }

  const ranked = validEntries.slice().sort((a, b) => {
    const scoreA = a.ctrPercent * 0.4 + a.avgViewPercent * 0.6;
    const scoreB = b.ctrPercent * 0.4 + b.avgViewPercent * 0.6;
    return scoreB - scoreA || b.views - a.views;
  });

  const top = ranked[0];
  const weakest = ranked[ranked.length - 1];
  const avgCtr = round2(sumCtr / totalVideos);
  const avgApv = round2(sumApv / totalVideos);
  const avgRetEarly = retEarlyCount > 0 ? round2(retEarlySum / retEarlyCount) : null;
  const avgRet30 = ret30Count > 0 ? round2(ret30Sum / ret30Count) : null;
  const avgDur = round2(sumDuration / totalVideos);

  const observations: string[] = [
    `Tercatat ${totalVideos} video (${totalViews.toLocaleString('en-US')} tayangan, rata-rata CTR ${avgCtr}%, APV ${avgApv}%${
      avgRetEarly !== null ? `, Retensi 3-5s ${avgRetEarly}%` : ''
    }).`,
    `Performa tertinggi saat ini: "${top.title}" (CTR ${top.ctrPercent}%, APV ${top.avgViewPercent}%).`,
  ];
  if (totalVideos > 1 && weakest.id !== top.id) {
    observations.push(
      `Performa terendah untuk evaluasi hook/judul: "${weakest.title}" (CTR ${weakest.ctrPercent}%, APV ${weakest.avgViewPercent}%).`
    );
  }
  observations.push('Mode batch 1: catat saja — ringkasan diteruskan ke Langkah 3, 4, dan 5 tanpa blokir otomatis.');

  return AnalyticsLoopSummarySchema.parse({
    generatedAt: new Date().toISOString(),
    batchMode: 'catat_saja',
    blockingThresholdsActive: false,
    totalVideos,
    totals: {
      views: Math.round(totalViews),
      impressions: Math.round(totalImpressions),
    },
    averages: {
      ctrPercent: avgCtr,
      avgViewPercent: avgApv,
      retentionEarlyPercent: avgRetEarly,
      retention30sPercent: avgRet30,
      durationSec: avgDur,
    },
    topPerformer: {
      title: top.title,
      ctrPercent: top.ctrPercent,
      avgViewPercent: top.avgViewPercent,
      views: top.views,
    },
    weakestPerformer:
      totalVideos > 1 && weakest.id !== top.id
        ? {
            title: weakest.title,
            ctrPercent: weakest.ctrPercent,
            avgViewPercent: weakest.avgViewPercent,
            views: weakest.views,
          }
        : undefined,
    observations,
    recentEntries: validEntries,
  });
}

/**
 * Menghasilkan ringkasan teks padat aman-prompt untuk dibaca oleh Langkah 3 (Researcher),
 * Langkah 4 (Draft Judul+Thumbnail), dan Langkah 5 (Scriptwriter).
 */
export function formatAnalyticsSummaryForPrompt(
  summary: AnalyticsLoopSummary | null | undefined
): string | undefined {
  if (!summary || summary.totalVideos === 0) return undefined;
  const parts = [
    `[Loop Analitik (${summary.totalVideos} video, mode=${summary.batchMode})]`,
    `Rata-rata CTR=${summary.averages.ctrPercent}%, APV=${summary.averages.avgViewPercent}%` +
      (summary.averages.retentionEarlyPercent !== null
        ? `, Retensi 3-5s=${summary.averages.retentionEarlyPercent}%`
        : '') +
      (summary.averages.retention30sPercent !== null
        ? `, Retensi 30s=${summary.averages.retention30sPercent}%`
        : ''),
    summary.topPerformer
      ? `Top: "${summary.topPerformer.title}" (CTR ${summary.topPerformer.ctrPercent}%, APV ${summary.topPerformer.avgViewPercent}%)`
      : '',
    summary.weakestPerformer
      ? `Evaluasi: "${summary.weakestPerformer.title}" (CTR ${summary.weakestPerformer.ctrPercent}%, APV ${summary.weakestPerformer.avgViewPercent}%)`
      : '',
  ].filter(Boolean);
  return parts.join(' | ').slice(0, 3000);
}
