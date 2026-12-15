import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_V2_STEPS_DEFINITION,
  mapPipelineToWorkflowV2,
  deriveWorkflowAssetPresence,
  isWorkflowBlocked,
} from './workflowV2';
import type { ChannelProfile, PipelineRun } from './schemas';

const baseProfile: ChannelProfile = {
  contentMode: 'faceless',
  niche: 'Technology',
  sensitiveNiche: false,
  audience: { ageRange: '18-35', interests: ['tech'], level: 'general' },
  language: 'id',
  tone: 'energetic',
  platform: 'youtube_shorts',
  postingFrequency: 'daily',
  targetDuration: '60s',
  voiceType: 'alloy',
  visualStyle: { mode: 'template', template: 'cinematic' },
};

function makeDoneRun(status: PipelineRun['status'] = 'completed'): PipelineRun {
  return {
    id: 'run_wf_1',
    input: {
      topic: 'Jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
      draftTitleThumbnail: {
        selectedTitle: 'Kenapa Jam Atom Super Akurat?',
        thumbnailConcept: {
          mainText: 'JAM ATOM',
          visualElements: 'Close-up atom & jam',
          colors: 'Biru gelap & putih',
        },
        optionCount: 4,
        selectedIndex: 0,
      },
    },
    steps: {
      researcher: { status: 'done' },
      scriptwriter: { status: 'done' },
      visual: { status: 'done' },
      packaging: { status: 'done' },
      compliance: { status: 'done' },
      orchestrator: { status: 'done' },
    },
    round: 0,
    complianceRounds: [{ verdict: 'pass', issues: [], notes: 'Aman' }],
    status,
  };
}

test('Workflow v2 registers all steps including Stage 3 (draft/final title, metadata, shorts QA, analytics loop)', () => {
  const ids = WORKFLOW_V2_STEPS_DEFINITION.map((s) => s.id);
  assert.ok(ids.includes('title_thumbnail_draft'));
  assert.ok(ids.includes('title_thumbnail_final'));
  assert.ok(ids.includes('upload_metadata'));
  assert.ok(ids.includes('shorts_qa'));
  assert.ok(ids.includes('analytics_loop'));

  const steps = mapPipelineToWorkflowV2(null, baseProfile, false, false, null, {
    profileConfigured: true,
  });
  assert.equal(steps.length, WORKFLOW_V2_STEPS_DEFINITION.length);
  assert.equal(steps[0].status, 'pass'); // setup_channel (profil tersimpan)
  assert.equal(steps[1].status, 'pending'); // ambang terisi bukan bukti validasi lulus
  assert.ok(steps[1].detail?.includes('Shorts'));
  assert.ok(steps[1].detail?.includes('30'));
  assert.ok(steps[1].detail?.includes('60'));
  assert.ok(steps[1].detail?.includes('90'));
  assert.equal(isWorkflowBlocked(steps), true); // niche pending memblokir klaim lulus

  const unconfiguredSteps = mapPipelineToWorkflowV2(null, baseProfile, false, false, null, {
    nicheThresholds: {
      minApvPct: 30,
      minRetentionEarlyPct: null,
      maxCompetitionScore: 90,
    },
  });
  assert.equal(unconfiguredSteps[1].status, 'not-configured');
  assert.equal(unconfiguredSteps[1].detail, 'Belum dikonfigurasi (TODO)');
  assert.equal(isWorkflowBlocked(unconfiguredSteps), true);
});

test('Workflow v2 marks QC REJECT as fail and blocks upload_metadata, shorts_qa, export_center, publish_ready', () => {
  const run = makeDoneRun('completed');
  const steps = mapPipelineToWorkflowV2(run, baseProfile, true, true, 'REJECT', {
    hasFinalTitle: true,
    hasMetadata: true,
    shortsQaStatus: 'pass',
    analyticsCount: 2,
  });

  const byId = new Map(steps.map((s) => [s.id, s]));
  assert.equal(byId.get('title_thumbnail_draft')?.status, 'pass');
  assert.equal(byId.get('title_thumbnail_final')?.status, 'pass');
  assert.equal(byId.get('analytics_loop')?.status, 'pass');
  assert.equal(byId.get('render_qc')?.status, 'fail');
  assert.equal(byId.get('upload_metadata')?.status, 'blocked');
  assert.equal(byId.get('shorts_qa')?.status, 'blocked');
  assert.equal(byId.get('export_center')?.status, 'blocked');
  assert.equal(byId.get('publish_ready')?.status, 'blocked');
  assert.equal(isWorkflowBlocked(steps), true);
});

