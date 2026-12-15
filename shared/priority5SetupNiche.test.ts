import test from 'node:test';
import assert from 'node:assert/strict';
import { mapPipelineToWorkflowV2, isWorkflowBlocked } from './workflowV2';
import {
  evaluateNicheValidation,
  resolveNicheLabel,
  type NicheValidationDataPoint,
} from './nicheValidationConfig';
import { complianceOut, orchestratorOut, packagingOut } from './agentSchemas';
import { ChannelProfileSchema, type ChannelProfile } from './schemas';
import { VideoAnalyticsEntrySchema } from './analyticsLoop';
import { PROFILE_OPTIONS, PROFILE_PRESETS } from '../src/config/presets';

const filledProfile: ChannelProfile = {
  contentMode: 'drama_percintaan',
  niche: 'Drama percintaan',
  sensitiveNiche: false,
  audience: { ageRange: '18-24', interests: ['Hiburan'], level: 'Pemula' },
  language: 'Indonesia',
  tone: 'Storytelling dramatis',
  platform: 'youtube_shorts',
  postingFrequency: 'Harian',
  targetDuration: '30-60 detik',
  voiceType: 'Narasi AI (TTS)',
  visualStyle: { mode: 'template', template: 'Ilustrasi' },
};

function setupStep(options?: Parameters<typeof mapPipelineToWorkflowV2>[5]) {
  const steps = mapPipelineToWorkflowV2(null, filledProfile, false, false, null, options);
  return steps.find((s) => s.id === 'setup_channel');
}

test('Prioritas 5 setup: profil terisi tapi belum disimpan tidak pernah pass', () => {
  // Profil bawaan/preset memang sudah terisi niche; tanpa bukti tersimpan
  // (profileConfigured) workflow tidak boleh bilang pass.
  assert.equal(setupStep()?.status, 'not-configured');
  assert.equal(setupStep({ profileConfigured: false })?.status, 'not-configured');
  assert.ok(setupStep({ profileConfigured: false })?.detail?.includes('belum disimpan'));

  assert.equal(setupStep({ profileConfigured: true })?.status, 'pass');

  // Tersimpan tapi tidak lengkap/valid tetap bukan pass.
  const lainyaTanpaCustom = mapPipelineToWorkflowV2(
    null,
    { ...filledProfile, niche: 'Lainnya', customNiche: '  ' },
    false,
    false,
    null,
    { profileConfigured: true }
  ).find((s) => s.id === 'setup_channel');
  assert.equal(lainyaTanpaCustom?.status, 'not-configured');

  const tanpaMinat = mapPipelineToWorkflowV2(
    null,
    { ...filledProfile, audience: { ...filledProfile.audience, interests: [] } },
    false,
    false,
    null,
    { profileConfigured: true }
  ).find((s) => s.id === 'setup_channel');
  assert.equal(tanpaMinat?.status, 'not-configured');

  const tanpaProfil = mapPipelineToWorkflowV2(null, null, false, false, null, {
    profileConfigured: true,
  }).find((s) => s.id === 'setup_channel');
  assert.equal(tanpaProfil?.status, 'not-configured');
});

test('Prioritas 5 preset drama percintaan Shorts konsisten dengan UI Setup Channel', () => {
  const preset = PROFILE_PRESETS.find((p) => p.id === 'drama_percintaan_shorts');
  assert.ok(preset, 'preset drama_percintaan_shorts harus ada');
  assert.equal(ChannelProfileSchema.safeParse(preset.profile).success, true);
  assert.equal(preset.profile.platform, 'youtube_shorts');
  assert.ok(preset.profile.niche.toLowerCase().includes('percintaan'));
  assert.equal(preset.profile.targetDuration, '30-60 detik');
  const note = preset.profile.customPlatformNote ?? '';
  assert.ok(note.includes('9:16'));
  assert.ok(note.includes('3-5 detik'));
  assert.ok(note.includes('yusiyonk'));

  // Semua nilai preset harus ada di opsi UI agar select tidak tampil kosong.
  assert.ok((PROFILE_OPTIONS.niches as readonly string[]).includes(preset.profile.niche));
  assert.ok((PROFILE_OPTIONS.tones as readonly string[]).includes(preset.profile.tone));
  assert.ok(
    (PROFILE_OPTIONS.targetDurations as readonly string[]).includes(
      preset.profile.targetDuration
    )
  );
  assert.ok(
    (PROFILE_OPTIONS.voiceTypes as readonly string[]).includes(preset.profile.voiceType)
  );
  for (const interest of preset.profile.audience.interests) {
    assert.ok((PROFILE_OPTIONS.interests as readonly string[]).includes(interest));
  }
});

const good = (patch: Partial<NicheValidationDataPoint> = {}): NicheValidationDataPoint => ({
  avgViewPercent: 45,
  retentionEarlyPercent: 70,
  impressions: 5000,
  platform: 'youtube_shorts',
  niche: 'Drama percintaan',
  ...patch,
});
const bad = (patch: Partial<NicheValidationDataPoint> = {}): NicheValidationDataPoint =>
  good({ avgViewPercent: 10, retentionEarlyPercent: 30, ...patch });
