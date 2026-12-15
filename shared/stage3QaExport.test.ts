import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockOrchestratorForInput, FIXTURES } from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import { scriptHookViolation, scriptwriterOut } from './agentSchemas';
import { evaluateNicheValidation } from './nicheValidationConfig';
import {
  evaluateExportGate,
  formatElevenLabsMusicLicenseAssetSource,
  hasValidMusicLicenseProof,
  type QcReport,
} from './renderQc';
import { generateUploadMetadata } from './uploadMetadata';
import { evaluateShortsQa } from './shortsQa';
import { isWorkflowBlocked, mapPipelineToWorkflowV2 } from './workflowV2';
import type { EdlProject } from './edl';
import type { AgentResult, PipelineRun } from './schemas';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';

function makeCtx(overrides: Partial<Record<string, unknown>> = {}): PipelineContext {
  return {
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfiles: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    onRunUpdate: () => {},
    onHistorySave: () => {},
    runAgentFn: async (req) => {
      const base =
        req.agentId === 'style_analyst' ? FIXTURES.styleAnalyst : FIXTURES[req.agentId];
      const visualBase = structuredClone(base) as {
        shotList?: Array<Record<string, unknown>>;
      };
      if (req.agentId === 'visual' && visualBase.shotList) {
        const sections = (
          req.input as { script?: { script?: Array<{ durationSec: number }> } }
        ).script?.script;
        if (sections) {
          visualBase.shotList = sections.map((section, index) => ({
            ...visualBase.shotList![index % visualBase.shotList!.length],
            no: index + 1,
            durationSec: section.durationSec,
          }));
        }
      }
      const override = overrides[req.agentId];
      const output =
        (typeof override === 'function'
          ? (override as (r: typeof req) => unknown)(req)
          : override) ??
        (req.agentId === 'orchestrator'
          ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
          : req.agentId === 'visual'
            ? visualBase
            : base);
      return {
        agentId: req.agentId,
        output,
        model: 'mock-sim-v1',
        providerId: 'mock',
        isMock: true,
        latencyMs: 5,
      } satisfies AgentResult;
    },
  };
}

function scriptWithHook(hookSec: number) {
  const base = FIXTURES.scriptwriter as { script: { durationSec: number }[] };
  const rest = base.script.slice(1);
  const total = hookSec + rest.reduce((a, s) => a + s.durationSec, 0);
  return {
    ...(base as object),
    script: [{ ...base.script[0], durationSec: hookSec }, ...rest],
    estimatedDurationSec: total,
  };
}

test('Tahap 3 hook: >5s ditolak Shorts/TikTok, long-form memakai plafon 30s', () => {
  assert.ok(scriptHookViolation([{ durationSec: 6 }], 'youtube_shorts')?.includes('5 detik'));
  assert.ok(scriptHookViolation([{ durationSec: 6 }], 'tiktok')?.includes('5 detik'));
  assert.equal(scriptHookViolation([{ durationSec: 5 }], 'youtube_shorts'), null);
  assert.equal(scriptHookViolation([{ durationSec: 6 }], 'youtube_long'), null);
  assert.ok(scriptHookViolation([{ durationSec: 31 }], 'youtube_long')?.includes('30 detik'));
  // Skema generik tetap plafon 30s dan menyebut batas Shorts/TikTok 5s.
  const parsed = scriptwriterOut.safeParse(scriptWithHook(35));
  assert.equal(parsed.success, false);
  if (!parsed.success) {
    assert.ok(parsed.error.issues.some((i) => i.message.includes('5 detik')));
  }
  const qa = evaluateShortsQa({
    durationSec: 30,
    aspectRatio: '9:16',
    hookDurationSec: 6,
    subtitleCues: [{ index: 1, startSec: 0, endSec: 3, text: 'Halo', position: 'bottom' }],
  });
  assert.equal(qa.items.find((i) => i.id === 'hook_first_5s')?.status, 'fail');
});

test('Tahap 3 pipeline: hook 6s memblokir Shorts, lolos untuk long-form', async () => {
  const blocked = await runPipeline(
    { topic: 'Hook enam detik', targetPlatform: 'youtube_shorts', includeResearch: false },
    makeCtx({ scriptwriter: scriptWithHook(6) })
  );
  assert.equal(blocked.status, 'blocked');
  assert.ok(blocked.steps.compliance.error?.includes('5 detik'));

  const longForm = await runPipeline(
    { topic: 'Hook enam detik', targetPlatform: 'youtube_long', includeResearch: false },
    makeCtx({ scriptwriter: scriptWithHook(6) })
  );
  assert.equal(longForm.status, 'completed');
});

