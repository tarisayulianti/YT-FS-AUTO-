import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultProductionModelConfigs,
  DEFAULT_TTS_CONFIG,
  mergeProductionModelConfigs,
  productionConfigsForPreset,
} from './defaults';
import {
  buildElevenLabsAudioRequest,
  buildElevenLabsClipAudioRequest,
  resolveElevenLabsAudioConfig,
} from './elevenLabsAudioRequest';
import { syncEdlAfterGeneratedAudioDuration, type EdlClip, type EdlProject } from './edl';
import { ProductionModelConfigSchema } from './schemas';
import type { ProductionPlan } from './production';
import { appReducer, buildDefaultState, extractPersistedSnapshot } from '../src/state/store';
import { exportAll, importAll } from '../src/state/persistence';
import { callElevenLabsAudioWithFallback } from '../server/providers/elevenlabs';
import { ProviderCallError } from '../server/providers/types';

const AUDIO_SLOTS = ['elevenlabs_dialogue', 'elevenlabs_sfx', 'elevenlabs_music'] as const;

test('Prioritas 3: slot ElevenLabs terpisah dialog/SFX/musik, masing-masing provider+model+cadangan', () => {
  const defaults = createDefaultProductionModelConfigs();
  assert.deepEqual(
    defaults.map((c) => c.slotId),
    ['keyframe', 'image_to_video', ...AUDIO_SLOTS]
  );
  for (const slotId of AUDIO_SLOTS) {
    const slot = defaults.find((c) => c.slotId === slotId)!;
    assert.equal(slot.providerId, 'elevenlabs');
    assert.ok(slot.model.length > 0, `${slotId} model saran terlihat`);
    assert.equal(slot.fallbackModel, '');
    assert.equal(ProductionModelConfigSchema.safeParse(slot).success, true);
  }
  // Tiap jenis resolve ke slotnya sendiri, bukan satu slot bersama.
  const custom = mergeProductionModelConfigs([
    { slotId: 'elevenlabs_dialogue', providerId: 'elevenlabs', model: 'model-dialog', fallbackModel: 'cad-dialog' },
    { slotId: 'elevenlabs_sfx', providerId: 'mock', model: 'model-sfx', fallbackModel: 'cad-sfx' },
    { slotId: 'elevenlabs_music', providerId: 'elevenlabs', model: 'model-musik', fallbackModel: 'cad-musik' },
  ]);
  assert.equal(resolveElevenLabsAudioConfig(custom, 'dialogue').model, 'model-dialog');
  assert.equal(resolveElevenLabsAudioConfig(custom, 'sound_effect').model, 'model-sfx');
  assert.equal(resolveElevenLabsAudioConfig(custom, 'sound_effect').providerId, 'mock');
  assert.equal(resolveElevenLabsAudioConfig(custom, 'music').fallbackModel, 'cad-musik');
});

test('Prioritas 3: migrasi slot lama elevenlabs_audio disalin ke tiga slot baru, tidak hilang', () => {
  // Skema tetap menerima file/konfigurasi lama agar bisa dimigrasi, bukan ditolak.
  assert.equal(
    ProductionModelConfigSchema.safeParse({
      slotId: 'elevenlabs_audio',
      providerId: 'elevenlabs',
      model: 'model-lama-user',
      fallbackModel: 'cadangan-lama-user',
    }).success,
    true
  );
  const migrated = mergeProductionModelConfigs([
    { slotId: 'elevenlabs_audio', providerId: 'mock', model: 'model-lama-user', fallbackModel: 'cadangan-lama-user' },
    { slotId: 'keyframe', providerId: 'gemini', model: 'gambar-user', fallbackModel: '' },
  ]);
  assert.deepEqual(
    migrated.map((c) => c.slotId),
    ['keyframe', 'image_to_video', ...AUDIO_SLOTS]
  );
  for (const slotId of AUDIO_SLOTS) {
    const slot = migrated.find((c) => c.slotId === slotId)!;
    assert.equal(slot.providerId, 'mock', `${slotId} provider lama dipertahankan`);
    assert.equal(slot.model, 'model-lama-user');
    assert.equal(slot.fallbackModel, 'cadangan-lama-user');
  }
  assert.equal(migrated[0].model, 'gambar-user');

  // Slot baru yang sudah eksplisit menang atas slot lama; slot lama hanya mengisi yang belum ada.
  const mixed = mergeProductionModelConfigs([
    { slotId: 'elevenlabs_audio', providerId: 'elevenlabs', model: 'model-lama', fallbackModel: '' },
    { slotId: 'elevenlabs_music', providerId: 'elevenlabs', model: 'model-musik-baru', fallbackModel: '' },
  ]);
  assert.equal(mixed.find((c) => c.slotId === 'elevenlabs_music')?.model, 'model-musik-baru');
  assert.equal(mixed.find((c) => c.slotId === 'elevenlabs_dialogue')?.model, 'model-lama');
  assert.equal(mixed.find((c) => c.slotId === 'elevenlabs_sfx')?.model, 'model-lama');

  // Resolve langsung dari konfigurasi lama (belum termigrasi) juga jujur memakai nilai lama.
  assert.equal(
    resolveElevenLabsAudioConfig(
      [{ slotId: 'elevenlabs_audio', providerId: 'elevenlabs', model: 'model-lama', fallbackModel: '' }],
      'music'
    ).model,
    'model-lama'
  );
});

