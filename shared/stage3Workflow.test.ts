import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockOrchestratorForInput, buildMockPackaging, FIXTURES } from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import type {
  PackagingOutput,
  ScriptwriterOutput,
  VisualOutput,
} from './agentSchemas';
import type { AgentResult, HistoryEntry } from './schemas';
import {
  applyFinalTitleToHistoryEntry,
  generateDraftTitleThumbnailOptions,
  prepareFinalTitleThumbnailReview,
  toDraftTitleThumbnailBrief,
} from './titleThumbnail';
import { generateUploadMetadata } from './uploadMetadata';
import { evaluateShortsQa } from './shortsQa';
import {
  buildAnalyticsSummary,
  formatAnalyticsSummaryForPrompt,
  type VideoAnalyticsEntry,
} from './analyticsLoop';
import { computeSentenceTimestamps } from './ttsTimestamps';
import { importHistoryToEdl, type EdlClip } from './edl';
import {
  applyFinalQaBlockToRun,
  evaluateFinalQaBlocking,
  runRenderedVideoQc,
  type RenderedVideoProbe,
} from './renderQc';
import { mapPipelineToWorkflowV2 } from './workflowV2';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';

const scriptFixture = FIXTURES.scriptwriter as ScriptwriterOutput;
const visualFixture = FIXTURES.visual as VisualOutput;
const packagingFixture = FIXTURES.packaging as PackagingOutput;

function makeAgentResult(agentId: AgentResult['agentId'], output: unknown): AgentResult {
  return {
    agentId,
    output,
    model: 'mock-sim-v1',
    providerId: 'mock',
    isMock: true,
    latencyMs: 5,
  };
}

function makePassProbe(durationSec = 44): RenderedVideoProbe {
  return {
    sizeBytes: 204800,
    containerFormat: 'mp4',
    durationSec,
    videoStream: { present: true, codecName: 'h264', width: 720, height: 1280, fps: 24, durationSec },
    audioStream: {
      present: true,
      codecName: 'aac',
      sampleRate: 44100,
      channels: 2,
      durationSec,
      meanVolumeDb: -16,
      maxVolumeDb: -1.5,
    },
  };
}

function makeSampleHistoryEntry(id = 'run_stage3_1'): HistoryEntry {
  return {
    id,
    createdAt: '2026-12-03T00:00:00.000Z',
    input: {
      topic: 'Cara kerja jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      draftTitleThumbnail: {
        selectedTitle: 'Draft Awal Jam Atom',
        thumbnailConcept: {
          mainText: 'JAM ATOM',
          visualElements: 'Close-up atom',
          colors: 'Biru & kuning',
        },
        optionCount: 4,
        selectedIndex: 0,
      },
    },
    run: {
      id,
      input: {
        topic: 'Cara kerja jam atom',
        targetPlatform: 'youtube_shorts',
        includeResearch: false,
      },
      steps: {
        researcher: { status: 'skipped' },
        scriptwriter: { status: 'done', result: makeAgentResult('scriptwriter', scriptFixture) },
        visual: { status: 'done', result: makeAgentResult('visual', visualFixture) },
        packaging: { status: 'done', result: makeAgentResult('packaging', packagingFixture) },
        compliance: { status: 'done', result: makeAgentResult('compliance', FIXTURES.compliance) },
        orchestrator: { status: 'done', result: makeAgentResult('orchestrator', FIXTURES.orchestrator) },
      },
      round: 0,
      complianceRounds: [{ verdict: 'pass', issues: [], notes: 'Aman' }],
      status: 'completed',
    },
    selection: { titleIndex: 1, hookIndex: 0 },
    profileSnapshot: SAMPLE_PROFILE_FOR_TEST,
  };
}

