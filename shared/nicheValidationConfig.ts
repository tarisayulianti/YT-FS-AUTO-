import { z } from 'zod';

/**
 * Konfigurasi Ambang Validasi Niche (Langkah 2) — khusus Shorts (prioritas utama).
 *
 * SUMBER ANGKA & KETERBATASAN:
 * - minApvPct = 30: Di bawah median APV Shorts 42,6% (dataset 213 Shorts Sep–Nov 2026, asendify.co),
 *   sehingga berfungsi sebagai batas longgar khusus Shorts (BUKAN benchmark long-form).
 * - minRetentionEarlyPct = 60: Target retensi 3–5 detik pertama minimal 60%, khusus Shorts.
 * - maxCompetitionScore = 90: Ambang skor kompetisi yang bisa diubah user.
 *
 * SKOR KOMPETISI — PROXY JUJUR DARI DATA SENDIRI (bukan data pasar):
 * Tidak ada data jumlah/sampel kompetitor eksternal tercatat di aplikasi,
 * jadi skor kompetisi TIDAK mengklaim mengukur pasar. Yang dihitung
 * aplikasi adalah proxy kejenuhan dari data analitik tercatat sendiri:
 * persentase video layak di niche/platform ini yang APV-nya di bawah
 * ambang rumah — makin banyak video sendiri yang tidak menahan penonton,
 * makin sulit menonjol di niche ini menurut data sendiri. Skor 0 = semua
 * video layak di atas ambang APV; skor 100 = semua di bawah ambang.
 * Label "proxy dari data sendiri" selalu menyertai angka ini di detail
 * hasil, supaya tidak dibaca sebagai skor kompetitor pasar.
 *
 * Batch pertama beroperasi dalam mode "catat saja" (log-only).
 */

export const NicheValidationThresholdsSchema = z.object({
  minApvPct: z.number().finite().min(0).max(100).nullable(),
  minRetentionEarlyPct: z.number().finite().min(0).max(100).nullable(),
  maxCompetitionScore: z.number().finite().min(0).max(100).nullable(),
});

export type NicheValidationThresholds = z.infer<typeof NicheValidationThresholdsSchema>;

export const NICHE_VALIDATION_THRESHOLDS_CONFIG: NicheValidationThresholds =
  NicheValidationThresholdsSchema.parse({
    minApvPct: 30,
    minRetentionEarlyPct: 60,
    maxCompetitionScore: 90,
  });

/**
 * Hierarki metrik Shorts rumah (prioritas utama channel): retensi
 * 3-5 detik pertama (swipe vs lanjut nonton) > APV > CTR. CTR Shorts
 * tidak mengalahkan dua metrik retensi di atasnya.
 */
export const SHORTS_METRIC_HIERARCHY = [
  'retensi 3-5 detik pertama',
  'APV (persentase rata-rata ditonton)',
  'CTR',
] as const;

/**
 * Brief ambang rumah untuk disuntikkan ke input/prompt Analis Performa.
 * Semua angka berasal dari konfigurasi di atas (satu sumber), bukan
 * ditulis ulang di prompt. Skor kompetisi dihitung aplikasi dari data
 * analitik tercatat (proxy dari data sendiri, bukan data kompetitor
 * pasar) — agen tidak boleh mengarang skor dari luar data tercatat.
 */
export const HouseThresholdsBriefSchema = z.object({
  metricHierarchy: z.array(z.string().min(1).max(200)).min(1).max(10),
  minRetentionEarlyPct: z.number().finite().min(0).max(100).nullable(),
  minApvPct: z.number().finite().min(0).max(100).nullable(),
  maxCompetitionScore: z.number().finite().min(0).max(100).nullable(),
  competitionNote: z.string().min(1).max(1000),
  minImpressionsPerVideo: z.number().int().min(0),
  minSampleVideos: z.number().int().min(1),
  sourceNote: z.string().min(1).max(1000),
});
export type HouseThresholdsBrief = z.infer<typeof HouseThresholdsBriefSchema>;

