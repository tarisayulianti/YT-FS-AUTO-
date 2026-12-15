import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMockProductionPlan,
  directorShotPromptProblems,
  StrictProductionPlanSchema,
  validateProductionPlanPrompts,
  type ActorProfile,
  type ProductionPlan,
} from './production';
import { AGENTS } from './agentRegistry';
import {
  buildElevenLabsAudioRequest,
  buildElevenLabsClipAudioRequest,
  buildElevenLabsDialogueBatchRequests,
} from './elevenLabsAudioRequest';
import { DEFAULT_TTS_CONFIG } from './defaults';
import { callElevenLabsDialogue, elevenLabsDialogueText } from '../server/providers/elevenlabs';

const ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  voiceId: 'voiceRaka123',
  referencePhotos: [{ assetId: 'actor-raka-primary', role: 'primary', angle: 'front' }],
  consentConfirmed: true,
};

const KEYFRAME_ID =
  'Vertikal 9:16, Raka wajah konsisten persis dari foto referensi utama, kostum tetap kaos hitam dan jaket denim, ekspresi kecewa menahan tangis, duduk menatap layar ponsel di kafe kecil malam hari, kamera medium close-up, cahaya lampu kafe hangat dari samping, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah.';
const I2V_ID =
  'Image-to-video vertikal 9:16: wajah konsisten dari foto referensi utama dan wajah tidak berubah, kostum tetap kaos hitam, gerakan duduk menatap layar ponsel sambil menghela napas lalu menunduk, ekspresi kecewa berubah halus, kamera dorong masuk perlahan, cahaya tetap, tanpa tangan cacat, tanpa teks acak.';
const KEYFRAME_EN =
  'Vertical 9:16, same face as the reference photo with consistent face, same wardrobe black shirt and denim jacket, disappointed expression holding back tears, sitting looking at a phone in a small cafe at night, medium close-up camera, warm lamp light from the side, no deformed hands, no random text, unchanged face.';
const I2V_EN =
  'Image-to-video vertical 9:16: identical face from the reference image, unchanged face, same outfit black shirt, movement sitting looking at a phone screen while sighing and looking down, sad expression changing slowly, camera push in slowly, steady light, no deformed hands, no random text.';

function makePlan(keyframePrompt: string, imageToVideoPrompt: string): ProductionPlan {
  return {
    title: 'Chat Terakhir',
    genre: 'drama percintaan',
    aspectRatio: '9:16',
    targetDurationSec: 15,
    actors: [structuredClone(ACTOR)],
    shots: [1, 2, 3].map((shotNo) => ({
      shotNo,
      actorIds: ['raka'],
      referencePhotos: [{ actorId: 'raka', assetId: 'actor-raka-primary', role: 'primary' as const }],
      location: 'Kafe kecil malam hari',
      emotion: 'kecewa, menahan tangis',
      action: 'Duduk menatap layar ponsel',
      camera: 'medium close-up vertikal 9:16',
      keyframePrompt,
      imageToVideoPrompt,
      dialogue: [{ actorId: 'raka', text: 'Kenapa cuma dibaca?', emotion: 'kecewa, menahan tangis' }],
      soundEffects: ['notifikasi ponsel pelan'],
      musicDirection: 'piano lembut melankolis',
      subtitleText: 'Kenapa cuma dibaca?',
      transition: 'cut' as const,
      durationSec: 5,
    })),
    editor: { engine: 'ffmpeg', subtitleStyle: 'putih tebal', pacing: 'mengikuti dialog' },
    audio: { provider: 'elevenlabs', dialogue: true, soundEffects: true, music: true, wordTimestamps: true },
  };
}

test('Prioritas 2: prompt generik pendek ditolak skema strict + gerbang prompt', () => {
  const generic = makePlan('wanita sedih di kafe', 'dia bergerak pelan');
  assert.equal(StrictProductionPlanSchema.safeParse(generic).success, false);
  const check = validateProductionPlanPrompts({ productionPlan: generic });
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.match(check.reason, /wajah konsisten dari foto referensi/);
    assert.match(check.reason, /kostum/);
    assert.match(check.reason, /kamera/);
  }
  assert.ok(directorShotPromptProblems(generic.shots[0]).length >= 3);
});

