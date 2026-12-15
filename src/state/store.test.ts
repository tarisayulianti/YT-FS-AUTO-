import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from '../../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from '../../shared/agentInputs';
import { HISTORY_MAX } from '../../shared/constants';
import {
  AgentModelConfigSchema,
  ProviderIdSchema,
  TtsConfigSchema,
  type HistoryEntry,
  type PipelineRun,
} from '../../shared/schemas';
import { isPipelineLocked, runPipeline } from '../agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from './defaults';
import { mergeKnowledgeBlocks } from './persistence';
import {
  appReducer,
  buildDefaultState,
  normalizeInterruptedRun,
  shouldFlushPendingSave,
} from './store';

function makeDummyRun(id: string, status: PipelineRun['status'] = 'running'): PipelineRun {
  return {
    id,
    input: { topic: `Topik ${id}`, targetPlatform: 'youtube_shorts', includeResearch: false },
    steps: {
      researcher: { status: 'skipped' },
      scriptwriter: { status: 'done', result: { agentId: 'scriptwriter', output: FIXTURES.scriptwriter, model: 'mock-sim-v1', latencyMs: 1 } },
      visual: { status: 'running' },
      packaging: { status: 'idle' },
      compliance: { status: 'idle' },
      orchestrator: { status: 'idle' },
    },
    round: 0,
    complianceRounds: [],
    status,
  };
}

test('normalizeInterruptedRun mengubah status running yang terputus menjadi interrupted dan failed step', () => {
  const normalized = normalizeInterruptedRun(makeDummyRun('r1', 'running'));
  assert.ok(normalized);
  assert.equal(normalized.status, 'interrupted');
  assert.equal(normalized.steps.visual.status, 'failed');
  assert.ok(normalized.steps.visual.error?.includes('terputus'));
  assert.equal(normalized.steps.scriptwriter.status, 'done');

  const completed = normalizeInterruptedRun(makeDummyRun('r2', 'completed'));
  assert.equal(completed?.status, 'completed');
});

test('F-26: appReducer memproses mutasi profil, batas riwayat, hapus aktif, konflik multi-tab, impor, dan reset secara murni', () => {
  const initial = buildDefaultState();

  const afterProfile = appReducer(initial, {
    type: 'SET_PROFILE',
    profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Keuangan & Investasi' },
  });
  assert.equal(afterProfile.profileConfigured, true);
  assert.equal(afterProfile.changesSinceExport, 1);
  assert.equal(afterProfile.profile.niche, 'Keuangan & Investasi');

  // History cap HISTORY_MAX
  let state = afterProfile;
  for (let i = 0; i < HISTORY_MAX + 5; i += 1) {
    const entry: HistoryEntry = {
      id: `run_${i}`,
      createdAt: '2026-11-24T00:00:00.000Z',
      input: { topic: `Topik ${i}`, targetPlatform: 'youtube_shorts', includeResearch: false },
      run: makeDummyRun(`run_${i}`, 'completed'),
      selection: { titleIndex: 0, hookIndex: 0 },
      profileSnapshot: SAMPLE_PROFILE_FOR_TEST,
    };
    state = appReducer(state, { type: 'UPSERT_HISTORY', entry });
  }
  assert.equal(state.history.length, HISTORY_MAX);

  // Set active run & delete matching history
  const newestRun = state.history[0].run;
  state = appReducer(state, { type: 'SET_ACTIVE_RUN', run: newestRun });
  state = appReducer(state, { type: 'DELETE_HISTORY', id: newestRun.id });
  assert.equal(state.activeRun, null);

  // Multi-tab conflict flag
  state = appReducer(state, {
    type: 'SET_STORAGE_WARNING',
    warning: 'Data diubah di tab lain',
    conflict: true,
  });
  assert.equal(state.storageConflict, true);

  // Reload from storage clears conflict while keeping currentScreen
  const onModels = appReducer(state, { type: 'SET_SCREEN', screen: 'models' });
  const reloaded = appReducer(onModels, {
    type: 'RELOAD_FROM_STORAGE',
    loaded: { ...buildDefaultState(), knowledge: DEFAULT_KNOWLEDGE, modelConfigs: DEFAULT_MODEL_CONFIGS },
  });
  assert.equal(reloaded.currentScreen, 'models');
  assert.equal(reloaded.storageConflict, false);

  // Clear local data restores defaults
  const cleared = appReducer(reloaded, { type: 'CLEAR_LOCAL_DATA' });
  assert.equal(cleared.profileConfigured, false);
  assert.equal(cleared.history.length, 0);
});

