import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockComplianceForInput, buildMockOrchestratorForInput, buildMockPackaging, FIXTURES } from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST, packagingIn } from './agentInputs';
import type { AgentRunRequest } from './api';
import type { EdlProject } from './edl';
import { hasValidMusicLicenseProof } from './renderQc';
import type { AgentResult, HistoryEntry, PipelineRun } from './schemas';
import { extractSubtitleCuesFromEdl, generateAss, generateSrt } from './subtitles';
import { mapPipelineToWorkflowV2 } from './workflowV2';
import {
  YOUTUBE_AUDIO_LIBRARY_TRACKS,
  applyMusicLicenseEvidence,
  formatMusicLicenseAssetSource,
  loadMusicLicenseEvidence,
  musicLicenseEvidenceMissingMessage,
  saveMusicLicenseEvidence,
  validateMusicLicenseEvidence,
} from '../src/config/musicLibrary';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { burnedSubtitleCues } from '../src/render/ffmpegRenderer';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import {
  STORAGE_KEY,
  buildRecoveryExportFromLocalStorage,
  clearLocalData,
  importAll,
} from '../src/state/persistence';
import { RESEARCH_CACHE_STORAGE_KEY } from '../src/state/researchCache';
import { TIMELINE_STORAGE_KEY } from '../src/state/timelineEngine';
import { ACTORS_STORAGE_KEY } from '../src/state/actors';
import { MUSIC_LICENSE_EVIDENCE_STORAGE_KEY } from '../src/config/musicLibrary';
import {
  retryStep,
  runPipeline,
  skipStep,
  type PipelineContext,
} from '../src/agents/pipeline';

function makeResult(agentId: AgentResult['agentId'], output: unknown): AgentResult {
  return {
    agentId,
    output,
    model: 'mock-sim-v1',
    providerId: 'mock',
    isMock: true,
    searchUsed: false,
    groundedSourceCount: 0,
    fallbackUsed: false,
    latencyMs: 5,
    tokens: 100,
  };
}

function fixtureFor(agentId: AgentResult['agentId'], orchestratorReady = false, input?: Record<string, unknown>): unknown {
  if (agentId === 'compliance' && input) return buildMockComplianceForInput(input);
  if (agentId === 'orchestrator') {
    return input
      ? buildMockOrchestratorForInput(input)
      : FIXTURES.orchestrator;
  }
  return FIXTURES[agentId as keyof typeof FIXTURES];
}

function makeCtx(
  runAgentFn: PipelineContext['runAgentFn'],
  extra: Partial<PipelineContext> = {}
): { ctx: PipelineContext; history: HistoryEntry[] } {
  const history: HistoryEntry[] = [];
  return {
    history,
    ctx: {
      profile: SAMPLE_PROFILE_FOR_TEST,
      styleProfiles: [],
      modelConfigs: DEFAULT_MODEL_CONFIGS,
      knowledge: DEFAULT_KNOWLEDGE,
      history,
      onRunUpdate: () => {},
      onHistorySave: (entry) => {
        const idx = history.findIndex((h) => h.id === entry.id);
        if (idx >= 0) history[idx] = entry;
        else history.unshift(entry);
      },
      runAgentFn,
      ...extra,
    },
  };
}

test('P3-1 musik katalog: placeholder terblokir, bukti asli user tersimpan dan lolos validator', () => {
  const track = YOUTUBE_AUDIO_LIBRARY_TRACKS[0];
  assert.equal(track.downloadedAt, '', 'katalog tidak mengarang tanggal unduh');
  assert.equal(
    hasValidMusicLicenseProof(formatMusicLicenseAssetSource(track)),
    false,
    'placeholder YAL-* tetap ditolak'
  );
  assert.match(musicLicenseEvidenceMissingMessage(undefined), /panel Katalog Musik/);
  assert.equal(validateMusicLicenseEvidence(undefined).ok, false);

  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  // Bukti placeholder ditolak dan tidak disimpan sebagai bukti palsu.
  const rejected = saveMusicLicenseEvidence(
    track.id,
    {
      youtubeAudioLibraryId: track.youtubeAudioLibraryId,
      libraryUrl: 'https://studio.youtube.com/audiolibrary',
      downloadedAt: '2026-12-09',
    },
    storage
  );
  assert.equal(rejected.ok, false);
  assert.deepEqual(loadMusicLicenseEvidence(storage), {});

  const evidence = {
    youtubeAudioLibraryId: 'lagu-asli-abc123',
    libraryUrl: 'https://studio.youtube.com/audiolibrary',
    downloadedAt: '2026-12-09',
  };
  const saved = saveMusicLicenseEvidence(track.id, evidence, storage);
  assert.equal(saved.ok, true, saved.missing.join(' '));
  assert.deepEqual(loadMusicLicenseEvidence(storage)[track.id], evidence);

  const effective = applyMusicLicenseEvidence(track, loadMusicLicenseEvidence(storage)[track.id]);
  assert.equal(hasValidMusicLicenseProof(formatMusicLicenseAssetSource(effective)), true);
  // Data tersimpan rusak tidak mengarang bukti.
  store.set(MUSIC_LICENSE_EVIDENCE_STORAGE_KEY, '{"x":{"youtubeAudioLibraryId":"YAL-1"}}');
  assert.deepEqual(loadMusicLicenseEvidence(storage), {});
});