export function buildHouseThresholdsBrief(
  thresholds: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG
): HouseThresholdsBrief {
  return HouseThresholdsBriefSchema.parse({
    metricHierarchy: [...SHORTS_METRIC_HIERARCHY],
    minRetentionEarlyPct: thresholds.minRetentionEarlyPct,
    minApvPct: thresholds.minApvPct,
    maxCompetitionScore: thresholds.maxCompetitionScore,
    competitionNote:
      'Skor kompetisi dihitung aplikasi dari data analitik tercatat (proxy dari data sendiri, bukan data kompetitor pasar): persentase video tercatat di niche ini yang APV-nya di bawah ambang rumah — makin tinggi, makin sulit menonjol menurut data sendiri; jangan mengarang skor kompetisi dari luar data tercatat, pakai angka yang dihitung aplikasi, dan jangan menyatakan lulus/gagal kompetisi tanpa angka itu.',
    minImpressionsPerVideo: NICHE_VALIDATION_MIN_IMPRESSIONS,
    minSampleVideos: NICHE_VALIDATION_MIN_SAMPLE,
    sourceNote:
      'Ambang APV adalah batas longgar Shorts (di bawah median APV Shorts 42,6% dari dataset 213 Shorts Sep-Nov 2026, asendify.co); ambang retensi 3-5 detik adalah target rumah Shorts. Ambang kosong (null) berarti belum dikonfigurasi: tandai belum dikonfigurasi, jangan mengarang angka pengganti.',
  });
}

export function isNicheValidationConfigured(
  config: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG
): boolean {
  return (
    config.minApvPct !== null &&
    config.minRetentionEarlyPct !== null &&
    config.maxCompetitionScore !== null
  );
}

export interface NicheValidationDataPoint {
  avgViewPercent: number;
  retentionEarlyPercent?: number;
  /** Impresi video; tanpa angka ini minimum impresi tidak bisa diverifikasi. */
  impressions?: number;
  platform?: string;
  /** Label niche video saat dicatat; entri lama mungkin belum punya label. */
  niche?: string;
}

/** Ruang lingkup validasi: hanya data niche + platform ini yang dinilai. */
export interface NicheValidationScope {
  niche?: string;
  platform?: string;
}

/**
 * Minimum impresi per video agar datanya layak dinilai (keputusan workflow:
 * tiap video minimal ~1.000 impresi; kurang dari itu = belum cukup data,
 * bukan gagal).
 */
export const NICHE_VALIDATION_MIN_IMPRESSIONS = 1000;

/**
 * Minimum video layak sebelum vonis fail/lulus ambang terukur dikeluarkan,
 * agar 1-2 video buruk tidak memvonis niche (penilaian memakai median).
 */
export const NICHE_VALIDATION_MIN_SAMPLE = 3;

export interface NicheValidationResult {
  status: 'pass' | 'fail' | 'pending';
  detail: string;
  sampleSize: number;
  medianApvPct: number | null;
  medianRetentionEarlyPct: number | null;
  /**
   * Skor kompetisi 0–100 (proxy dari data sendiri): persentase video layak
   * di niche/platform ini yang APV-nya di bawah ambang rumah. Null bila
   * belum terhitung (ambang belum dikonfigurasi / sampel belum cukup).
   */
  competitionScore: number | null;
  /** Penjelasan asal skor kompetisi (selalu menyebut ini proxy data sendiri). */
  competitionDetail: string;
  /** Entri tersaring keluar karena niche/platform tidak cocok/belum berlabel. */
  excludedOutOfScope: number;
  /** Entri dalam ruang lingkup tetapi impresi < minimum/tidak tercatat. */
  excludedInsufficientImpressions: number;
}

