import { z } from 'zod';

/**
 * Mode konten eksplisit pilihan user (Prioritas 1 perbaikan semua fitur).
 *
 * Mode TIDAK lagi ditebak dari keberadaan aktor atau kata kunci topik:
 * - `faceless`: narasi/visual tanpa wajah aktor sebagai formula utama.
 * - `drama_percintaan`: formula drama percintaan (konflik relate, hook,
 *   cliffhanger, label episode), dengan atau tanpa aktor.
 * - `beraktor_umum`: aktor tampil/berdialog untuk niche & format apa pun
 *   (edukasi, komedi, tutorial, long-form, dll.) TANPA formula percintaan.
 *
 * Modul daun (leaf) agar schemas/researchContext/agentInputs memakai
 * definisi yang sama tanpa impor melingkar.
 */
export const CONTENT_MODES = [
  'faceless',
  'drama_percintaan',
  'beraktor_umum',
] as const;

export const ContentModeSchema = z.enum(CONTENT_MODES);
export type ContentMode = z.infer<typeof ContentModeSchema>;

export const CONTENT_MODE_OPTIONS: ReadonlyArray<{
  value: ContentMode;
  label: string;
  description: string;
}> = [
  {
    value: 'faceless',
    label: 'Faceless',
    description:
      'Tanpa aktor sebagai formula utama: narasi, B-roll, grafik, atau ilustrasi.',
  },
  {
    value: 'drama_percintaan',
    label: 'Drama percintaan',
    description:
      'Konflik percintaan relate, hook awal, cliffhanger, dan label episode/seri. Tetap drama walau tanpa aktor terpilih.',
  },
  {
    value: 'beraktor_umum',
    label: 'Beraktor umum',
    description:
      'Aktor tampil/berdialog untuk niche dan format apa pun (termasuk long-form), tanpa dipaksa formula percintaan.',
  },
];

export function contentModeLabel(mode: ContentMode): string {
  return CONTENT_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? mode;
}

/**
 * Normalisasi nilai mode tersimpan lama: hasil riset lama memakai
 * `drama` untuk drama percintaan. Nilai tak dikenal -> undefined agar
 * pemanggil memutuskan migrasi, bukan diam-diam mengarang mode.
 */
export function normalizeContentMode(value: unknown): ContentMode | undefined {
  if (value === 'drama') return 'drama_percintaan';
  const parsed = ContentModeSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export interface ContentModeProfileFacts {
  contentMode?: unknown;
  niche?: string | null;
  customNiche?: string | null;
}

/**
 * Niche yang secara eksplisit menyatakan drama percintaan (preset/niche
 * existing). Sengaja sempit: hanya niche/customNiche yang diperiksa untuk
 * migrasi profil lama — bukan topik, tone, minat audiens, template, atau
 * keberadaan aktor, karena semua itu bukan pilihan mode user.
 */
const DRAMA_NICHE_PATTERN =
  /\b(drama\s+percintaan|percintaan|romansa|kisah\s+cinta|sinetron\s+percintaan)\b/i;

/**
 * Migrasi profil lama tanpa contentMode, secara jujur:
 * niche drama percintaan -> drama_percintaan; selain itu faceless.
 * `beraktor_umum` tidak pernah hasil tebakan migrasi — hanya bila user
 * memilihnya sendiri di UI.
 */
export function migrateContentMode(profile: ContentModeProfileFacts): ContentMode {
  const explicit = normalizeContentMode(profile.contentMode);
  if (explicit) return explicit;
  const nicheText = [profile.niche, profile.customNiche]
    .filter((text): text is string => typeof text === 'string')
    .join(' ');
  return DRAMA_NICHE_PATTERN.test(nicheText) ? 'drama_percintaan' : 'faceless';
}

/**
 * Mode efektif satu run/agent: pilihan eksplisit pada run/input menang
 * atas profil; profil (yang sudah dimigrasi) jadi cadangan. Aktor dan
 * kata kunci topik tidak ikut menentukan.
 */
export function resolveContentMode(params: {
  explicit?: unknown;
  profile?: ContentModeProfileFacts | null;
}): ContentMode {
  return (
    normalizeContentMode(params.explicit) ??
    (params.profile ? migrateContentMode(params.profile) : 'faceless')
  );
}

export function isDramaPercintaanMode(mode: ContentMode): boolean {
  return mode === 'drama_percintaan';
}
