import { z } from 'zod';

/**
 * Konfigurasi Ambang Validasi Niche (Langkah 2) — khusus Shorts (prioritas utama).
 *
 * SUMBER ANGKA & KETERBATASAN:
 * - minApvPct = 30: Di bawah median APV Shorts 42,6% (dataset 213 Shorts Sep–Nov 2026, asendify.co),
 *   sehingga berfungsi sebagai batas longgar khusus Shorts (BUKAN benchmark long-form).
 * - minRetentionEarlyPct = 60: Target retensi 3–5 detik pertama minimal 60%, khusus Shorts.
 * - maxCompetitionScore = 90: Nilai placeholder — saat ini belum ada fungsi atau modul
 *   penghitung skor kompetisi di aplikasi.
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

export function isNicheValidationConfigured(
  config: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG
): boolean {
  return (
    config.minApvPct !== null &&
    config.minRetentionEarlyPct !== null &&
    config.maxCompetitionScore !== null
  );
}