/** Label niche efektif profil: customNiche bila niche = 'Lainnya'. */
export function resolveNicheLabel(
  profile?: { niche?: string; customNiche?: string } | null
): string | undefined {
  if (!profile) return undefined;
  const label =
    profile.niche === 'Lainnya' ? profile.customNiche?.trim() : profile.niche?.trim();
  return label ? label : undefined;
}

function normalizeLabel(value?: string): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 100) / 100;
}

/**
 * Skor kompetisi dari data analitik tercatat — PROXY, bukan skor pasar.
 *
 * Rumus: 100 × (video layak di niche/platform ini yang APV-nya di bawah
 * ambang rumah) / (semua video layak). Makin banyak video sendiri yang
 * tidak menahan penonton di niche ini, makin tinggi skornya (= makin
 * sulit menonjol menurut data sendiri). Mengembalikan null bila ambang
 * APV belum dikonfigurasi atau tidak ada video layak — tidak dikarang.
 * Pemanggil wajib menampilkan skor ini bersama label proxy-nya, bukan
 * sebagai "skor kompetitor pasar".
 */
export function computeCompetitionScore(
  usableEntries: readonly NicheValidationDataPoint[],
  thresholds: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG
): { score: number | null; belowThreshold: number; total: number } {
  const total = usableEntries.length;
  if (thresholds.minApvPct === null || total === 0) {
    return { score: null, belowThreshold: 0, total };
  }
  const belowThreshold = usableEntries.filter(
    (e) => e.avgViewPercent < (thresholds.minApvPct as number)
  ).length;
  return { score: Math.round((belowThreshold / total) * 100), belowThreshold, total };
}

/**
 * Status validasi niche dari data analitik nyata yang sudah dicatat user.
 * Data disaring per niche/platform (scope) dan per minimum impresi; vonis
 * memakai median dan baru keluar setelah sampel minimum terpenuhi — di
 * bawah itu statusnya 'pending' (belum cukup data), bukan 'fail'.
 * Skor kompetisi dihitung aplikasi sebagai proxy dari data sendiri (lihat
 * computeCompetitionScore); status 'pass' mensyaratkan ketiga ambang:
 * APV, retensi 3–5 detik, dan skor kompetisi.
 */
