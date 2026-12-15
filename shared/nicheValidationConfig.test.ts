import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  NicheValidationThresholdsSchema,
  buildHouseThresholdsBrief,
  computeCompetitionScore,
  evaluateNicheValidation,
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

test('computeCompetitionScore adalah proxy data sendiri: % video layak di bawah ambang APV', () => {
  const entries = [
    { avgViewPercent: 10, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 20, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 50, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 80, retentionEarlyPercent: 70, impressions: 5000 },
  ];
  const result = computeCompetitionScore(entries);
  assert.equal(result.total, 4);
  assert.equal(result.belowThreshold, 2);
  assert.equal(result.score, 50);

  assert.equal(computeCompetitionScore([]).score, null);
  assert.equal(
    computeCompetitionScore(entries, { minApvPct: null, minRetentionEarlyPct: 60, maxCompetitionScore: 90 }).score,
    null
  );
});

test('evaluateNicheValidation bisa pass bila ketiga ambang lulus (APV, retensi, kompetisi)', () => {
  const good = { avgViewPercent: 55, retentionEarlyPercent: 70, impressions: 5000 };
  const result = evaluateNicheValidation([good, good, good]);
  assert.equal(result.status, 'pass');
  assert.equal(result.competitionScore, 0);
  assert.match(result.detail, /skor kompetisi 0/);
  assert.match(result.competitionDetail, /proxy dari data sendiri/);
  assert.match(result.competitionDetail, /bukan skor kompetitor pasar/);
});

test('evaluateNicheValidation gagal bila skor kompetisi proxy di atas ambang', () => {
  const entries = [
    { avgViewPercent: 10, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 20, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 35, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 80, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 90, retentionEarlyPercent: 70, impressions: 5000 },
  ];
  // Median APV 35 dan retensi lulus, tapi skor kompetisi 40 > ambang 20.
  const result = evaluateNicheValidation(entries, {
    minApvPct: 30,
    minRetentionEarlyPct: 60,
    maxCompetitionScore: 20,
  });
  assert.equal(result.status, 'fail');
  assert.equal(result.competitionScore, 40);
});

test('evaluateNicheValidation tetap pending bila sampel belum cukup — skor kompetisi null', () => {
  const good = { avgViewPercent: 55, retentionEarlyPercent: 70, impressions: 5000 };
  const result = evaluateNicheValidation([good, good]);
  assert.equal(result.status, 'pending');
  assert.equal(result.competitionScore, null);
  assert.match(result.competitionDetail, /belum terhitung/);
});

test('buildHouseThresholdsBrief menjelaskan skor kompetisi sebagai proxy data sendiri', () => {
  const brief = buildHouseThresholdsBrief();
  assert.match(brief.competitionNote, /proxy dari data sendiri/);
  assert.match(brief.competitionNote, /jangan mengarang skor kompetisi/);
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