test('Rakit Video (#12) tidak pernah Pass dari EDL saja: butuh aset media nyata', () => {
  const run = makeDoneRun('completed');

  // EDL ada, kehadiran aset belum diperiksa -> Pending jujur, bukan Pass.
  const unknown = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {});
  const unknownById = new Map(unknown.map((s) => [s.id, s]));
  assert.equal(unknownById.get('rakit_video')?.status, 'pending');
  assert.ok(unknownById.get('rakit_video')?.detail?.includes('belum terverifikasi'));

  // EDL ada, 0 aset tersimpan -> Pending jujur.
  const empty = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {
    hasMediaAssets: false,
    hasTtsAssets: false,
  });
  const emptyById = new Map(empty.map((s) => [s.id, s]));
  assert.equal(emptyById.get('rakit_video')?.status, 'pending');
  assert.ok(emptyById.get('rakit_video')?.detail?.includes('0 aset'));

  // EDL ada + aset media nyata -> Pass.
  const withAssets = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {
    hasMediaAssets: true,
    hasTtsAssets: false,
  });
  const withAssetsById = new Map(withAssets.map((s) => [s.id, s]));
  assert.equal(withAssetsById.get('rakit_video')?.status, 'pass');

  // Tanpa EDL -> Pending meskipun aset ada.
  const noEdl = mapPipelineToWorkflowV2(run, baseProfile, false, false, null, {
    hasMediaAssets: true,
  });
  const noEdlById = new Map(noEdl.map((s) => [s.id, s]));
  assert.equal(noEdlById.get('rakit_video')?.status, 'pending');
});

test('TTS (#13) hanya Pass bila aset audio TTS benar-benar tersimpan', () => {
  const run = makeDoneRun('completed');

  const pending = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {
    hasMediaAssets: false,
  });
  const pendingById = new Map(pending.map((s) => [s.id, s]));
  assert.equal(pendingById.get('tts_generation')?.status, 'pending');
  assert.ok(pendingById.get('tts_generation')?.detail?.includes('belum dibuat'));

  const passed = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {
    hasMediaAssets: true,
    hasTtsAssets: true,
  });
  const passedById = new Map(passed.map((s) => [s.id, s]));
  assert.equal(passedById.get('tts_generation')?.status, 'pass');

  const failed = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {
    hasMediaAssets: true,
    hasTtsAssets: false,
    ttsFailed: true,
  });
  const failedById = new Map(failed.map((s) => [s.id, s]));
  assert.equal(failedById.get('tts_generation')?.status, 'fail');
});

test('deriveWorkflowAssetPresence membaca kehadiran aset dari EDL + IndexedDB', () => {
  const edl = {
    clips: [
      { track: 'voice', assetId: 'asset_tts_1' },
      { track: 'voice', assetId: null },
      { track: 'video', assetId: 'asset_vid_1' },
    ],
  };
  const assets = [
    { id: 'asset_tts_1', kind: 'audio' },
    { id: 'asset_vid_1', kind: 'video' },
  ];
  assert.deepEqual(deriveWorkflowAssetPresence(edl, assets), {
    hasTtsAssets: true,
    hasMediaAssets: true,
  });

  // 0 aset -> keduanya false.
  assert.deepEqual(deriveWorkflowAssetPresence(edl, []), {
    hasTtsAssets: false,
    hasMediaAssets: false,
  });

  // Aset audio ada tapi tidak tertaut ke klip voice -> TTS tetap false.
  assert.deepEqual(
    deriveWorkflowAssetPresence(edl, [{ id: 'asset_music_1', kind: 'audio' }]),
    { hasTtsAssets: false, hasMediaAssets: false }
  );

  // Tanpa EDL -> TTS false, aset tetap terhitung.
  assert.deepEqual(deriveWorkflowAssetPresence(null, assets), {
    hasTtsAssets: false,
    hasMediaAssets: true,
  });
});