export function evaluateNicheValidation(
  entries: readonly NicheValidationDataPoint[],
  thresholds: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG,
  scope?: NicheValidationScope
): NicheValidationResult {
  const scopeNiche = normalizeLabel(scope?.niche);
  const scopePlatform = normalizeLabel(scope?.platform);
  let excludedOutOfScope = 0;
  let excludedInsufficientImpressions = 0;
  const usable = entries.filter((e) => {
    if (scopeNiche && normalizeLabel(e.niche) !== scopeNiche) {
      excludedOutOfScope += 1;
      return false;
    }
    if (scopePlatform && normalizeLabel(e.platform) !== scopePlatform) {
      excludedOutOfScope += 1;
      return false;
    }
    if (
      typeof e.impressions !== 'number' ||
      !Number.isFinite(e.impressions) ||
      e.impressions < NICHE_VALIDATION_MIN_IMPRESSIONS
    ) {
      excludedInsufficientImpressions += 1;
      return false;
    }
    return (
      Number.isFinite(e.avgViewPercent) &&
      typeof e.retentionEarlyPercent === 'number' &&
      Number.isFinite(e.retentionEarlyPercent)
    );
  });
  const medianApvPct = median(usable.map((e) => e.avgViewPercent));
  const medianRetentionEarlyPct = median(usable.map((e) => e.retentionEarlyPercent as number));
  const competition = computeCompetitionScore(usable, thresholds);
  const competitionDetail =
    competition.score === null
      ? `Skor kompetisi belum terhitung: butuh minimal ${NICHE_VALIDATION_MIN_SAMPLE} video layak di niche/platform ini (proxy dari data sendiri, bukan data kompetitor pasar).`
      : `Skor kompetisi ${competition.score} (proxy dari data sendiri: ${competition.belowThreshold} dari ${competition.total} video tercatat di niche ini APV-nya di bawah ambang ${thresholds.minApvPct}%) — bukan skor kompetitor pasar.`;
  const base = {
    sampleSize: usable.length,
    medianApvPct,
    medianRetentionEarlyPct,
    competitionScore: competition.score,
    competitionDetail,
    excludedOutOfScope,
    excludedInsufficientImpressions,
  };
  if (!isNicheValidationConfigured(thresholds)) {
    return { ...base, competitionScore: null, competitionDetail: 'Skor kompetisi belum terhitung: ambang validasi niche belum dikonfigurasi.', status: 'pending', detail: 'Ambang validasi niche belum dikonfigurasi; belum bisa diklaim lulus.' };
  }
  if (usable.length < NICHE_VALIDATION_MIN_SAMPLE || medianApvPct === null || medianRetentionEarlyPct === null) {
    const scopeNote =
      excludedOutOfScope > 0
        ? ` ${excludedOutOfScope} catatan tersaring keluar (niche/platform lain atau belum berlabel niche).`
        : '';
    const impressionsNote =
      excludedInsufficientImpressions > 0
        ? ` ${excludedInsufficientImpressions} catatan belum cukup data (impresi di bawah ${NICHE_VALIDATION_MIN_IMPRESSIONS.toLocaleString('id-ID')} atau tidak tercatat).`
        : '';
    return {
      ...base,
      competitionScore: null,
      competitionDetail: `Skor kompetisi belum terhitung: baru ${usable.length} dari minimal ${NICHE_VALIDATION_MIN_SAMPLE} video layak di niche/platform ini (proxy dari data sendiri, bukan data kompetitor pasar).`,
      status: 'pending',
      detail: `Belum cukup data validasi niche: baru ${usable.length} dari minimal ${NICHE_VALIDATION_MIN_SAMPLE} video layak (impresi >= ${NICHE_VALIDATION_MIN_IMPRESSIONS.toLocaleString('id-ID')}, retensi 3-5 detik tercatat) untuk niche/platform ini; validasi niche belum bisa diklaim lulus maupun gagal.${scopeNote}${impressionsNote}`,
    };
  }
  const apvOk = medianApvPct >= (thresholds.minApvPct as number);
  const retentionOk = medianRetentionEarlyPct >= (thresholds.minRetentionEarlyPct as number);
  if (!apvOk || !retentionOk) {
    return {
      ...base,
      status: 'fail',
      detail: `Data nyata ${usable.length} video: median APV ${medianApvPct}% (ambang >= ${thresholds.minApvPct}%), median retensi 3-5s ${medianRetentionEarlyPct}% (ambang >= ${thresholds.minRetentionEarlyPct}%) — belum lulus ambang niche. ${competitionDetail}`,
    };
  }
  if ((competition.score as number) > (thresholds.maxCompetitionScore as number)) {
    return {
      ...base,
      status: 'fail',
      detail: `Data nyata ${usable.length} video memenuhi APV (median ${medianApvPct}% >= ${thresholds.minApvPct}%) dan retensi 3-5s (median ${medianRetentionEarlyPct}% >= ${thresholds.minRetentionEarlyPct}%), tetapi skor kompetisi ${competition.score} melebihi ambang <= ${thresholds.maxCompetitionScore} — validasi niche belum lulus. ${competitionDetail}`,
    };
  }
  return {
    ...base,
    status: 'pass',
    detail: `Data nyata ${usable.length} video lulus: median APV ${medianApvPct}% (>= ${thresholds.minApvPct}%), median retensi 3-5s ${medianRetentionEarlyPct}% (>= ${thresholds.minRetentionEarlyPct}%), skor kompetisi ${competition.score} (<= ${thresholds.maxCompetitionScore}). ${competitionDetail}`,
  };
}
