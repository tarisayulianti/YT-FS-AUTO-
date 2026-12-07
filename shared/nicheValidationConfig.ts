/**
 * Konfigurasi Ambang Validasi Niche (Langkah 2)
 * 
 * SUMBER ANGKA:
 * Angka 42,6% = median APV (Average Percentage Viewed) dari 213 Shorts
 * (dataset asendify.co, Sep–Nov 2026).
 * Catatan penting: Data ini khusus Shorts, BUKAN benchmark APV long-form.
 * Jangan dipakai mengkalibrasi ambang long-form.
 * Batch pertama beroperasi dalam mode "catat saja" (log-only).
 */

export interface NicheValidationThresholds {
  minApvPct: number | null; // TODO: Kosong tanpa nilai default
  minRetention30sPct: number | null; // TODO: Kosong tanpa nilai default
  maxCompetitionScore: number | null; // TODO: Kosong tanpa nilai default
}

export const NICHE_VALIDATION_THRESHOLDS_CONFIG: NicheValidationThresholds = {
  minApvPct: null,
  minRetention30sPct: null,
  maxCompetitionScore: null,
};

export function isNicheValidationConfigured(
  config: NicheValidationThresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG
): boolean {
  return (
    config.minApvPct !== null &&
    config.minRetention30sPct !== null &&
    config.maxCompetitionScore !== null
  );
}