test('Tahap 3 pipeline: decision Orkestrator blocked tidak pernah completed', async () => {
  const ctx = makeCtx({
    orchestrator: (req: { input: Record<string, unknown> }) =>
      buildMockOrchestratorForInput(req.input, true),
  });
  ctx.modelConfigs = DEFAULT_MODEL_CONFIGS.map((config) => ({
    ...config,
    providerId: 'mock' as const,
  }));
  const run = await runPipeline(
    { topic: 'Orkestrator blocked', targetPlatform: 'youtube_shorts', includeResearch: false },
    ctx
  );
  assert.equal(run.status, 'blocked');
  const steps = mapPipelineToWorkflowV2(run, SAMPLE_PROFILE_FOR_TEST, false, false, null, {});
  const orch = steps.find((s) => s.id === 'orchestrator');
  assert.equal(orch?.status, 'blocked');
  assert.ok(orch?.detail?.includes('SIMULASI MOCK'));
});

test('Tahap 3 niche: status dari data nyata, pass butuh tiga ambang', () => {
  const empty = evaluateNicheValidation([]);
  assert.equal(empty.status, 'pending');
  assert.ok(empty.detail.includes('belum bisa diklaim lulus'));

  const noRetention = evaluateNicheValidation([{ avgViewPercent: 50 }]);
  assert.equal(noRetention.status, 'pending');
  assert.equal(noRetention.sampleSize, 0);

  const failing = evaluateNicheValidation([
    { avgViewPercent: 20, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 22.5, retentionEarlyPercent: 65, impressions: 5000 },
    { avgViewPercent: 25, retentionEarlyPercent: 65, impressions: 5000 },
  ]);
  assert.equal(failing.status, 'fail');
  assert.equal(failing.medianApvPct, 22.5);

  // APV + retensi terpenuhi dan skor kompetisi proxy 0 (semua video di
  // atas ambang APV) = pass, bukan lagi pending.
  const proven = evaluateNicheValidation([
    { avgViewPercent: 45, retentionEarlyPercent: 70, impressions: 5000 },
    { avgViewPercent: 50, retentionEarlyPercent: 65, impressions: 5000 },
    { avgViewPercent: 48, retentionEarlyPercent: 68, impressions: 5000 },
  ]);
  assert.equal(proven.status, 'pass');
  assert.equal(proven.competitionScore, 0);
  assert.ok(proven.detail.includes('kompetisi'));

  const steps = mapPipelineToWorkflowV2(null, SAMPLE_PROFILE_FOR_TEST, false, false, null, {
    profileConfigured: true,
    nicheValidationStatus: proven.status,
    nicheValidationDetail: proven.detail,
  });
  assert.equal(steps.find((s) => s.id === 'niche_validation')?.status, 'pass');
  assert.equal(isWorkflowBlocked(steps), false);
});

function qcReport(verdict: QcReport['verdict'], meanVolumeDb: number | null = -16): QcReport {
  return {
    verdict,
    checkedAt: new Date().toISOString(),
    summary: 'QC uji',
    metrics: {
      width: 720,
      height: 1280,
      targetWidth: 720,
      targetHeight: 1280,
      durationSec: 30,
      edlDurationSec: 30,
      durationDeltaSec: 0,
      hasAudioStream: true,
      meanVolumeDb,
      maxVolumeDb: -3,
      subtitleCount: 3,
    },
    findings: [],
  };
}

function edlWith(clips: Record<string, unknown>[]): EdlProject {
  return {
    projectId: 'uji',
    title: 'Uji',
    targetPlatform: 'youtube_shorts',
    totalDurationSec: 30,
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
    clips: clips.map((c) => ({ startSec: 0, durationSec: 30, layer: 0, ...c })),
  } as unknown as EdlProject;
}

const cleanEdl = () =>
  edlWith([
    { id: 'v1', track: 'video', assetId: 'a1' },
    { id: 'vo1', track: 'voice', assetId: 'a2' },
  ]);