test('Prioritas 2: prompt lengkap Indonesia dan Inggris lolos (beda bahasa tidak ditolak)', () => {
  for (const [keyframe, i2v] of [
    [KEYFRAME_ID, I2V_ID],
    [KEYFRAME_EN, I2V_EN],
  ] as const) {
    const plan = makePlan(keyframe, i2v);
    assert.deepEqual(directorShotPromptProblems(plan.shots[0]), []);
    assert.equal(validateProductionPlanPrompts({ productionPlan: plan }).ok, true);
    assert.equal(StrictProductionPlanSchema.safeParse(plan).success, true);
  }
});

test('Prioritas 2: template wajib + contoh drama ada di prompt Sutradara', () => {
  const visual = AGENTS.visual;
  const tasks = visual.tasks.join('\n');
  assert.match(tasks, /TEMPLATE WAJIB keyframePrompt/);
  assert.match(tasks, /TEMPLATE WAJIB imageToVideoPrompt/);
  for (const element of [
    'wajah konsisten persis dari foto referensi utama',
    'kostum tetap',
    'emosi',
    'aksi',
    'lokasi',
    'kamera',
    'cahaya',
    'tanpa tangan cacat',
    'tanpa teks acak',
    'wajah tidak berubah',
    'referencePhotos',
  ]) {
    assert.ok(tasks.includes(element), `template kehilangan: ${element}`);
  }
  assert.ok(visual.examples?.some((e) => e.includes('BAGUS (drama percintaan)')));
  assert.ok(visual.examples?.some((e) => e.includes('wanita sedih di kafe')));
});

test('Prioritas 2: referensi foto utama per shot wajib dan harus milik aktor shot', () => {
  const plan = makePlan(KEYFRAME_ID, I2V_ID);
  for (const shot of plan.shots) {
    assert.deepEqual(shot.referencePhotos, [
      { actorId: 'raka', assetId: 'actor-raka-primary', role: 'primary' },
    ]);
  }
  const missing = structuredClone(plan);
  delete missing.shots[0].referencePhotos;
  assert.equal(StrictProductionPlanSchema.safeParse(missing).success, false);
  assert.equal(validateProductionPlanPrompts({ productionPlan: missing }).ok, false);

  const wrongAsset = structuredClone(plan);
  wrongAsset.shots[1].referencePhotos = [
    { actorId: 'raka', assetId: 'foto-orang-lain', role: 'primary' },
  ];
  assert.equal(StrictProductionPlanSchema.safeParse(wrongAsset).success, false);

  // Tanpa base64: referensi hanya actorId + assetId + role.
  assert.equal(JSON.stringify(plan.shots[0].referencePhotos).includes('base64'), false);
  assert.deepEqual(Object.keys(plan.shots[0].referencePhotos![0]).sort(), ['actorId', 'assetId', 'role']);
});

test('Prioritas 2: mock rencana produksi lolos template baru, berlabel simulasi, referensi per shot ada', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], {
    script: {
      script: [
        { section: 'Hook', durationSec: 4, narration: 'Katanya cuma teman, tapi chat dia dibalas tengah malam?', onScreenText: 'Cuma Teman?' },
        { section: 'Isi', durationSec: 34, narration: 'Kalau cuma curhat, kenapa chatnya kamu hapus sebelum aku lihat? Karena dia mantanku, aku takut kamu salah paham.', onScreenText: 'Chat Dihapus' },
        { section: 'Cliffhanger', durationSec: 7, narration: 'Tunggu, kenapa dia baru saja kirim pesan makasih semalam?', onScreenText: 'Pesan Masuk' },
      ],
      estimatedDurationSec: 45,
    },
  });
  assert.equal(StrictProductionPlanSchema.safeParse(mockPlan).success, true);
  assert.equal(validateProductionPlanPrompts({ productionPlan: mockPlan }).ok, true);
  for (const shot of mockPlan.shots) {
    assert.ok(shot.keyframePrompt.includes('[SIMULASI MOCK]'), shot.keyframePrompt);
    assert.ok(shot.imageToVideoPrompt.includes('[SIMULASI MOCK]'), shot.imageToVideoPrompt);
    assert.deepEqual(shot.referencePhotos, [
      { actorId: 'raka', assetId: 'actor-raka-primary', role: 'primary' },
    ]);
  }
});