test('R3-07 & R3-18d: konflik antar-tab bertahan lintas mutasi, dapat diselesaikan via overwrite, dan shouldFlushPendingSave menjaga agar tidak tertimpa', () => {
  const initial = buildDefaultState();
  const conflicted = appReducer(initial, {
    type: 'SET_STORAGE_WARNING',
    warning: 'Data diubah di tab lain.',
    conflict: true,
  });
  assert.equal(conflicted.storageConflict, true);

  // Aksi mutasi biasa TIDAK boleh menghapus flag storageConflict
  const mutatedWhileConflicted = appReducer(conflicted, {
    type: 'SET_PROFILE',
    profile: { ...SAMPLE_PROFILE_FOR_TEST, niche: 'Sains Populer' },
  });
  assert.equal(
    mutatedWhileConflicted.storageConflict,
    true,
    'storageConflict harus tetap aktif saat pengguna menyunting di tab usang sampai dipilih Muat Ulang atau Timpa'
  );

  // shouldFlushPendingSave menolak flush saat conflict aktif atau belum ada mutasi
  assert.equal(shouldFlushPendingSave({ hasUserMutations: false, externalTabConflict: false }), false);
  assert.equal(shouldFlushPendingSave({ hasUserMutations: true, externalTabConflict: true }), false);
  assert.equal(shouldFlushPendingSave({ hasUserMutations: true, externalTabConflict: false }), true);

  // Aksi RESOLVE_STORAGE_CONFLICT_OVERWRITE membersihkan conflict & warning
  const overwritten = appReducer(mutatedWhileConflicted, {
    type: 'RESOLVE_STORAGE_CONFLICT_OVERWRITE',
  });
  assert.equal(overwritten.storageConflict, false);
  assert.equal(overwritten.storageWarning, undefined);
});

test('R3-18e: isPipelineLocked() aktif saat pipeline berjalan dan menolak eksekusi ganda lintas navigasi', async () => {
  let resolveFirstStep!: () => void;
  const firstStepGate = new Promise<void>((resolve) => {
    resolveFirstStep = resolve;
  });
  const ac = new AbortController();

  const runningPromise = runPipeline(
    {
      topic: 'Uji lock lintas navigasi',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
    },
    {
      profile: SAMPLE_PROFILE_FOR_TEST,
      styleProfiles: [],
      modelConfigs: DEFAULT_MODEL_CONFIGS,
      knowledge: DEFAULT_KNOWLEDGE,
      history: [],
      signal: ac.signal,
      onRunUpdate: () => {},
      onHistorySave: () => {},
      runAgentFn: async (req) => {
        if (req.agentId === 'scriptwriter') {
          await firstStepGate;
        }
        return {
          agentId: req.agentId,
          output: FIXTURES[req.agentId as keyof typeof FIXTURES],
          model: 'mock-sim-v1',
          providerId: 'mock',
          isMock: true,
          latencyMs: 1,
        };
      },
    }
  );

  // Beri 1 microtask agar step scriptwriter mulai dan lock aktif
  await Promise.resolve();
  assert.equal(isPipelineLocked(), true);

  await assert.rejects(
    () =>
      runPipeline(
        {
          topic: 'Pipeline paralel terlarang',
          targetPlatform: 'youtube_shorts',
          includeResearch: false,
        },
        {
          profile: SAMPLE_PROFILE_FOR_TEST,
          styleProfiles: [],
          modelConfigs: DEFAULT_MODEL_CONFIGS,
          knowledge: DEFAULT_KNOWLEDGE,
          history: [],
          onRunUpdate: () => {},
          onHistorySave: () => {},
        }
      ),
    /proses pipeline yang sedang berjalan/i
  );

  ac.abort();
  resolveFirstStep();
  await runningPromise;
  assert.equal(isPipelineLocked(), false);
});

