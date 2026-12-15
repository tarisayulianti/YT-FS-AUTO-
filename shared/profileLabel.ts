import { z } from 'zod';

/**
 * Label pemilik data (Prioritas 2: multi-profil/workspace per niche).
 * Data baru dicatat milik profil channel aktif saat dibuat. Data lama
 * tanpa label TIDAK dikarang pemiliknya: ditampilkan jujur sebagai
 * tanpa label / profil pertama hasil migrasi.
 * Modul daun agar production/analytics/schemas memakai definisi sama.
 */
export const ProfileLabelSchema = z.object({
  profileId: z.string().trim().min(1).max(100),
  profileName: z.string().trim().min(1).max(200),
  niche: z.string().trim().min(1).max(500),
});
export type ProfileLabel = z.infer<typeof ProfileLabelSchema>;

/** Label niche efektif profil: customNiche bila niche = 'Lainnya'. */
export function nicheLabelOfProfile(profile: {
  niche?: string | null;
  customNiche?: string | null;
}): string {
  const label =
    profile.niche === 'Lainnya'
      ? profile.customNiche?.trim()
      : profile.niche?.trim();
  return label || profile.niche?.trim() || 'Tanpa niche';
}

export function makeProfileLabel(params: {
  profileId: string;
  profileName: string;
  profile: { niche?: string | null; customNiche?: string | null };
}): ProfileLabel {
  return {
    profileId: params.profileId,
    profileName: params.profileName.trim() || 'Profil channel',
    niche: nicheLabelOfProfile(params.profile),
  };
}

/** Teks label untuk UI; data lama tanpa label dinyatakan apa adanya. */
export function formatProfileLabel(label?: ProfileLabel | null): string {
  if (!label) return 'Tanpa label profil (data lama/profil pertama)';
  return `${label.profileName} · ${label.niche}`;
}

/**
 * Apakah data berlabel `label` termasuk profil aktif.
 * Data tanpa label hanya ikut profil pertama (hasil migrasi data lama),
 * tidak ikut profil lain — ringkasan tidak mencampur niche.
 */
export function matchesActiveProfile(
  label: ProfileLabel | null | undefined,
  activeProfileId: string,
  firstProfileId?: string
): boolean {
  if (label) return label.profileId === activeProfileId || (label.profileId === 'belum-ada-profil' && activeProfileId === '');
  return firstProfileId !== undefined && activeProfileId === firstProfileId;
}

export function filterByActiveProfile<T>(
  items: readonly T[],
  getLabel: (item: T) => ProfileLabel | null | undefined,
  activeProfileId: string,
  firstProfileId?: string
): T[] {
  return items.filter((item) =>
    matchesActiveProfile(getLabel(item), activeProfileId, firstProfileId)
  );
}