const DIALOGUE_CONFIG = {
  slotId: 'elevenlabs_dialogue' as const,
  providerId: 'elevenlabs' as const,
  model: 'model-dialog-user',
  fallbackModel: '',
};

test('Prioritas 2: emosi dialog sampai request ElevenLabs (rencana, batch klip, klip tunggal)', () => {
  const plan = makePlan(KEYFRAME_ID, I2V_ID);
  const fromPlan = buildElevenLabsAudioRequest({
    plan,
    kind: 'dialogue',
    audioConfig: DIALOGUE_CONFIG,
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(fromPlan.ok, true);
  if (fromPlan.ok && fromPlan.request.kind === 'dialogue') {
    assert.equal(fromPlan.request.lines.length, 3);
    assert.ok(fromPlan.request.lines.every((l) => l.emotion === 'kecewa, menahan tangis'));
    assert.ok(fromPlan.request.lines.every((l) => l.text === 'Kenapa cuma dibaca?'));
  }

  const batch = buildElevenLabsDialogueBatchRequests({
    clips: [{ clipId: 'c1', text: 'Kenapa cuma dibaca?', voiceId: 'voiceRaka123', emotion: 'kecewa, menahan tangis' }],
    audioConfig: DIALOGUE_CONFIG,
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(batch.ok, true);
  if (batch.ok && batch.batches[0].request.kind === 'dialogue') {
    assert.equal(batch.batches[0].request.lines[0].emotion, 'kecewa, menahan tangis');
  }

  const clip = buildElevenLabsClipAudioRequest({
    kind: 'dialogue',
    text: 'Kenapa cuma dibaca?',
    voiceId: 'voiceRaka123',
    emotion: 'kecewa, menahan tangis',
    durationSec: 4,
    audioConfig: DIALOGUE_CONFIG,
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(clip.ok, true);
  if (clip.ok && clip.request.kind === 'dialogue') {
    assert.equal(clip.request.lines[0].emotion, 'kecewa, menahan tangis');
  }
});

test('Prioritas 2: server menyematkan emosi sebagai audio tag, dialog terucap tidak berubah', async () => {
  assert.equal(
    elevenLabsDialogueText('Kenapa cuma dibaca?', 'kecewa, menahan tangis'),
    '[kecewa, menahan tangis] Kenapa cuma dibaca?'
  );
  assert.equal(elevenLabsDialogueText('Halo.', undefined), 'Halo.');
  assert.equal(elevenLabsDialogueText('Halo.', '[jahat]\nbaru'), '[jahat baru] Halo.');

  const prevKey = process.env.ELEVENLABS_API_KEY;
  process.env.ELEVENLABS_API_KEY = 'test-key-bukan-nyata';
  try {
    const bodies: Array<{ inputs: Array<{ text: string; voice_id: string }> }> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ audio_base64: Buffer.from([1, 2, 3]).toString('base64'), alignment: { characters: ['K'] } });
    };
    await callElevenLabsDialogue(
      [{ text: 'Kenapa cuma dibaca?', voiceId: 'voiceRaka123', emotion: 'kecewa, menahan tangis' }],
      'model-dialog-user',
      undefined,
      mockFetch
    );
    assert.deepEqual(bodies[0].inputs, [
      { text: '[kecewa, menahan tangis] Kenapa cuma dibaca?', voice_id: 'voiceRaka123' },
    ]);
  } finally {
    if (prevKey === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = prevKey;
  }
});