test('APPLY_ALL_MOCK_PRESET mengatur 8 agent & TTS ke mock sambil menjaga model OpenRouter lama tetap tersimpan', () => {
  const initial = buildDefaultState();
  const withOpenRouterTts = appReducer(initial, {
    type: 'UPDATE_TTS_CONFIG',
    patch: {
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini-tts',
      voice: 'nova',
      format: 'mp3',
    },
  });

  const allMockState = appReducer(withOpenRouterTts, { type: 'APPLY_ALL_MOCK_PRESET' });
  assert.equal(allMockState.modelConfigs.length, 8);
  assert.equal(
    allMockState.modelConfigs.every((c) => c.providerId === 'mock'),
    true
  );
  assert.equal(allMockState.ttsConfig?.providerId, 'mock');
  assert.equal(allMockState.ttsConfig?.model, 'openai/gpt-4o-mini-tts');
  assert.equal(allMockState.ttsConfig?.voice, 'nova');

  // Kembali ke OpenRouter langsung memulihkan model lama
  const backToOpenRouter = appReducer(allMockState, {
    type: 'UPDATE_TTS_CONFIG',
    patch: { providerId: 'openrouter' },
  });
  assert.equal(backToOpenRouter.ttsConfig?.providerId, 'openrouter');
  assert.equal(backToOpenRouter.ttsConfig?.model, 'openai/gpt-4o-mini-tts');
});

test('AUDIT-D6: SET_LAST_AUDIT menyimpan hasil lama ke riwayat lengkap dengan video + tanggal', () => {
  const initial = buildDefaultState();
  const videos1 = [
    { title: 'Video Satu', summary: 'ringkasan satu', platform: 'youtube_shorts' as const, date: '2026-12-09' },
  ];
  const afterFirst = appReducer(initial, {
    type: 'SET_LAST_AUDIT',
    result: {
      agentId: 'compliance',
      model: 'mock-sim-v1',
      latencyMs: 1,
      output: { findings: [], perVideo: [], variationScore: 90 },
    },
    videos: videos1,
  });
  assert.equal(afterFirst.auditHistory?.length, 1);
  assert.equal(afterFirst.auditHistory?.[0].videos[0].title, 'Video Satu');
  assert.equal(afterFirst.auditHistory?.[0].videos[0].date, '2026-12-09');
  assert.ok(afterFirst.auditHistory?.[0].createdAt.startsWith('20'));

  const videos2 = [
    { title: 'Video Dua', summary: 'ringkasan dua', platform: 'youtube_shorts' as const, date: '2026-12-10' },
  ];
  const afterSecond = appReducer(afterFirst, {
    type: 'SET_LAST_AUDIT',
    result: {
      agentId: 'compliance',
      model: 'mock-sim-v1',
      latencyMs: 1,
      output: { findings: [], perVideo: [], variationScore: 80 },
    },
    videos: videos2,
  });
  // Hasil pertama TIDAK tertimpa tanpa jejak: masih ada di riwayat.
  assert.equal(afterSecond.auditHistory?.length, 2);
  assert.equal(afterSecond.auditHistory?.[0].videos[0].title, 'Video Dua');
  assert.equal(afterSecond.auditHistory?.[1].videos[0].title, 'Video Satu');
  assert.equal(afterSecond.lastAudit?.output, afterSecond.auditHistory?.[0].result.output);
});

test('elevenlabs hanya sah untuk TTS (ditolak untuk agent LLM) dan APPLY_ALL_MOCK_PRESET tetap mengatur TTS ke mock', () => {
  // ProviderIdSchema & AgentModelConfigSchema menolak elevenlabs
  assert.equal(ProviderIdSchema.safeParse('elevenlabs').success, false);
  const agentWithElevenLabs = AgentModelConfigSchema.safeParse({
    ...DEFAULT_MODEL_CONFIGS[0],
    providerId: 'elevenlabs',
  });
  assert.equal(agentWithElevenLabs.success, false);

  // TtsConfigSchema menerima elevenlabs
  const ttsParsed = TtsConfigSchema.safeParse({
    providerId: 'elevenlabs',
    model: 'eleven_v4',
    voice: 'zvwdXkM826FoslKWg6qW',
    format: 'mp3',
  });
  assert.equal(ttsParsed.success, true);

  // Preset Semua Mock tetap mengubah TTS menjadi mock walaupun sebelumnya elevenlabs
  const initial = buildDefaultState();
  const withElevenLabs = appReducer(initial, {
    type: 'UPDATE_TTS_CONFIG',
    patch: {
      providerId: 'elevenlabs',
      model: 'eleven_v4',
      voice: 'zvwdXkM826FoslKWg6qW',
      format: 'mp3',
    },
  });
  const allMockState = appReducer(withElevenLabs, { type: 'APPLY_ALL_MOCK_PRESET' });
  assert.equal(allMockState.ttsConfig?.providerId, 'mock');
  assert.equal(
    allMockState.modelConfigs.every((c) => c.providerId === 'mock'),
    true
  );
});


