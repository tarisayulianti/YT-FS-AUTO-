import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  NicheValidationThresholdsSchema,
  isNicheValidationConfigured,
} from './nicheValidationConfig';
import { VideoAnalyticsEntrySchema } from './analyticsLoop';

test('NICHE_VALIDATION_THRESHOLDS_CONFIG memakai ambang Shorts 30 / 60 / 90', () => {
  assert.equal(NICHE_VALIDATION_THRESHOLDS_CONFIG.minApvPct, 30);
  assert.equal(NICHE_VALIDATION_THRESHOLDS_CONFIG.minRetentionEarlyPct, 60);
  assert.equal(NICHE_VALIDATION_THRESHOLDS_CONFIG.maxCompetitionScore, 90);
  assert.equal(isNicheValidationConfigured(NICHE_VALIDATION_THRESHOLDS_CONFIG), true);
});

test('isNicheValidationConfigured mengembalikan false jika salah satu ambang bernilai null', () => {
  assert.equal(
    isNicheValidationConfigured({
      minApvPct: null,
      minRetentionEarlyPct: 60,
      maxCompetitionScore: 90,
    }),
    false
  );
  assert.equal(
    isNicheValidationConfigured({
      minApvPct: 30,
      minRetentionEarlyPct: null,
      maxCompetitionScore: 90,
    }),
    false
  );
  assert.equal(
    isNicheValidationConfigured({
      minApvPct: 30,
      minRetentionEarlyPct: 60,
      maxCompetitionScore: null,
    }),
    false
  );
});

test('NicheValidationThresholdsSchema menolak angka di luar rentang 0-100', () => {
  assert.equal(
    NicheValidationThresholdsSchema.safeParse({
      minApvPct: -1,
      minRetentionEarlyPct: 60,
      maxCompetitionScore: 90,
    }).success,
    false
  );
  assert.equal(
    NicheValidationThresholdsSchema.safeParse({
      minApvPct: 30,
      minRetentionEarlyPct: 101,
      maxCompetitionScore: 90,
    }).success,
    false
  );
  assert.equal(
    NicheValidationThresholdsSchema.safeParse({
      minApvPct: 30,
      minRetentionEarlyPct: 60,
      maxCompetitionScore: 105,
    }).success,
    false
  );
  assert.equal(
    NicheValidationThresholdsSchema.safeParse({
      minApvPct: 0,
      minRetentionEarlyPct: 100,
      maxCompetitionScore: 90,
    }).success,
    true
  );
});

test('VideoAnalyticsEntrySchema menolak retentionEarlyPercent dan avgViewPercent di luar rentang 0-100', () => {
  const baseEntry = {
    id: 'entry_1',
    recordedAt: '2026-12-06T00:00:00.000Z',
    title: 'Shorts Sains Cepat',
    platform: 'youtube_shorts' as const,
    views: 1200,
    impressions: 5000,
    ctrPercent: 5.5,
    avgViewPercent: 55,
    retentionEarlyPercent: 64,
    durationSec: 45,
  };

  assert.equal(VideoAnalyticsEntrySchema.safeParse(baseEntry).success, true);

  assert.equal(
    VideoAnalyticsEntrySchema.safeParse({
      ...baseEntry,
      retentionEarlyPercent: -0.1,
    }).success,
    false
  );
  assert.equal(
    VideoAnalyticsEntrySchema.safeParse({
      ...baseEntry,
      retentionEarlyPercent: 100.1,
    }).success,
    false
  );
  assert.equal(
    VideoAnalyticsEntrySchema.safeParse({
      ...baseEntry,
      avgViewPercent: -5,
    }).success,
    false
  );
  assert.equal(
    VideoAnalyticsEntrySchema.safeParse({
      ...baseEntry,
      avgViewPercent: 120,
    }).success,
    false
  );
});