test('Langkah 4 & 14: Draft judul+thumbnail menghasilkan 3-5 opsi dan ringkasan analitik (catat_saja) diteruskan ke Langkah 3, 4, dan 5', async () => {
  const analyticsEntries: VideoAnalyticsEntry[] = [
    {
      id: 'm1',
      recordedAt: '2026-12-01T10:00:00.000Z',
      title: 'Rahasia Jam Atom Cesium',
      platform: 'youtube_shorts',
      views: 15000,
      impressions: 120000,
      ctrPercent: 7.4,
      avgViewPercent: 78.2,
      retention30sPercent: 72.0,
      durationSec: 45,
    },
    {
      id: 'm2',
      recordedAt: '2026-12-02T10:00:00.000Z',
      title: 'Kenapa Langit Biru?',
      platform: 'youtube_shorts',
      views: 4200,
      impressions: 50000,
      ctrPercent: 3.8,
      avgViewPercent: 52.0,
      retentionEarlyPercent: 68.5,
      durationSec: 42,
    },
  ];

  const analyticsSummary = buildAnalyticsSummary(analyticsEntries);
  assert.equal(analyticsSummary.batchMode, 'catat_saja');
  assert.equal(analyticsSummary.blockingThresholdsActive, false);
  assert.equal(analyticsSummary.totalVideos, 2);
  assert.equal(analyticsSummary.averages.retentionEarlyPercent, 68.5);
  assert.equal(analyticsSummary.averages.retention30sPercent, 72);
  assert.equal(analyticsSummary.topPerformer?.title, 'Rahasia Jam Atom Cesium');

  // Langkah 4 sebelum naskah: hasilkan 3-5 opsi judul + konsep thumbnail
  const draft = generateDraftTitleThumbnailOptions({
    topic: 'Mengapa waktu di gunung lebih cepat',
    platform: 'youtube_shorts',
    profile: SAMPLE_PROFILE_FOR_TEST,
    analyticsSummary,
  });
  assert.ok(draft.options.length >= 3 && draft.options.length <= 5);
  assert.ok(draft.options[0].thumbnail.mainText.length > 0);
  assert.ok(draft.options[0].thumbnail.colors.length > 0);

  const selectedDraft = { ...draft, selectedIndex: 1 };
  const brief = toDraftTitleThumbnailBrief(selectedDraft);
  assert.equal(brief.selectedTitle, draft.options[1].title);

  // Teruskan pilihan draft & summary analitik ke pipeline (Langkah 3 & Langkah 5)
  let capturedResearcherInput: Record<string, unknown> | undefined;
  let capturedScriptwriterInput: Record<string, unknown> | undefined;

  const ctx: PipelineContext = {
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfiles: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    analyticsSummary,
    onRunUpdate: () => {},
    onHistorySave: () => {},
    runAgentFn: async (req) => {
      if (req.agentId === 'researcher') {
        capturedResearcherInput = req.input as Record<string, unknown>;
      }
      if (req.agentId === 'scriptwriter') {
        capturedScriptwriterInput = req.input as Record<string, unknown>;
      }
      const fixture =
        req.agentId === 'packaging'
          ? buildMockPackaging({
          ...(req.input as Record<string, unknown>),
          actorNames: ((req.input as { actors?: Array<{ characterName: string }> }).actors ?? []).map(
            (actor) => actor.characterName
          ),
          revisionFeedback: req.revisionFeedback,
        } as never)
          : FIXTURES[req.agentId as keyof typeof FIXTURES];
      return makeAgentResult(
        req.agentId,
        req.agentId === 'orchestrator'
          ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
          : fixture
      );
    },
  };

  const run = await runPipeline(
    {
      topic: 'Mengapa waktu di gunung lebih cepat',
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
      draftTitleThumbnail: brief,
    },
    ctx
  );

  assert.equal(run.status, 'completed');
  const expectedPromptDigest = formatAnalyticsSummaryForPrompt(analyticsSummary);
  assert.ok(expectedPromptDigest);
  assert.ok(expectedPromptDigest.includes('Retensi 3-5s=68.5%'));
  assert.ok(expectedPromptDigest.includes('Retensi 30s=72%'));
  assert.equal(capturedResearcherInput?.analyticsSummary, expectedPromptDigest);
  assert.equal(capturedScriptwriterInput?.analyticsSummary, expectedPromptDigest);
  assert.deepEqual(capturedScriptwriterInput?.draftTitleThumbnail, brief);
});