test('Dua halaman dengan state identik menghasilkan status langkah yang identik', () => {
  const run = makeDoneRun('completed');
  const stage3 = {
    hasFinalTitle: true,
    hasMetadata: true,
    shortsQaStatus: 'fail' as const,
    analyticsCount: 0,
    hasTtsAssets: false,
    hasMediaAssets: false,
  };
  // Simulasi input yang sama dari Studio Video dan Rakit Video.
  const fromStudioVideo = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, stage3);
  const fromRakitVideo = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, stage3);
  const simplify = (steps: ReturnType<typeof mapPipelineToWorkflowV2>) =>
    steps.map((s) => [s.id, s.status, s.detail ?? '']);
  assert.deepEqual(simplify(fromStudioVideo), simplify(fromRakitVideo));

  // Kasus live saat ini: EDL ada, 0 aset, metadata ada, Shorts QA gagal.
  const liveById = new Map(fromStudioVideo.map((s) => [s.id, s]));
  assert.equal(liveById.get('rakit_video')?.status, 'pending');
  assert.equal(liveById.get('tts_generation')?.status, 'pending');
  assert.equal(liveById.get('upload_metadata')?.status, 'pending');
  assert.equal(liveById.get('shorts_qa')?.status, 'fail');
});

test('Render yang belum bisa dicek di halaman ini Pending dengan detail jujur', () => {
  const run = makeDoneRun('completed');
  const steps = mapPipelineToWorkflowV2(run, baseProfile, true, undefined, null, {
    hasFinalTitle: true,
    hasMetadata: true,
    shortsQaStatus: 'pass',
  });
  const byId = new Map(steps.map((s) => [s.id, s]));
  assert.equal(byId.get('render_qc')?.status, 'pending');
  assert.ok(byId.get('render_qc')?.detail?.includes('belum dicek di halaman ini'));
  assert.equal(byId.get('export_center')?.status, 'pending');
  assert.ok(byId.get('export_center')?.detail?.includes('belum dicek di halaman ini'));
  assert.equal(byId.get('publish_ready')?.status, 'pending');
  assert.ok(byId.get('publish_ready')?.detail?.includes('belum dicek di halaman ini'));

  // Diketahui belum dirender (false) -> Pending tanpa klaim "belum dicek".
  const known = mapPipelineToWorkflowV2(run, baseProfile, true, false, null, {});
  const knownById = new Map(known.map((s) => [s.id, s]));
  assert.equal(knownById.get('render_qc')?.status, 'pending');
  assert.ok(!knownById.get('render_qc')?.detail?.includes('belum dicek di halaman ini'));
});


test('Audit High/Medium: script QA ketat, niche butuh data, Shorts gagal memblokir export', () => {
  const run = makeDoneRun('completed');
  run.steps.scriptwriter.result = {
    output: {
      script: [{ section: 'Hook', narration: 'Halo', onScreenText: '', durationSec: 9 }],
    },
  } as never;
  const steps = mapPipelineToWorkflowV2(run, baseProfile, true, true, 'PASS', {
    hasMetadata: true,
    shortsQaStatus: 'fail',
    isShortsTarget: true,
  });
  const byId = new Map(steps.map((s) => [s.id, s]));
  assert.equal(byId.get('script_qa')?.status, 'fail');
  assert.equal(byId.get('niche_validation')?.status, 'pending');
  assert.equal(byId.get('export_center')?.status, 'blocked');
  assert.equal(byId.get('publish_ready')?.status, 'blocked');

  const longForm = mapPipelineToWorkflowV2(run, baseProfile, true, true, 'PASS', {
    shortsQaStatus: 'fail',
    isShortsTarget: false,
  });
  assert.equal(new Map(longForm.map((s) => [s.id, s])).get('shorts_qa')?.status, 'skipped');
});