const scope = { niche: 'Drama percintaan', platform: 'youtube_shorts' };

test('Prioritas 5 niche: 1-2 video buruk tidak memvonis fail (sampel minimum + median)', () => {
  assert.equal(evaluateNicheValidation([bad()], undefined, scope).status, 'pending');
  assert.equal(evaluateNicheValidation([bad(), bad()], undefined, scope).status, 'pending');

  const threeBad = evaluateNicheValidation([bad(), bad(), bad()], undefined, scope);
  assert.equal(threeBad.status, 'fail');
  assert.equal(threeBad.sampleSize, 3);

  // Satu video buruk di antara yang bagus: median tetap lulus ambang terukur.
  const mixed = evaluateNicheValidation([bad(), good(), good(), good()], undefined, scope);
  assert.notEqual(mixed.status, 'fail');
});

test('Prioritas 5 niche: impresi di bawah ~1.000 = belum cukup data, bukan fail', () => {
  const lowImpressions = evaluateNicheValidation(
    [bad({ impressions: 999 }), bad({ impressions: 100 }), bad({ impressions: 0 })],
    undefined,
    scope
  );
  assert.equal(lowImpressions.status, 'pending');
  assert.equal(lowImpressions.sampleSize, 0);
  assert.ok(lowImpressions.detail.includes('belum cukup data'));

  // Impresi tidak tercatat juga tidak bisa diverifikasi minimumnya.
  const unknownImpressions = evaluateNicheValidation(
    [bad({ impressions: undefined }), bad({ impressions: undefined }), bad({ impressions: undefined })],
    undefined,
    scope
  );
  assert.equal(unknownImpressions.status, 'pending');
  assert.equal(unknownImpressions.sampleSize, 0);
});

test('Prioritas 5 niche: data disaring per niche dan platform', () => {
  // Data bagus dari niche/platform lain tidak boleh menyelamatkan niche ini,
  // dan data buruk niche lain tidak boleh memvonis niche ini.
  const otherNicheBad = evaluateNicheValidation(
    [bad({ niche: 'Sains dan fakta unik' }), bad({ niche: 'Sains dan fakta unik' }), bad({ niche: 'Sains dan fakta unik' })],
    undefined,
    scope
  );
  assert.equal(otherNicheBad.status, 'pending');
  assert.equal(otherNicheBad.sampleSize, 0);

  const otherPlatformBad = evaluateNicheValidation(
    [bad({ platform: 'tiktok' }), bad({ platform: 'tiktok' }), bad({ platform: 'youtube_long' })],
    undefined,
    scope
  );
  assert.equal(otherPlatformBad.status, 'pending');
  assert.equal(otherPlatformBad.sampleSize, 0);

  // Entri lama tanpa label niche tidak diatribusikan diam-diam ke niche ini.
  const unlabelled = evaluateNicheValidation(
    [bad({ niche: undefined }), bad({ niche: undefined }), bad({ niche: undefined })],
    undefined,
    scope
  );
  assert.equal(unlabelled.status, 'pending');
  assert.equal(unlabelled.sampleSize, 0);

  // Label niche cocok walau beda kapital/spasi.
  const matching = evaluateNicheValidation(
    [bad({ niche: ' drama percintaan ' }), bad({ niche: 'Drama Percintaan' }), bad()],
    undefined,
    scope
  );
  assert.equal(matching.status, 'fail');
  assert.equal(matching.sampleSize, 3);
});

test('Prioritas 5 niche: ambang terukur lulus + skor kompetisi proxy lulus = pass', () => {
  const result = evaluateNicheValidation([good(), good(), good()], undefined, scope);
  assert.equal(result.status, 'pass');
  assert.equal(result.competitionScore, 0);
  assert.ok(result.detail.includes('kompetisi'));
  assert.ok(result.competitionDetail.includes('proxy dari data sendiri'));

  // Workflow kini mempercayai pass dari evaluateNicheValidation karena
  // skor kompetisi sudah dihitung aplikasi (proxy data tercatat).
  const steps = mapPipelineToWorkflowV2(null, filledProfile, false, false, null, {
    profileConfigured: true,
    nicheValidationStatus: 'pass',
    nicheValidationDetail: result.detail,
  });
  const nicheStep = steps.find((s) => s.id === 'niche_validation');
  assert.equal(nicheStep?.status, 'pass');
  assert.ok(nicheStep?.detail?.includes('kompetisi'));
  assert.equal(isWorkflowBlocked(steps), false);
});

test('Prioritas 5 niche: skor kompetisi proxy di atas ambang = fail, bukan pending', () => {
  // Median APV + retensi lulus, tapi 2 dari 5 video di bawah ambang APV
  // (skor kompetisi 40) dan ambang kompetisi user diketatkan ke 20.
  const entries = [
    good({ avgViewPercent: 10 }),
    good({ avgViewPercent: 20 }),
    good({ avgViewPercent: 35 }),
    good({ avgViewPercent: 80 }),
    good({ avgViewPercent: 90 }),
  ];
  const result = evaluateNicheValidation(
    entries,
    { minApvPct: 30, minRetentionEarlyPct: 60, maxCompetitionScore: 20 },
    scope
  );
  assert.equal(result.status, 'fail');
  assert.equal(result.competitionScore, 40);
  assert.ok(result.detail.includes('skor kompetisi 40'));
  assert.ok(result.competitionDetail.includes('proxy dari data sendiri'));
});