test('P3-2 skip Visual: tidak buntu, Kepatuhan otomatis dilewati beralasan, run blocked, lalu bisa dijalankan ulang sampai completed', async () => {
  const requests: AgentRunRequest[] = [];
  let visualFails = true;
  const { ctx } = makeCtx(async (req) => {
    requests.push(req);
    if (req.agentId === 'visual' && visualFails) throw new Error('visual gagal');
    return makeResult(req.agentId, fixtureFor(req.agentId, !visualFails, req.input as Record<string, unknown>));
  });

  const paused = await runPipeline(
    { topic: 'Uji skip visual', targetPlatform: 'youtube_shorts', includeResearch: false },
    ctx
  );
  assert.equal(paused.status, 'paused');
  assert.equal(paused.steps.visual.status, 'failed');

  const blocked = await skipStep(paused, 'visual', ctx);
  assert.equal(blocked.status, 'blocked', 'bukan completed/ready');
  assert.equal(blocked.steps.visual.status, 'skipped');
  assert.equal(blocked.steps.packaging.status, 'done');
  assert.equal(blocked.steps.compliance.status, 'skipped');
  assert.match(blocked.steps.compliance.error ?? '', /Otomatis dilewati/);
  assert.equal(
    requests.filter((r) => r.agentId === 'compliance').length,
    0,
    'Kepatuhan tidak dipanggil untuk paket tidak lengkap'
  );
  const orchInput = requests.filter((r) => r.agentId === 'orchestrator').at(-1)?.input as {
    skippedSteps?: string[];
  };
  assert.deepEqual(orchInput.skippedSteps, ['researcher', 'visual', 'compliance']);

  const workflow = mapPipelineToWorkflowV2(blocked, SAMPLE_PROFILE_FOR_TEST, false, false, null, {
    profileConfigured: true,
  });
  assert.equal(workflow.find((s) => s.id === 'visual')?.status, 'skipped');
  assert.equal(workflow.find((s) => s.id === 'compliance')?.status, 'skipped');
  assert.match(workflow.find((s) => s.id === 'compliance')?.detail ?? '', /Otomatis dilewati/);
  assert.equal(workflow.find((s) => s.id === 'orchestrator')?.status, 'blocked');

  // Jalan keluar: jalankan ulang Visual -> Kepatuhan hidup lagi -> completed.
  visualFails = false;
  const completed = await retryStep(blocked, 'visual', ctx);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.steps.compliance.status, 'done');
});

test('P3-2 skip Packaging: run berakhir blocked apa adanya, bukan buntu/completed', async () => {
  const requests: AgentRunRequest[] = [];
  const { ctx } = makeCtx(async (req) => {
    requests.push(req);
    if (req.agentId === 'packaging') throw new Error('packaging gagal');
    return makeResult(req.agentId, fixtureFor(req.agentId, false, req.input as Record<string, unknown>));
  });
  const paused = await runPipeline(
    { topic: 'Uji skip packaging', targetPlatform: 'youtube_shorts', includeResearch: false },
    ctx
  );
  assert.equal(paused.steps.packaging.status, 'failed');

  const blocked: PipelineRun = await skipStep(paused, 'packaging', ctx);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.steps.packaging.status, 'skipped');
  assert.equal(blocked.steps.compliance.status, 'skipped');
  assert.match(blocked.steps.compliance.error ?? '', /Packaging/);
  assert.equal(requests.filter((r) => r.agentId === 'compliance').length, 0);

  const workflow = mapPipelineToWorkflowV2(blocked, SAMPLE_PROFILE_FOR_TEST, false, false, null, {
    profileConfigured: true,
  });
  assert.equal(workflow.find((s) => s.id === 'packaging')?.status, 'skipped');
  assert.equal(workflow.find((s) => s.id === 'title_thumbnail_final')?.status, 'skipped');
  assert.equal(workflow.find((s) => s.id === 'orchestrator')?.status, 'blocked');
});