test('Prioritas 3: tiga slot audio ikut preset + ekspor/impor', () => {
  const openRouter = productionConfigsForPreset(undefined, 'all_openrouter');
  for (const slotId of AUDIO_SLOTS) {
    assert.equal(openRouter.find((c) => c.slotId === slotId)?.providerId, 'elevenlabs');
  }
  const mock = productionConfigsForPreset(undefined, 'all_mock');
  assert.ok(mock.every((c) => c.providerId === 'mock'));
  const gemini = productionConfigsForPreset(
    [{ slotId: 'elevenlabs_sfx', providerId: 'elevenlabs', model: 'sfx-user', fallbackModel: 'cad-sfx' }],
    'all_gemini'
  );
  assert.equal(gemini.find((c) => c.slotId === 'elevenlabs_sfx')?.model, 'sfx-user');

  let state = buildDefaultState();
  for (const [slotId, model] of [
    ['elevenlabs_dialogue', 'dialog-user'],
    ['elevenlabs_sfx', 'sfx-user'],
    ['elevenlabs_music', 'musik-user'],
  ] as const) {
    state = appReducer(state, {
      type: 'UPDATE_PRODUCTION_MODEL_CONFIG',
      slotId,
      patch: { model, fallbackModel: `cad-${model}` },
    });
  }
  const exported = exportAll(extractPersistedSnapshot(state));
  const imported = importAll(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  if (imported.ok) {
    const restored = appReducer(buildDefaultState(), { type: 'IMPORT_ALL', file: imported.file });
    for (const slotId of AUDIO_SLOTS) {
      const slot = restored.productionModelConfigs?.find((c) => c.slotId === slotId);
      assert.ok(slot?.model.endsWith('-user'), `${slotId} model ikut impor`);
      assert.ok(slot?.fallbackModel.startsWith('cad-'), `${slotId} cadangan ikut impor`);
    }
  }

  // Impor file lama berisi slot tunggal: termigrasi ke tiga slot, nilai user utuh.
  const legacyExport = {
    ...exported,
    productionModelConfigs: [
      { slotId: 'elevenlabs_audio', providerId: 'elevenlabs', model: 'model-lama-user', fallbackModel: 'cad-lama' },
    ],
  };
  const legacyImported = importAll(JSON.stringify(legacyExport));
  assert.equal(legacyImported.ok, true);
  if (legacyImported.ok) {
    const restored = appReducer(buildDefaultState(), { type: 'IMPORT_ALL', file: legacyImported.file });
    for (const slotId of AUDIO_SLOTS) {
      assert.equal(
        restored.productionModelConfigs?.find((c) => c.slotId === slotId)?.model,
        'model-lama-user'
      );
    }
  }
});

function makePlan(): ProductionPlan {
  return {
    title: 'Chat Terakhir',
    genre: 'percintaan',
    aspectRatio: '9:16',
    targetDurationSec: 10,
    actors: [
      {
        id: 'aktor-1',
        characterName: 'Yonk',
        appearance: 'pria Indonesia',
        wardrobe: 'kaos hitam',
        voiceId: 'voiceAktor123',
        referencePhotos: [{ assetId: 'foto-1', role: 'primary' as const }],
        consentConfirmed: true as const,
      },
    ],
    shots: [
      {
        shotNo: 1,
        actorIds: ['aktor-1'],
        location: 'Kafe',
        emotion: 'gugup',
        action: 'menatap ponsel',
        camera: 'close-up',
        keyframePrompt: 'pria di kafe',
        imageToVideoPrompt: 'kamera mendekat',
        dialogue: [{ actorId: 'aktor-1', text: 'Halo.', emotion: 'pelan' }],
        soundEffects: ['notifikasi ponsel'],
        musicDirection: 'piano lembut',
        subtitleText: 'Halo.',
        transition: 'cut' as const,
        durationSec: 10,
      },
    ],
    editor: { engine: 'ffmpeg', subtitleStyle: 'besar', pacing: 'cepat' },
    audio: { provider: 'elevenlabs', dialogue: true, soundEffects: true, music: true, wordTimestamps: true },
  };
}

test('Prioritas 3: request per jenis memakai slotnya + fallback jujur saat model utama kosong', () => {
  const configs = mergeProductionModelConfigs([
    { slotId: 'elevenlabs_dialogue', providerId: 'elevenlabs', model: 'model-dialog', fallbackModel: 'cad-dialog' },
    { slotId: 'elevenlabs_sfx', providerId: 'elevenlabs', model: '', fallbackModel: 'cad-sfx' },
    { slotId: 'elevenlabs_music', providerId: 'mock', model: 'model-musik', fallbackModel: '' },
  ]);
  const plan = makePlan();

  const dialogue = buildElevenLabsAudioRequest({
    plan,
    kind: 'dialogue',
    audioConfig: resolveElevenLabsAudioConfig(configs, 'dialogue'),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(dialogue.ok, true);
  if (dialogue.ok) {
    assert.equal(dialogue.request.model, 'model-dialog');
    assert.equal(dialogue.request.fallbackModel, 'cad-dialog');
    assert.equal(dialogue.fallbackModel, 'cad-dialog');
  }

  // Model utama SFX kosong -> cadangan dipakai dan ditandai, bukan default diam-diam.
  const sfx = buildElevenLabsClipAudioRequest({
    kind: 'sound_effect',
    text: 'notifikasi ponsel',
    durationSec: 3,
    audioConfig: resolveElevenLabsAudioConfig(configs, 'sound_effect'),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(sfx.ok, true);
  if (sfx.ok) {
    assert.equal(sfx.request.model, 'cad-sfx');
    assert.equal(sfx.model, 'cad-sfx');
    assert.equal(sfx.usedFallbackForEmptyModel, true);
    assert.equal(sfx.request.fallbackModel, undefined);
  }

  // Slot musik mock memblokir musik saja, menyebut slot musik (bukan slot bersama).
  const music = buildElevenLabsAudioRequest({
    plan,
    kind: 'music',
    audioConfig: resolveElevenLabsAudioConfig(configs, 'music'),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(music.ok, false);
  if (!music.ok) assert.match(music.error, /Musik ElevenLabs/);

  // Utama + cadangan kosong -> blokir jujur menyebut slotnya.
  const empty = buildElevenLabsClipAudioRequest({
    kind: 'music',
    text: 'piano',
    durationSec: 10,
    audioConfig: { slotId: 'elevenlabs_music', providerId: 'elevenlabs', model: '', fallbackModel: '' },
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /Musik ElevenLabs/);
});

test('Prioritas 3: fallback server sekali hanya untuk error retryable, model terpakai dilaporkan', async () => {
  const tried: string[] = [];
  const ok = await callElevenLabsAudioWithFallback('model-utama', 'model-cadangan', async (model) => {
    tried.push(model ?? '');
    if (model === 'model-utama') {
      throw new ProviderCallError('provider_error', 502, 'gangguan', true, { errorKind: 'upstream_internal_error' });
    }
    return { audioBase64: 'AA==' };
  });
  assert.deepEqual(tried, ['model-utama', 'model-cadangan']);
  assert.equal(ok.modelUsed, 'model-cadangan');
  assert.equal(ok.usedFallbackModel, true);

  // Auth/invalid tidak dicoba ke cadangan (pola retry agent existing).
  const triedAuth: string[] = [];
  await assert.rejects(
    () =>
      callElevenLabsAudioWithFallback('model-utama', 'model-cadangan', async (model) => {
        triedAuth.push(model ?? '');
        throw new ProviderCallError('provider_error', 502, 'auth', false, { errorKind: 'authentication_error' });
      }),
    /auth/
  );
  assert.deepEqual(triedAuth, ['model-utama']);

  // Tanpa cadangan / cadangan sama: satu percobaan saja.
  const triedOnce: string[] = [];
  await assert.rejects(() =>
    callElevenLabsAudioWithFallback('model-utama', 'model-utama', async (model) => {
      triedOnce.push(model ?? '');
      throw new ProviderCallError('provider_error', 502, 'gangguan', true);
    })
  );
  assert.deepEqual(triedOnce, ['model-utama']);
});

function clip(partial: Partial<EdlClip> & Pick<EdlClip, 'id' | 'track' | 'startSec' | 'durationSec'>): EdlClip {
  return {
    layer: 0,
    sourceType: partial.track === 'text' || partial.track === 'voice' ? 'text' : 'asset',
    ...(partial.track === 'text' ? { text: 'Halo.', textPosition: 'bottom' as const } : {}),
    ...(partial.track === 'voice' ? { text: 'Halo.' } : {}),
    ...(partial.track !== 'text' && partial.track !== 'voice' ? { assetSource: 'aset' } : {}),
    ...partial,
  } as EdlClip;
}

function makeEdl(): EdlProject {
  return {
    projectId: 'edl-p3',
    title: 'P3',
    targetPlatform: 'youtube_shorts',
    totalDurationSec: 10,
    voiceTrack: { direction: '' },
    knowledgeRefs: [],
    modelRefs: [],
    updatedAt: new Date().toISOString(),
    clips: [
      clip({ id: 'video1', track: 'video', startSec: 0, durationSec: 5, productionShotNo: 1 }),
      clip({
        id: 'dialog1', track: 'voice', startSec: 0, durationSec: 5, productionShotNo: 1, audioKind: 'dialogue',
        sentenceTimestamps: [{ sentence: 'Halo.', startSec: 0, endSec: 5, durationSec: 5, isEstimated: true }],
        sentenceTimestampEstimated: true,
      }),
      clip({ id: 'sub1', track: 'text', startSec: 0, durationSec: 5, productionShotNo: 1 }),
      clip({ id: 'sfx1', track: 'sfx', startSec: 0, durationSec: 5, productionShotNo: 1, audioKind: 'sound_effect' }),
      clip({ id: 'video2', track: 'video', startSec: 5, durationSec: 5, productionShotNo: 2 }),
      clip({
        id: 'dialog2', track: 'voice', startSec: 5, durationSec: 5, productionShotNo: 2, audioKind: 'dialogue',
        sentenceTimestamps: [{ sentence: 'Halo.', startSec: 5, endSec: 10, durationSec: 5, isEstimated: true }],
        sentenceTimestampEstimated: true,
      }),
      clip({ id: 'sub2', track: 'text', startSec: 5, durationSec: 5, productionShotNo: 2 }),
      clip({ id: 'sfx2', track: 'sfx', startSec: 5, durationSec: 5, productionShotNo: 2, audioKind: 'sound_effect' }),
      clip({ id: 'music', track: 'music', startSec: 0, durationSec: 10, audioKind: 'music' }),
    ],
  };
}

const byId = (edl: EdlProject, id: string) => edl.clips.find((c) => c.id === id)!;

test('Prioritas 3: durasi dialog nyata menggeser timeline, visual/subtitle adegan memanjang, timestamp konsisten', () => {
  const alignment = [{ sentence: 'Halo.', startSec: 0, endSec: 6.8, durationSec: 6.8, isEstimated: false }];
  const { edl, deltaSec, notes } = syncEdlAfterGeneratedAudioDuration(makeEdl(), 'dialog1', 7, {
    sentenceTimestamps: alignment,
  });
  assert.equal(deltaSec, 2);
  assert.equal(byId(edl, 'dialog1').durationSec, 7);
  assert.equal(byId(edl, 'dialog1').ttsMeasuredDurationSec, 7);
  assert.deepEqual(byId(edl, 'dialog1').sentenceTimestamps, alignment);
  assert.equal(byId(edl, 'dialog1').sentenceTimestampEstimated, false);
  // Adegan 1 visual + subtitle memanjang mengikuti dialog.
  assert.equal(byId(edl, 'video1').durationSec, 7);
  assert.equal(byId(edl, 'sub1').durationSec, 7);
  // SFX/musik overlay yang belum ter-generate ikut menyesuaikan rencana.
  assert.equal(byId(edl, 'sfx1').durationSec, 7);
  assert.equal(byId(edl, 'music').durationSec, 12);
  assert.equal(notes.length, 0);

  // Overlay yang SUDAH punya aset tidak dipanjangkan melebihi audionya; dicatat.
  const withAssets = makeEdl();
  withAssets.clips = withAssets.clips.map((c) =>
    c.id === 'music' || c.id === 'sfx1' ? { ...c, assetId: `aset-${c.id}` } : c
  );
  const kept = syncEdlAfterGeneratedAudioDuration(withAssets, 'dialog1', 7);
  assert.equal(byId(kept.edl, 'sfx1').durationSec, 5);
  assert.equal(byId(kept.edl, 'music').durationSec, 10);
  assert.ok(kept.notes.length >= 2);
  // Semua klip sesudah dialog bergeser +2, timestamp dialog berikutnya ikut.
  for (const id of ['video2', 'dialog2', 'sub2', 'sfx2']) assert.equal(byId(edl, id).startSec, 7, id);
  assert.equal(byId(edl, 'dialog2').sentenceTimestamps?.[0].startSec, 7);
  assert.equal(byId(edl, 'dialog2').sentenceTimestamps?.[0].endSec, 12);
  assert.equal(edl.totalDurationSec, 12);

  // Dialog lebih pendek menarik timeline lebih awal.
  const shorter = syncEdlAfterGeneratedAudioDuration(makeEdl(), 'dialog1', 3);
  assert.equal(shorter.deltaSec, -2);
  assert.equal(byId(shorter.edl, 'dialog2').startSec, 3);
  assert.equal(byId(shorter.edl, 'video1').durationSec, 3);
  assert.equal(shorter.edl.totalDurationSec, 8);
  // Tanpa alignment: timestamp estimasi dihitung ulang dalam durasi nyata.
  assert.equal(byId(shorter.edl, 'dialog1').sentenceTimestamps?.[0].endSec, 3);
  assert.equal(byId(shorter.edl, 'dialog1').sentenceTimestampEstimated, true);
});

test('Prioritas 3: SFX/musik menyesuaikan durasi sendiri tanpa menggeser klip lain; durasi tak terukur tidak menggeser diam-diam', () => {
  const sfx = syncEdlAfterGeneratedAudioDuration(makeEdl(), 'sfx1', 2);
  assert.equal(byId(sfx.edl, 'sfx1').durationSec, 2);
  assert.equal(byId(sfx.edl, 'dialog2').startSec, 5);
  assert.equal(sfx.edl.totalDurationSec, 10);

  const music = syncEdlAfterGeneratedAudioDuration(makeEdl(), 'music', 8);
  assert.equal(byId(music.edl, 'music').durationSec, 8);
  assert.equal(byId(music.edl, 'dialog2').startSec, 5);
  assert.equal(music.edl.totalDurationSec, 10);
  assert.ok(music.notes.some((n) => /musik/i.test(n)));

  for (const bad of [null, 0, Number.NaN]) {
    const unchanged = syncEdlAfterGeneratedAudioDuration(makeEdl(), 'dialog1', bad);
    assert.equal(unchanged.deltaSec, 0);
    assert.equal(byId(unchanged.edl, 'dialog1').durationSec, 5);
    assert.equal(byId(unchanged.edl, 'dialog2').startSec, 5);
    assert.ok(unchanged.notes.some((n) => /tidak terukur|tidak diubah/i.test(n)));
  }
});