test('Prioritas 5 niche: label niche efektif dan skema entri analitik berlabel niche', () => {
  assert.equal(resolveNicheLabel(filledProfile), 'Drama percintaan');
  assert.equal(
    resolveNicheLabel({ niche: 'Lainnya', customNiche: 'Drama percintaan relate' }),
    'Drama percintaan relate'
  );
  assert.equal(resolveNicheLabel(null), undefined);

  const entry = {
    id: 'entry_1',
    recordedAt: '2026-12-09T00:00:00.000Z',
    title: 'Dia Bilang Cuma Teman',
    platform: 'youtube_shorts' as const,
    niche: 'Drama percintaan',
    views: 1200,
    impressions: 5000,
    ctrPercent: 5.5,
    avgViewPercent: 45,
    retentionEarlyPercent: 70,
    durationSec: 45,
  };
  assert.equal(VideoAnalyticsEntrySchema.safeParse(entry).success, true);
  // Entri lama tanpa niche tetap valid (tidak merusak data tersimpan).
  const { niche: _niche, ...legacy } = entry;
  assert.equal(VideoAnalyticsEntrySchema.safeParse(legacy).success, true);
});

test('Temuan ringan: Orkestrator ready+blockers dan blocked tanpa blockers ditolak', () => {
  const base = { finalSummary: 'Ringkasan.', consistencyNotes: [] };
  assert.equal(
    orchestratorOut.safeParse({ ...base, decision: 'ready', blockers: ['Masih ada penghambat'] })
      .success,
    false
  );
  assert.equal(orchestratorOut.safeParse({ ...base, decision: 'blocked' }).success, false);
  assert.equal(
    orchestratorOut.safeParse({ ...base, decision: 'blocked', blockers: [] }).success,
    false
  );
  assert.equal(
    orchestratorOut.safeParse({ ...base, decision: 'blocked', blockers: ['   '] }).success,
    false
  );
  assert.equal(
    orchestratorOut.safeParse({ ...base, decision: 'ready', blockers: [] }).success,
    true
  );
  assert.equal(
    orchestratorOut.safeParse({ ...base, decision: 'blocked', blockers: ['Kepatuhan belum pass'] })
      .success,
    true
  );
});

test('Temuan ringan: Packaging judul kosong/duplikat ditolak', () => {
  const base = {
    titles: ['Satu', 'Dua', 'Tiga', 'Empat', 'Lima'],
    thumbnailConcepts: [
      { mainText: 'CARA ASLI', visualElements: 'Diagram', colors: 'Hitam kuning' },
      { mainText: 'BUKAN MITOS', visualElements: 'Perbandingan', colors: 'Putih biru' },
    ],
    captions: ['Caption satu', 'Caption dua'],
    keywords: ['a', 'b', 'c', 'd', 'e'],
    hashtags: ['#Satu', '#Dua', '#Tiga'],
    playlistSuggestion: 'Seri Fakta',
  };
  assert.equal(packagingOut.safeParse(base).success, true);
  assert.equal(
    packagingOut.safeParse({ ...base, titles: ['', ...base.titles.slice(1)] }).success,
    false
  );
  assert.equal(
    packagingOut.safeParse({ ...base, titles: ['   ', ...base.titles.slice(1)] }).success,
    false
  );
  assert.equal(
    packagingOut.safeParse({ ...base, titles: ['Satu', ' satu ', 'Tiga', 'Empat', 'Lima'] })
      .success,
    false
  );
});

test('Temuan ringan: Kepatuhan pass kosong tanpa bukti/notes bermakna ditolak', () => {
  assert.equal(
    complianceOut.safeParse({ verdict: 'pass', issues: [], notes: '' }).success,
    false
  );
  assert.equal(
    complianceOut.safeParse({ verdict: 'pass', issues: [], notes: 'Ok' }).success,
    false
  );
  assert.equal(
    complianceOut.safeParse({
      verdict: 'pass',
      issues: [],
      notes: 'Naskah, visual, dan packaging diperiksa; tidak ada klaim tanpa dasar atau pelanggaran label AI.',
    }).success,
    true
  );
  // Gerbang notes bermakna hanya untuk pass; revise tetap dinilai dari issue-nya.
  assert.equal(
    complianceOut.safeParse({
      verdict: 'revise',
      issues: [
        {
          severity: 'medium',
          relatedAgent: 'scriptwriter',
          problem: 'Klaim lemah tanpa dasar',
          evidence: 'Section naskah: kutipan klaim lemah tanpa dasar.',
          fix: 'Perbaiki klaim naskah itu',
        },
      ],
      notes: 'Revisi.',
    }).success,
    true
  );
});