test('P3-3 ekspor ErrorBoundary bisa diimpor sendiri dan reset membersihkan semua kunci terkait', async () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      profile: SAMPLE_PROFILE_FOR_TEST,
      profileConfigured: true,
      styleProfiles: [],
      styleReferences: [],
      modelConfigs: DEFAULT_MODEL_CONFIGS,
      knowledge: [],
      history: [],
      activeRun: null,
      changesSinceExport: 0,
    })
  );
  storage.setItem(ACTORS_STORAGE_KEY, '[]');

  const exported = buildRecoveryExportFromLocalStorage(storage);
  const imported = importAll(exported);
  assert.equal(imported.ok, true, imported.ok ? '' : imported.error);
  if (imported.ok) {
    assert.equal(imported.file.profile.niche, SAMPLE_PROFILE_FOR_TEST.niche);
    assert.ok(imported.recovery?.keptSections.includes('profile'));
  }

  const g = globalThis as unknown as Record<string, unknown>;
  const prevWindow = g.window;
  const keys = [
    STORAGE_KEY,
    TIMELINE_STORAGE_KEY,
    RESEARCH_CACHE_STORAGE_KEY,
    ACTORS_STORAGE_KEY,
    MUSIC_LICENSE_EVIDENCE_STORAGE_KEY,
  ];
  for (const key of keys) storage.setItem(key, 'data-tes');
  g.window = { localStorage: storage };
  try {
    const result = await clearLocalData();
    assert.equal(result.metadataCleared, true, result.failures.join(' '));
    for (const key of keys) assert.equal(storage.getItem(key), null, key);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test('P3-4 analitik profil aktif sampai input Packaging tanpa panggilan API tambahan', async () => {
  const requests: AgentRunRequest[] = [];
  const analyticsSummary =
    'Loop analitik: 3 video, rata-rata CTR 7.5%, APV 55%. Judul terbaik: "Rahasia Jam Atom".';
  const { ctx } = makeCtx(
    async (req) => {
      requests.push(req);
      return makeResult(
        req.agentId,
        req.agentId === 'packaging' ? buildMockPackaging({
          ...(req.input as Record<string, unknown>),
          actorNames: ((req.input as { actors?: Array<{ characterName: string }> }).actors ?? []).map(
            (actor) => actor.characterName
          ),
          revisionFeedback: req.revisionFeedback,
        } as never) : fixtureFor(req.agentId, true, req.input as Record<string, unknown>)
      );
    },
    { analyticsSummary }
  );
  const completed = await runPipeline(
    { topic: 'Uji analitik packaging', targetPlatform: 'youtube_shorts', includeResearch: true },
    ctx
  );
  assert.equal(completed.status, 'completed');
  assert.deepEqual(
    requests.map((r) => r.agentId),
    ['researcher', 'scriptwriter', 'visual', 'packaging', 'compliance', 'orchestrator'],
    'tidak ada panggilan tambahan'
  );
  const packagingInput = requests.find((r) => r.agentId === 'packaging')?.input as {
    analyticsSummary?: string;
  };
  assert.equal(packagingInput.analyticsSummary, analyticsSummary);
  // Skema server mempertahankan field itu (tidak dibuang validasi).
  const parsed = packagingIn.parse({
    topic: 'Topik',
    scriptSummary: 'Ringkasan',
    hooks: ['Hook'],
    targetPlatform: 'youtube_shorts',
    analyticsSummary,
  });
  assert.equal(parsed.analyticsSummary, analyticsSummary);
});

test('P3-5 subtitle terbakar memakai cue kalimat yang sama dengan SRT/ASS', () => {
  const edl: EdlProject = {
    projectId: 'p3-subtitle',
    title: 'Uji subtitle',
    targetPlatform: 'youtube_shorts',
    totalDurationSec: 6,
    voiceTrack: { direction: 'Narasi standar' },
    clips: [
      {
        id: 'text-scene',
        track: 'text',
        layer: 0,
        startSec: 0,
        durationSec: 6,
        sourceType: 'text',
        text: 'TEKS PER ADEGAN',
        textPosition: 'bottom',
        sourceRef: 'scene_1',
      },
      {
        id: 'voice-1',
        track: 'voice',
        layer: 0,
        startSec: 0,
        durationSec: 6,
        sourceType: 'asset',
        text: 'Kalimat pertama. Kalimat kedua!',
        sourceRef: 'scene_1',
        sentenceTimestamps: [
          { sentence: 'Kalimat pertama.', startSec: 0, endSec: 2.5, durationSec: 2.5 },
          { sentence: 'Kalimat kedua!', startSec: 2.5, endSec: 6, durationSec: 3.5 },
        ],
      },
    ],
    knowledgeRefs: [],
    modelRefs: [],
    updatedAt: '2026-12-09T00:00:00.000Z',
  };

  const burned = burnedSubtitleCues(edl);
  const srtCues = extractSubtitleCuesFromEdl(edl);
  assert.deepEqual(
    burned.map((c) => [c.startSec, c.endSec, c.text]),
    srtCues.map((c) => [c.startSec, c.endSec, c.text])
  );
  assert.deepEqual(
    burned.map((c) => c.text),
    ['Kalimat pertama.', 'Kalimat kedua!'],
    'bukan teks per adegan'
  );
  const srt = generateSrt(srtCues);
  const ass = generateAss(srtCues, { targetPlatform: 'youtube_shorts' });
  for (const cue of burned) {
    assert.ok(srt.includes(cue.text), cue.text);
    assert.ok(ass.includes(cue.text), cue.text);
  }
  assert.ok(srt.includes('00:00:02,500 --> 00:00:06,000'));
});
