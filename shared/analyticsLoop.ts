import { z } from 'zod';
import { PLATFORMS } from './constants';
import { ProfileLabelSchema } from './profileLabel';

const PlatformSchema = z.enum(PLATFORMS);

export const VideoAnalyticsEntrySchema = z.object({
  id: z.string().trim().min(1).max(120),
  recordedAt: z.string().min(1).max(64),
  title: z.string().trim().min(1, 'Judul video wajib diisi.').max(300),
  platform: PlatformSchema,
  /**
   * Label niche video saat dicatat, untuk penyaringan validasi niche.
   * Opsional agar entri lama tetap valid; entri tanpa label tidak
   * diatribusikan diam-diam ke niche mana pun.
   */
  niche: z.string().trim().min(1).max(500).optional(),
  /** Profil pemilik saat dicatat; entri lama tanpa label profil. */
  profileLabel: ProfileLabelSchema.optional(),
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
 * Item audit 7: mengubah catatan per video tersimpan (maks 50, sama dengan
 * batas ringkasan + persistensi) menjadi teks CSV yang bisa dibaca Analis
 * Performa sebagai `metricsText`.
 *
 * Kepala kolom dipilih agar cocok dengan parser gerbang Analis
 * (`parseAnalystMetrics` di agentSchemas): "Impresi" dibaca sebagai
 * impresi (dipakai cek minimum 1.000 impresi/video), "Retensi 3-5 detik"
 * sebagai retensi awal, "APV", "CTR", dan "Durasi (detik)" sebagai durasi.
 * "Tontonan" tidak dibaca gerbang tapi terlihat model sebagai konteks.
 * Judul dibersihkan dari koma/kutip/baris baru agar tidak menggeser kolom
 * (parser gerbang memisah baris secara naif per koma); angka persen
 * ditulis apa adanya dari catatan.
 * Retensi 3-5 detik yang tidak tercatat dibiarkan kosong supaya gerbang
 * menandainya "belum tercatat", bukan ditebak. Catatan observasi bebas
 * tidak ikut — bukan metrik.
 */
export function formatAnalyticsEntriesAsCsv(
  entries: readonly VideoAnalyticsEntry[]
): string {
  const validEntries = entries.slice(0, 50);
  if (validEntries.length === 0) return '';
  const formatPct = (value: number): string =>
    `${value.toFixed(2).replace(/\.?0+$/, '')}%`;
  const sanitizeTitle = (title: string): string => {
    const cleaned = title.replace(/["\r\n,;]+/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || '(tanpa judul)';
  };
  const lines = ['Judul,Platform,Impresi,Tontonan,Retensi 3-5 detik,APV,CTR,Durasi (detik)'];
  for (const entry of validEntries) {
    lines.push(
      [
        sanitizeTitle(entry.title),
        entry.platform,
        String(Math.round(entry.impressions)),
        String(Math.round(entry.views)),
        entry.retentionEarlyPercent === undefined
          ? ''
          : formatPct(entry.retentionEarlyPercent),
        formatPct(entry.avgViewPercent),
        formatPct(entry.ctrPercent),
        String(Math.round(entry.durationSec)),
      ].join(',')
    );
  }
  return lines.join('\n');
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
