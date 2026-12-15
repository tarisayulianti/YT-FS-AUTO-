import { z } from 'zod';
import { ResearchResultSchema, type ResearchResult } from './researchContext';
import type { ChannelProfile, Platform } from './schemas';
import {
  matchesActiveProfile,
  ProfileLabelSchema,
  type ProfileLabel,
} from './profileLabel';

/**
 * Cache riset per seri: hasil Periset disimpan dan dipakai ulang episode
 * berikutnya dalam seri yang sama, hemat 2 panggilan search per episode.
 * Kunci seri = profil channel pemilik + niche + isi profil + platform
 * target. Ganti profil/niche/platform = cache basi dan TIDAK dipakai
 * diam-diam. Cache lama tanpa label hanya berlaku untuk profil pertama.
 */

export const ResearchCacheEntrySchema = z.object({
  seriesKey: z.string().min(1).max(4000),
  result: ResearchResultSchema,
  sourceTopic: z.string().min(1).max(500),
  savedAt: z.string().min(1).max(64),
  /** Profil pemilik cache; cache lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
});
export type ResearchCacheEntry = z.infer<typeof ResearchCacheEntrySchema>;

function norm(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function buildResearchSeriesKey(
  profile: ChannelProfile,
  targetPlatform: Platform,
  profileLabel?: ProfileLabel
): string {
  return JSON.stringify({
    ...(profileLabel ? { profileId: profileLabel.profileId } : {}),
    contentMode: profile.contentMode,
    niche: norm(profile.niche),
    customNiche: norm(profile.customNiche),
    platform: targetPlatform,
    ageRange: norm(profile.audience.ageRange),
    customAgeRange: norm(profile.audience.customAgeRange),
    interests: profile.audience.interests.map(norm).sort(),
    customInterests: norm(profile.audience.customInterests),
    level: norm(profile.audience.level),
    customLevel: norm(profile.audience.customLevel),
    language: norm(profile.language),
    customLanguage: norm(profile.customLanguage),
    tone: norm(profile.tone),
    customTone: norm(profile.customTone),
  });
}

export function buildResearchCacheEntry(params: {
  profile: ChannelProfile;
  targetPlatform: Platform;
  result: ResearchResult;
  sourceTopic: string;
  savedAt?: string;
  profileLabel?: ProfileLabel;
}): ResearchCacheEntry {
  return ResearchCacheEntrySchema.parse({
    seriesKey: buildResearchSeriesKey(
      params.profile,
      params.targetPlatform,
      params.profileLabel
    ),
    result: params.result,
    sourceTopic: params.sourceTopic.trim() || 'tanpa topik',
    savedAt: params.savedAt ?? new Date().toISOString(),
    ...(params.profileLabel ? { profileLabel: params.profileLabel } : {}),
  });
}

export type ResearchCacheValidity =
  | { valid: true }
  | { valid: false; reason: string };

export function validateResearchCache(
  entry: ResearchCacheEntry | null | undefined,
  profile: ChannelProfile,
  targetPlatform: Platform,
  profileLabel?: ProfileLabel,
  firstProfileId?: string
): ResearchCacheValidity {
  if (!entry) return { valid: false, reason: 'Belum ada cache riset tersimpan.' };
  const parsed = ResearchCacheEntrySchema.safeParse(entry);
  if (!parsed.success) {
    return { valid: false, reason: 'Cache riset tersimpan tidak valid dan tidak dipakai.' };
  }
  if (
    profileLabel &&
    !matchesActiveProfile(parsed.data.profileLabel, profileLabel.profileId, firstProfileId)
  ) {
    return {
      valid: false,
      reason:
        'Cache riset ini milik profil channel lain (atau data lama tanpa label), jadi tidak dipakai untuk profil aktif. Jalankan Periset lagi untuk profil ini.',
    };
  }
  const expectedKey = buildResearchSeriesKey(profile, targetPlatform, profileLabel);
  // Cache lama tanpa label milik profil pertama memakai kunci lama.
  const legacyKey =
    !parsed.data.profileLabel && profileLabel
      ? buildResearchSeriesKey(profile, targetPlatform)
      : null;
  if (parsed.data.seriesKey !== expectedKey && parsed.data.seriesKey !== legacyKey) {
    return {
      valid: false,
      reason:
        'Niche/profil channel/platform berubah sejak riset disimpan, jadi cache riset basi dan tidak dipakai. Jalankan Periset lagi untuk seri ini.',
    };
  }
  return { valid: true };
}