test('Tahap 3 export gate: final hanya lolos bila semua gerbang bersih', () => {
  const clean = evaluateExportGate({
    hasRenderedVideo: true,
    qcReport: qcReport('PASS'),
    edl: cleanEdl(),
    shortsQaStatus: 'pass',
    isShortFormTarget: true,
  });
  assert.equal(clean.finalBlocked, false);
  assert.deepEqual(clean.reasons, []);

  const cases: [string, Parameters<typeof evaluateExportGate>[0], string][] = [
    ['REJECT', { hasRenderedVideo: true, qcReport: qcReport('REJECT'), edl: cleanEdl() }, 'QC uji'],
    [
      'Shorts QA fail',
      {
        hasRenderedVideo: true,
        qcReport: qcReport('PASS'),
        edl: cleanEdl(),
        shortsQaStatus: 'fail',
        isShortFormTarget: true,
      },
      'Shorts QA gagal',
    ],
    [
      'render basi',
      { hasRenderedVideo: true, renderStale: true, qcReport: qcReport('PASS'), edl: cleanEdl() },
      'Render basi',
    ],
    [
      'slate',
      {
        hasRenderedVideo: true,
        qcReport: qcReport('PASS'),
        edl: edlWith([{ id: 'v1', track: 'video' }, { id: 'vo1', track: 'voice', assetId: 'a2' }]),
      },
      'slate',
    ],
    [
      'senyap',
      { hasRenderedVideo: true, qcReport: qcReport('PASS WITH WARNINGS', -80), edl: cleanEdl() },
      'senyap',
    ],
    [
      'mock',
      {
        hasRenderedVideo: true,
        qcReport: qcReport('PASS WITH WARNINGS'),
        edl: edlWith([
          { id: 'v1', track: 'video', assetId: 'a1' },
          { id: 'vo1', track: 'voice', assetId: 'a2', isMockTts: true },
        ]),
      },
      'mock',
    ],
    [
      'voice belum terpasang',
      {
        hasRenderedVideo: true,
        qcReport: qcReport('PASS'),
        edl: edlWith([{ id: 'v1', track: 'video', assetId: 'a1' }, { id: 'vo1', track: 'voice' }]),
      },
      'belum terpasang',
    ],
  ];
  for (const [name, params, needle] of cases) {
    const gate = evaluateExportGate(params);
    assert.equal(gate.finalBlocked, true, name);
    assert.equal(gate.draftAllowed, true, `${name}: draft berlabel tetap boleh`);
    assert.ok(gate.reasons.join(' ').includes(needle), `${name}: ${gate.reasons.join(' ')}`);
  }

  // Shorts QA fail tidak memblokir target long-form.
  const longForm = evaluateExportGate({
    hasRenderedVideo: true,
    qcReport: qcReport('PASS'),
    edl: cleanEdl(),
    shortsQaStatus: 'fail',
    isShortFormTarget: false,
  });
  assert.equal(longForm.finalBlocked, false);
});