test('Langkah 10: Final judul+thumbnail memakai visual shotList dan memperbarui field judul yang ada di HistoryEntry tanpa duplikasi field', () => {
  const entry = makeSampleHistoryEntry('run_final_title_1');

  const review = prepareFinalTitleThumbnailReview({
    draft: entry.input.draftTitleThumbnail,
    visualOutput: visualFixture,
    packagingOutput: packagingFixture,
    historyEntry: entry,
  });
  assert.equal(review.draftTitle, 'Draft Awal Jam Atom');
  assert.ok(review.visualShotsSummary.length > 0);

  const updated = applyFinalTitleToHistoryEntry(entry, {
    title: 'Judul Final Revisi Setelah Visual',
    thumbnailConcept: {
      mainText: '9 MILIAR GETARAN',
      visualElements: 'Diagram atom sesium vs jarum jam',
      colors: 'Hitam & kuning terang',
    },
  });

  const pkgOut = updated.run.steps.packaging.result?.output as PackagingOutput;
  assert.equal(pkgOut.titles[updated.selection.titleIndex], 'Judul Final Revisi Setelah Visual');
  assert.equal(Object.prototype.hasOwnProperty.call(updated, 'finalTitle'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(updated.selection, 'finalTitle'), false);
});

test('Langkah 12: generateUploadMetadata menyusun judul, deskripsi, tag, dan chapter dari timestamp kalimat TTS Tahap 2', () => {
  const entry = makeSampleHistoryEntry('run_meta_1');
  const edl = importHistoryToEdl(entry, {
    knowledge: DEFAULT_KNOWLEDGE,
    modelConfigs: DEFAULT_MODEL_CONFIGS,
  });

  // Pasang sentenceTimestamps dari Tahap 2 ke setiap klip voice
  let cursor = 0;
  const clipsWithTs: EdlClip[] = edl.clips.map((c: EdlClip) => {
    if (c.track !== 'voice') return c;
    const text = c.text || 'Kalimat pertama. Kalimat kedua.';
    const dur = c.durationSec;
    const sentences = computeSentenceTimestamps(text, cursor, dur);
    cursor += dur;
    return {
      ...c,
      startSec: sentences[0]?.startSec ?? c.startSec,
      sentenceTimestamps: sentences,
    };
  });

  const meta = generateUploadMetadata({
    title: 'Judul Siap Upload Manual',
    platform: 'youtube_shorts',
    edl: { ...edl, clips: clipsWithTs },
    script: scriptFixture,
    packaging: packagingFixture,
  });

  assert.equal(meta.title, 'Judul Siap Upload Manual');
  assert.equal(meta.usedTtsSentenceTimestamps, true);
  assert.ok(meta.chapters.length > 0);
  assert.ok(meta.chaptersText.includes('00:00'));
  assert.ok(meta.description.includes('Chapters:'));
  assert.ok(meta.tags.length > 0);
  assert.ok(meta.copyPasteBlock.includes('JUDUL:'));
});

test('Metadata export membawa label sumber suara episode (Suara: Video / Suara: ElevenLabs), dan tidak menebak bila tidak ada', () => {
  const entry = makeSampleHistoryEntry('run_meta_voice');
  const edl = importHistoryToEdl(entry, {
    knowledge: DEFAULT_KNOWLEDGE,
    modelConfigs: DEFAULT_MODEL_CONFIGS,
  });

  const metaVideo = generateUploadMetadata({
    title: 'Judul Video',
    platform: 'youtube_shorts',
    edl: { ...edl, voiceSource: 'video' },
  });
  assert.equal(metaVideo.voiceSource, 'video');
  assert.ok(metaVideo.copyPasteBlock.includes('Suara: Video'));

  const metaEleven = generateUploadMetadata({
    title: 'Judul Eleven',
    platform: 'youtube_shorts',
    edl,
    voiceSource: 'elevenlabs',
  });
  assert.equal(metaEleven.voiceSource, 'elevenlabs');
  assert.ok(metaEleven.copyPasteBlock.includes('Suara: ElevenLabs'));

  const metaUnknown = generateUploadMetadata({
    title: 'Judul Lama',
    platform: 'youtube_shorts',
    edl,
  });
  assert.equal(metaUnknown.voiceSource, undefined);
  assert.ok(!metaUnknown.copyPasteBlock.includes('Suara:'));
});

test('Langkah 13: Stub QA Shorts gagal jika durasi > 60 detik atau bukan rasio vertikal 9:16', () => {
  const validShorts = evaluateShortsQa({
    durationSec: 45,
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    hookDurationSec: 5,
    subtitleCues: [{ index: 1, startSec: 0, endSec: 5, text: 'Hook awal', position: 'bottom' }],
  });
  assert.equal(validShorts.status, 'pass');

  const overDuration = evaluateShortsQa({
    durationSec: 65,
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    hookDurationSec: 5,
    subtitleCues: [{ index: 1, startSec: 0, endSec: 5, text: 'Hook awal', position: 'bottom' }],
  });
  assert.equal(overDuration.status, 'fail');
  assert.equal(overDuration.items.find((i) => i.id === 'duration_max_60s')?.status, 'fail');

  const wrongAspect = evaluateShortsQa({
    durationSec: 45,
    aspectRatio: '16:9',
    width: 1280,
    height: 720,
    hookDurationSec: 5,
    subtitleCues: [{ index: 1, startSec: 0, endSec: 5, text: 'Hook awal', position: 'bottom' }],
  });
  assert.equal(wrongAspect.status, 'fail');
  assert.equal(wrongAspect.items.find((i) => i.id === 'aspect_vertical_9_16')?.status, 'fail');
});

test('QA Final memblokir dan menghentikan pipeline/workflow saat lisensi musik tidak tercatat atau checklist AI gagal', () => {
  const entry = makeSampleHistoryEntry('run_block_qc_1');
  const edl = importHistoryToEdl(entry, {
    knowledge: DEFAULT_KNOWLEDGE,
    modelConfigs: DEFAULT_MODEL_CONFIGS,
  });

  // Tambah klip musik tanpa bukti lisensi YouTube Audio Library
  const edlMissingProof = {
    ...edl,
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
    clips: [
      ...edl.clips,
      {
        id: 'music_missing_proof',
        track: 'music' as const,
        startSec: 0,
        durationSec: edl.totalDurationSec,
        layer: 0,
        sourceType: 'asset' as const,
        label: 'Musik Tanpa Bukti',
        assetSource: 'Random unknown mp3 url',
      },
    ],
  };

  const qcReport = runRenderedVideoQc(
    makePassProbe(edlMissingProof.totalDurationSec),
    edlMissingProof,
    { aspectRatio: '9:16', tier: '720p', width: 720, height: 1280, fps: 24 }
  );

  assert.equal(qcReport.verdict, 'REJECT');
  const licenseFinding = qcReport.findings.find((f) => f.title.includes('Lisensi Musik'));
  assert.ok(licenseFinding);
  assert.equal(licenseFinding.severity, 'high');

  const blocking = evaluateFinalQaBlocking({ qcReport, edl: edlMissingProof });
  assert.equal(blocking.blocked, true);
  assert.equal(blocking.verdict, 'REJECT');

  const wfSteps = mapPipelineToWorkflowV2(null, SAMPLE_PROFILE_FOR_TEST, true, true, qcReport.verdict);
  assert.equal(wfSteps.find((s) => s.id === 'render_qc')?.status, 'fail');
  assert.equal(wfSteps.find((s) => s.id === 'export_center')?.status, 'blocked');
  assert.equal(wfSteps.find((s) => s.id === 'publish_ready')?.status, 'blocked');

  const blockedRun = applyFinalQaBlockToRun(entry.run, blocking.reasons);
  assert.equal(blockedRun.status, 'blocked');
  assert.equal(blockedRun.steps.compliance.status, 'failed');
});