test('Batch A item 8: tambah & hapus blok pengetahuan; blok bawaan yang dihapus tidak bangkit lagi saat merge', () => {
  const initial = buildDefaultState();
  assert.equal(initial.knowledge.length, DEFAULT_KNOWLEDGE.length);

  const custom = {
    id: 'custom-1',
    group: 'qualityRules' as const,
    title: 'Aturan hook baru',
    content: 'Hook harus menyebut konflik di 3 detik pertama.',
    verifiedAt: '2026-12-11',
    certainty: 'house_rule' as const,
  };
  let state = appReducer(initial, { type: 'ADD_KNOWLEDGE_BLOCK', block: custom });
  assert.equal(state.knowledge.length, DEFAULT_KNOWLEDGE.length + 1);
  assert.ok(state.knowledge.some((b) => b.id === 'custom-1'));

  state = appReducer(state, { type: 'DELETE_KNOWLEDGE_BLOCK', id: 'custom-1' });
  assert.equal(state.knowledge.length, DEFAULT_KNOWLEDGE.length);
  assert.equal(state.knowledge.some((b) => b.id === 'custom-1'), false);

  // Hapus satu blok bawaan: masuk tombstone dan merge tidak menghidupkannya lagi.
  state = appReducer(state, { type: 'DELETE_KNOWLEDGE_BLOCK', id: 'yt_shorts' });
  assert.equal(state.knowledge.some((b) => b.id === 'yt_shorts'), false);
  assert.ok((state.deletedKnowledgeBlockIds ?? []).includes('yt_shorts'));
  const merged = mergeKnowledgeBlocks(
    state.knowledge,
    DEFAULT_KNOWLEDGE,
    state.deletedKnowledgeBlockIds ?? []
  );
  assert.equal(merged.some((b) => b.id === 'yt_shorts'), false);
  assert.equal(merged.length, DEFAULT_KNOWLEDGE.length - 1);

  // Blok bawaan lain tetap ditambahkan kembali oleh merge bila hilang tanpa tombstone.
  const withoutOne = state.knowledge.filter((b) => b.id !== 'tt_fyp');
  const merged2 = mergeKnowledgeBlocks(withoutOne, DEFAULT_KNOWLEDGE, []);
  assert.ok(merged2.some((b) => b.id === 'tt_fyp'));
});

test('PENYATUAN: SET_ALL_MODEL_CONFIGS menerapkan 3 state sekaligus dan snapshot undo memulihkan ketiganya', () => {
  const initial = buildDefaultState();
  const snapshot = {
    configs: initial.modelConfigs,
    ttsConfig: initial.ttsConfig!,
    productionModelConfigs: initial.productionModelConfigs!,
  };
  const applied = appReducer(initial, {
    type: 'SET_ALL_MODEL_CONFIGS',
    configs: initial.modelConfigs.map((c) => ({ ...c, providerId: 'mock' as const, model: 'mock-sim-v1' })),
    ttsConfig: { ...snapshot.ttsConfig, providerId: 'mock' as const },
    productionModelConfigs: snapshot.productionModelConfigs.map((c) => ({ ...c, providerId: 'mock' as const })),
  });
  assert.ok(applied.modelConfigs.every((c) => c.providerId === 'mock'));
  assert.equal(applied.ttsConfig?.providerId, 'mock');
  assert.ok(applied.productionModelConfigs?.every((c) => c.providerId === 'mock'));
  const undone = appReducer(applied, {
    type: 'SET_ALL_MODEL_CONFIGS',
    configs: snapshot.configs,
    ttsConfig: snapshot.ttsConfig,
    productionModelConfigs: snapshot.productionModelConfigs,
  });
  assert.deepEqual(undone.modelConfigs, snapshot.configs);
  assert.deepEqual(undone.ttsConfig, snapshot.ttsConfig);
  assert.deepEqual(undone.productionModelConfigs, snapshot.productionModelConfigs);
});