test('Prioritas 1 export gate: aset hilang/salah jenis/celah slate/mute/level tak terverifikasi memblokir final, draft tetap boleh', () => {
  const base = { hasRenderedVideo: true, qcReport: qcReport('PASS') };
  const cases: [string, Parameters<typeof evaluateExportGate>[0], string][] = [
    [
      'aset visual hilang dari IndexedDB',
      { ...base, edl: cleanEdl(), availableAssets: [{ id: 'a2', kind: 'audio' }] },
      'hilang',
    ],
    [
      'aset voice jenis salah',
      {
        ...base,
        edl: cleanEdl(),
        availableAssets: [
          { id: 'a1', kind: 'video' },
          { id: 'a2', kind: 'image' },
        ],
      },
      'hilang',
    ],
    [
      'celah visual jadi slate',
      {
        ...base,
        edl: edlWith([
          { id: 'v1', track: 'video', assetId: 'a1', startSec: 0, durationSec: 5 },
          { id: 'vo1', track: 'voice', assetId: 'a2' },
        ]),
      },
      'slate',
    ],
    [
      'musik berlisensi tapi file belum terpasang',
      {
        ...base,
        edl: edlWith([
          { id: 'v1', track: 'video', assetId: 'a1' },
          { id: 'vo1', track: 'voice', assetId: 'a2' },
          {
            id: 'm1',
            track: 'music',
            assetSource:
              'YouTube Audio Library | Lagu | ID: real-track-123 | License: Attribution not required | Downloaded: 2026-12-01',
          },
        ]),
      },
      'belum terpasang',
    ],
    [
      'sfx belum terpasang',
      {
        ...base,
        edl: edlWith([
          { id: 'v1', track: 'video', assetId: 'a1' },
          { id: 'vo1', track: 'voice', assetId: 'a2' },
          { id: 's1', track: 'sfx', assetSource: 'SFX ElevenLabs adegan 1: pintu' },
        ]),
      },
      'belum terpasang',
    ],
    [
      'voice mute walau musik membuat level rata-rata terdengar',
      {
        ...base,
        edl: edlWith([
          { id: 'v1', track: 'video', assetId: 'a1' },
          { id: 'vo1', track: 'voice', assetId: 'a2', audio: { volume: 1, muted: true } },
        ]),
      },
      'senyap',
    ],
    [
      'track voice mute',
      {
        ...base,
        edl: { ...cleanEdl(), trackAudio: { voice: { volume: 1, muted: true } } } as EdlProject,
      },
      'senyap',
    ],
    [
      'level audio tak terverifikasi',
      { hasRenderedVideo: true, qcReport: qcReport('PASS', null), edl: cleanEdl() },
      'belum terverifikasi',
    ],
    ['EDL tidak ada', { ...base, edl: null }, 'EDL'],
    [
      'Shorts QA belum dicek',
      { ...base, edl: cleanEdl(), shortsQaStatus: null, isShortFormTarget: true },
      'Shorts QA',
    ],
    [
      'QC PASS tapi ada temuan berat',
      {
        hasRenderedVideo: true,
        qcReport: {
          ...qcReport('PASS'),
          findings: [
            {
              id: 'qc_x',
              category: 'audio',
              severity: 'high',
              timeSec: 0,
              timecode: '00:00.0',
              title: 'Temuan berat uji',
              detail: 'detail',
              autoFixable: false,
              autoFixAction: 'none',
            },
          ],
        } as QcReport,
        edl: cleanEdl(),
      },
      'Temuan berat uji',
    ],
  ];
  for (const [name, params, needle] of cases) {
    const gate = evaluateExportGate(params);
    assert.equal(gate.finalBlocked, true, `${name}: ${gate.reasons.join(' ')}`);
    assert.equal(gate.draftAllowed, true, `${name}: draft berlabel tetap boleh`);
    assert.ok(gate.reasons.join(' ').includes(needle), `${name}: ${gate.reasons.join(' ')}`);
  }
});

test('Prioritas 1 musik ElevenLabs: bukti tercatat lolos lisensi + kredit masuk metadata, prompt saja tidak', () => {
  const recorded = formatElevenLabsMusicLicenseAssetSource({
    assetId: 'asset_music_123',
    model: 'model-musik-pilihan-user',
    generatedAt: '2026-12-09',
  });
  assert.equal(hasValidMusicLicenseProof(recorded), true, recorded);
  assert.equal(hasValidMusicLicenseProof('Musik ElevenLabs: piano lembut'), false);
  assert.equal(
    hasValidMusicLicenseProof(
      'Musik ElevenLabs | ID: placeholder-1 | Downloaded: 2026-12-09'
    ),
    false
  );

  const edl = edlWith([
    { id: 'v1', track: 'video', assetId: 'a1' },
    { id: 'vo1', track: 'voice', assetId: 'a2' },
    { id: 'm1', track: 'music', assetId: 'asset_music_123', assetSource: recorded },
  ]);
  const gate = evaluateExportGate({
    hasRenderedVideo: true,
    qcReport: qcReport('PASS'),
    edl,
    availableAssets: [
      { id: 'a1', kind: 'video' },
      { id: 'a2', kind: 'audio' },
      { id: 'asset_music_123', kind: 'audio' },
    ],
  });
  assert.equal(gate.finalBlocked, false, gate.reasons.join(' '));

  const metadata = generateUploadMetadata({ title: 'Uji', platform: 'youtube_shorts', edl });
  assert.ok(metadata.musicCredits.some((c) => c.includes('ElevenLabs')), metadata.musicCredits.join(' '));
  assert.ok(metadata.description.includes('ElevenLabs'));

  const promptOnly = generateUploadMetadata({
    title: 'Uji',
    platform: 'youtube_shorts',
    edl: edlWith([
      { id: 'm1', track: 'music', assetSource: 'Musik ElevenLabs: piano lembut' },
    ]),
  });
  assert.equal(promptOnly.musicCredits.length, 0);
});
