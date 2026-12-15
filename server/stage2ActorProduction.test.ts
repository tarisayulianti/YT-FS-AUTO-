import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLE_INPUTS, SAMPLE_PROFILE_FOR_TEST, scriptwriterIn, visualIn } from '../shared/agentInputs';
import type { VisualOutput } from '../shared/agentSchemas';
import { importHistoryToEdl } from '../shared/edl';
import {
  buildElevenLabsClipAudioRequest,
  sentenceTimestampsFromElevenLabsAlignment,
} from '../shared/elevenLabsAudioRequest';
import {
  buildMockDramaScript,
  buildMockProductionPlan,
  summarizeActorsForScriptwriter,
  validateProductionPlanForActors,
  type ActorProfile,
  type ActorReferencePhotoPayload,
} from '../shared/production';
import type { AgentResult, HistoryEntry } from '../shared/schemas';
import { extractSubtitleCuesFromEdl } from '../shared/subtitles';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import { loadActorReferencePhotoPayloads } from '../src/state/actorReferencePhotos';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';
import { runAgent } from './agentRunner';
import { resetAuthStateForTests } from './auth';
import { buildMockOrchestratorForInput, buildMockComplianceForInput, buildMockPackaging, FIXTURES } from './providers/mockFixtures';
import type { LLMProvider, LLMRequest } from './providers/types';
import { validateInput, validateOutput } from './validation';

const ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  voiceId: 'voice-raka-1',
  referencePhotos: [{ assetId: 'foto-raka-utama', role: 'primary', angle: 'front' }],
  consentConfirmed: true,
};

// Prioritas 1: Penulis beraktor menghasilkan dialog drama, bukan fixture narasi.
const DRAMA_SCRIPT = buildMockDramaScript(summarizeActorsForScriptwriter([ACTOR]));

function pngPayload(extraBytes = 64): ActorReferencePhotoPayload {
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(extraBytes, 7),
  ]);
  return {
    actorId: ACTOR.id,
    assetId: 'foto-raka-utama',
    role: 'primary',
    angle: 'front',
    mimeType: 'image/png',
    sizeBytes: bytes.length,
    data: bytes.toString('base64'),
  };
}

function visualInput(overrides: Record<string, unknown> = {}) {
  return {
    script: SAMPLE_INPUTS.visual.script,
    targetPlatform: 'youtube_shorts' as const,
    actors: [ACTOR],
    actorReferencePhotos: [pngPayload()],
    ...overrides,
  };
}

function visualConfig(providerId: 'mock' | 'gemini') {
  return {
    ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'visual')!,
    providerId,
    model: providerId === 'mock' ? 'mock-sim-v1' : 'gemini-4-hydrogen',
    fallbackModels: [],
    useSearch: false,
  };
}

function fakeProvider(
  id: LLMProvider['id'],
  image: boolean,
  generate: LLMProvider['generate']
): LLMProvider {
  return {
    id,
    name: id,
    capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image },
    isAvailable: () => true,
    isTested: () => true,
    statusNote: () => 'ok',
    generate,
    testConnection: async () => ({ latencyMs: 1, message: 'ok' }),
  };
}

const visualWithPlan = (
  script: typeof SAMPLE_INPUTS.visual.script = SAMPLE_INPUTS.visual.script
): VisualOutput => ({
  ...(FIXTURES.visual as VisualOutput),
  shotList: script.script.map((section, index) => ({
    ...(FIXTURES.visual as VisualOutput).shotList[
      index % (FIXTURES.visual as VisualOutput).shotList.length
    ],
    no: index + 1,
    durationSec: section.durationSec,
  })),
  productionPlan: buildMockProductionPlan([ACTOR], {
    script,
    shotList: (FIXTURES.visual as VisualOutput).shotList,
  }),
});

test('Tahap 2 skema visual: aktor wajib foto utama terdaftar, maks 4 aktor', () => {
  assert.equal(visualIn.safeParse(visualInput()).success, true);
  // Tanpa foto sama sekali -> ditolak
  assert.equal(
    visualIn.safeParse(visualInput({ actorReferencePhotos: undefined })).success,
    false
  );
  // Foto bukan milik aktor / assetId asing -> ditolak
  assert.equal(
    visualIn.safeParse(
      visualInput({ actorReferencePhotos: [{ ...pngPayload(), assetId: 'foto-asing' }] })
    ).success,
    false
  );
  // 5 aktor -> ditolak
  const five = Array.from({ length: 5 }, (_, i) => ({
    ...ACTOR,
    id: `aktor-${i}`,
    referencePhotos: [{ assetId: `foto-${i}`, role: 'primary' as const }],
  }));
  assert.equal(visualIn.safeParse(visualInput({ actors: five })).success, false);
  // Foto tanpa aktor -> ditolak
  assert.equal(
    visualIn.safeParse(visualInput({ actors: undefined })).success,
    false
  );
});

test('Tahap 2 server: magic bytes foto divalidasi, base64 besar tidak kena batas teks', () => {
  // PNG valid berukuran >20rb karakter base64 tetap lolos validateInput
  const big = pngPayload(30_000);
  assert.ok(big.data.length > 20_000);
  assert.doesNotThrow(() =>
    validateInput('visual', 'default', visualInput({ actorReferencePhotos: [big] }))
  );
  // Isi bukan PNG padahal mimeType image/png -> ditolak, tanpa membocorkan data
  const fakeBytes = Buffer.alloc(64, 1);
  const fake: ActorReferencePhotoPayload = {
    ...pngPayload(),
    sizeBytes: fakeBytes.length,
    data: fakeBytes.toString('base64'),
  };
  assert.throws(
    () => validateInput('visual', 'default', visualInput({ actorReferencePhotos: [fake] })),
    (err: Error) => err.message.includes('tidak cocok') && !err.message.includes(fake.data)
  );
});

test('Tahap 2: output visual beraktor tanpa productionPlan tidak valid', () => {
  const noPlan = validateOutput('visual', { json: FIXTURES.visual }, { actors: [ACTOR] });
  assert.equal(noPlan.ok, false);
  const withPlan = validateOutput('visual', { json: visualWithPlan() }, { actors: [ACTOR] });
  assert.equal(withPlan.ok, true);
  // Tanpa aktor, shotList lama tetap valid
  assert.equal(validateOutput('visual', { json: FIXTURES.visual }).ok, true);
  // Plan aktor berbeda ditolak
  const other = { ...ACTOR, id: 'sinta', referencePhotos: [{ assetId: 'foto-sinta', role: 'primary' as const }] };
  assert.equal(
    validateProductionPlanForActors([ACTOR], {
      productionPlan: buildMockProductionPlan([other]),
    }).ok,
    false
  );
});

test('Tahap 2 mock visual beraktor: productionPlan simulasi berlabel, foto tidak diklaim terlihat', async () => {
  resetAuthStateForTests();
  try {
    const res = await runAgent({
      agentId: 'visual',
      mode: 'default',
      input: visualInput(),
      profile: SAMPLE_PROFILE_FOR_TEST,
      knowledge: DEFAULT_KNOWLEDGE,
      config: visualConfig('mock'),
    });
    const out = res.output as VisualOutput;
    assert.ok(out.productionPlan, 'mock beraktor wajib menghasilkan productionPlan');
    assert.ok(out.productionPlan.title.includes('[SIMULASI MOCK]'));
    assert.deepEqual(out.productionPlan.actors, [ACTOR]);
    assert.equal(res.actorReferencePhotos?.forwardedToModel, false);
    assert.ok(res.actorReferencePhotos?.note.includes('tidak melihat wajah'));
  } finally {
    resetAuthStateForTests();
  }
});

test('Tahap 2 provider gambar: foto diteruskan sebagai media, base64 tidak masuk prompt', async () => {
  resetAuthStateForTests();
  const seen: LLMRequest[] = [];
  const photo = pngPayload();
  try {
    const res = await runAgent(
      {
        agentId: 'visual',
        mode: 'default',
        input: visualInput({ actorReferencePhotos: [photo] }),
        profile: SAMPLE_PROFILE_FOR_TEST,
        knowledge: DEFAULT_KNOWLEDGE,
        config: visualConfig('gemini'),
      },
      {
        providerOverride: fakeProvider('openrouter', true, async (req) => {
          seen.push(req);
          return { json: visualWithPlan(), tokens: 10 };
        }),
      }
    );
    assert.equal(seen.length, 1);
    assert.equal(seen[0].media?.length, 1);
    assert.equal(seen[0].media?.[0].type, 'image');
    assert.equal(seen[0].media?.[0].ref, photo.data);
    const promptText = seen[0].messages.map((m) => m.content).join('\n');
    assert.ok(!promptText.includes(photo.data), 'base64 foto tidak boleh masuk prompt teks');
    assert.ok(promptText.includes('forwardedAsMediaToModel'));
    assert.equal(res.actorReferencePhotos?.forwardedToModel, true);
  } finally {
    resetAuthStateForTests();
  }
});

test('Tahap 2 provider teks: foto tidak diteruskan, plan tetap ditegakkan lewat repair lalu gagal', async () => {
  resetAuthStateForTests();
  const seen: LLMRequest[] = [];
  try {
    // Repair berhasil: panggilan 1 tanpa plan, panggilan 2 dengan plan
    const repaired = await runAgent(
      {
        agentId: 'visual',
        mode: 'default',
        input: visualInput(),
        profile: SAMPLE_PROFILE_FOR_TEST,
        knowledge: DEFAULT_KNOWLEDGE,
        config: visualConfig('mock'),
      },
      {
        providerOverride: fakeProvider('mock', false, async (req) => {
          seen.push(req);
          return seen.length === 1
            ? { json: FIXTURES.visual, tokens: 10 }
            : { json: visualWithPlan(), tokens: 10 };
        }),
      }
    );
    assert.equal(seen.length, 2, 'output tanpa plan harus memicu repair');
    assert.equal(seen[0].media, undefined, 'provider teks tidak menerima media foto');
    assert.ok(
      seen[0].messages.some((m) => m.content.includes('tidak melihat wajah')),
      'prompt harus jujur model tidak melihat wajah'
    );
    assert.ok((repaired.output as VisualOutput).productionPlan);

    // Repair tetap tanpa plan -> gagal jujur, bukan completed
    await assert.rejects(
      runAgent(
        {
          agentId: 'visual',
          mode: 'default',
          input: visualInput(),
          profile: SAMPLE_PROFILE_FOR_TEST,
          knowledge: DEFAULT_KNOWLEDGE,
          config: visualConfig('mock'),
        },
        {
          providerOverride: fakeProvider('mock', false, async () => ({
            json: { ...visualWithPlan(), productionPlan: undefined },
            tokens: 10,
          })),
        }
      ),
      /productionPlan wajib ada/
    );
  } finally {
    resetAuthStateForTests();
  }
});

test('Tahap 2 loader foto: baca blob IndexedDB, gagal jujur bila aset hilang', async () => {
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32, 3),
  ]);
  const payloads = await loadActorReferencePhotoPayloads([ACTOR], async (assetId) => ({
    id: assetId,
    projectId: 'actor-library',
    kind: 'image',
    name: 'raka.png',
    mimeType: 'image/png',
    sizeBytes: bytes.length,
    blob: new Blob([bytes], { type: 'image/png' }),
    createdAt: new Date().toISOString(),
  }));
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].data, bytes.toString('base64'));
  assert.equal(payloads[0].sizeBytes, bytes.length);

  await assert.rejects(
    loadActorReferencePhotoPayloads([ACTOR], async () => null),
    /tidak ditemukan di IndexedDB/
  );
});

function makeHistoryEntry(visualOutput: unknown): HistoryEntry {
  const input = {
    topic: 'Chat terakhir',
    targetPlatform: 'youtube_shorts' as const,
    includeResearch: false,
    actors: [ACTOR],
  };
  const result = (agentId: AgentResult['agentId'], output: unknown): AgentResult => ({
    agentId,
    output,
    model: 'mock-sim-v1',
    providerId: 'mock',
    isMock: true,
    latencyMs: 5,
  });
  return {
    id: 'run_stage2_test',
    createdAt: '2026-12-09T00:00:00.000Z',
    input,
    run: {
      id: 'run_stage2_test',
      input,
      round: 0,
      complianceRounds: [],
      status: 'completed',
      steps: {
        researcher: { status: 'skipped' },
        scriptwriter: { status: 'done', result: result('scriptwriter', FIXTURES.scriptwriter) },
        visual: { status: 'done', result: result('visual', visualOutput) },
        packaging: { status: 'done', result: result('packaging', FIXTURES.packaging) },
        compliance: { status: 'done' },
        orchestrator: { status: 'done' },
      },
    },
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: SAMPLE_PROFILE_FOR_TEST,
  };
}

test('Tahap 2 EDL dari productionPlan: dialog aktor, SFX, musik, subtitle per adegan', () => {
  const edl = importHistoryToEdl(makeHistoryEntry(visualWithPlan()));
  assert.ok(edl.productionPlan, 'plan tersimpan di EDL');
  assert.equal(edl.outputAspectRatio, '9:16');
  const dialogue = edl.clips.filter((c) => c.audioKind === 'dialogue');
  const sfx = edl.clips.filter((c) => c.audioKind === 'sound_effect');
  const music = edl.clips.filter((c) => c.audioKind === 'music');
  const subtitles = edl.clips.filter((c) => c.track === 'text');
  const videos = edl.clips.filter((c) => c.track === 'video');
  const shotCount = edl.productionPlan.shots.length;
  assert.ok(shotCount >= 7 && shotCount <= 9);
  assert.equal(dialogue.length, shotCount);
  assert.equal(sfx.length, shotCount);
  assert.equal(music.length, 1);
  // Satu klip musik episode berisi satu arahan koheren, bukan gabungan
  // arahan per shot yang berbeda-beda.
  assert.equal(music[0].text, edl.productionPlan.shots[0].musicDirection);
  assert.equal(music[0].text?.includes(';'), false);
  assert.equal(subtitles.length, shotCount);
  assert.equal(videos.length, shotCount);
  assert.equal(dialogue[0].actorId, 'raka');
  assert.equal(dialogue[0].voiceId, 'voice-raka-1');
  assert.ok(videos[0].text?.includes('Image-to-video'));
  assert.ok(videos[0].assetSource?.includes('eksekutor image-to-video belum ada'));
  assert.equal(edl.totalDurationSec, SAMPLE_INPUTS.visual.script.estimatedDurationSec);
  // Subtitle cue berasal dari timestamp dialog per adegan
  const cues = extractSubtitleCuesFromEdl(edl);
  assert.ok(cues.length >= 3);
  assert.ok(cues[0].fromSentenceTimestamp);

  // Tanpa plan: jalur shotList lama tetap jalan
  const legacy = importHistoryToEdl(makeHistoryEntry(FIXTURES.visual));
  assert.equal(legacy.productionPlan, undefined);
  assert.ok(legacy.clips.some((c) => c.sourceRef?.startsWith('shot_')));
  assert.equal(legacy.clips.filter((c) => c.audioKind).length, 0);
});

test('Tahap 2 audio klip ElevenLabs: builder per klip + alignment jadi timestamp subtitle', () => {
  const audioConfig = {
    slotId: 'elevenlabs_dialogue' as const,
    providerId: 'elevenlabs' as const,
    model: 'eleven_v4',
    fallbackModel: '',
  };
  const ttsConfig = { providerId: 'openrouter' as const, model: '', voice: 'alloy', format: 'mp3' as const };
  const built = buildElevenLabsClipAudioRequest({
    kind: 'dialogue',
    text: 'Kenapa cuma dibaca?',
    voiceId: 'voice-raka-1',
    durationSec: 5,
    audioConfig,
    ttsConfig,
  });
  assert.equal(built.ok, true);
  if (built.ok) {
    assert.deepEqual(built.request, {
      kind: 'dialogue',
      lines: [{ text: 'Kenapa cuma dibaca?', voiceId: 'voice-raka-1' }],
      model: 'eleven_v4',
    });
  }
  // Slot mock ditolak jujur, voice kosong ditolak jujur
  assert.equal(
    buildElevenLabsClipAudioRequest({
      kind: 'music',
      text: 'piano lembut',
      durationSec: 30,
      audioConfig: { ...audioConfig, providerId: 'mock' as const },
      ttsConfig,
    }).ok,
    false
  );
  assert.equal(
    buildElevenLabsClipAudioRequest({
      kind: 'dialogue',
      text: 'Halo.',
      durationSec: 5,
      audioConfig,
      ttsConfig,
    }).ok,
    false
  );

  const text = 'Kenapa cuma dibaca? Aku menunggu.';
  const characters = [...text];
  const alignment = {
    characters,
    character_start_times_seconds: characters.map((_, i) => i * 0.1),
    character_end_times_seconds: characters.map((_, i) => i * 0.1 + 0.1),
  };
  const stamps = sentenceTimestampsFromElevenLabsAlignment(alignment, text, 15);
  assert.ok(stamps);
  assert.equal(stamps.length, 2);
  assert.equal(stamps[0].startSec, 15);
  assert.equal(stamps[0].isEstimated, false);
  assert.equal(stamps[1].sentence, 'Aku menunggu.');
  assert.equal(sentenceTimestampsFromElevenLabsAlignment({ rusak: true }, text, 0), null);
});

test('Tahap 2 pipeline: foto diteruskan ke visual, tidak masuk riwayat; tanpa plan langkah gagal', async () => {
  const photo = pngPayload();
  const seenInputs: Array<{ agentId: string; input: unknown }> = [];
  const saved: HistoryEntry[] = [];
  const makeCtx = (visualOutput: unknown): PipelineContext => ({
    profile: SAMPLE_PROFILE_FOR_TEST,
    styleProfiles: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: saved,
    onRunUpdate: () => {},
    onHistorySave: (entry) => saved.unshift(entry),
    loadActorPhotosFn: async () => [photo],
    runAgentFn: async (req) => {
      seenInputs.push({ agentId: req.agentId, input: req.input });
      const scriptInput = req.input as {
        episodeMemory?: { previousCliffhanger?: string; previousEnding?: string };
      };
      const scriptOutput = scriptInput.episodeMemory
        ? {
            ...structuredClone(DRAMA_SCRIPT),
            episodeMemoryReference: {
              previousCliffhangerQuote:
                scriptInput.episodeMemory.previousCliffhanger ??
                scriptInput.episodeMemory.previousEnding ??
                '',
              continuityNote: 'Pesan makasih semalam dilanjutkan pada konflik yang sama.',
            },
            script: structuredClone(DRAMA_SCRIPT).script.map((section, index) =>
              index === 1
                ? {
                    ...section,
                    narration: 'Pesan makasih semalam itu belum kamu jelaskan sejak tadi.',
                    dialogue: section.dialogue.map((line, lineIndex) =>
                      lineIndex === 0
                        ? {
                            ...line,
                            text: 'Pesan makasih semalam itu belum kamu jelaskan sejak tadi.',
                          }
                        : line
                    ),
                  }
                : section
            ),
          }
        : DRAMA_SCRIPT;
      const output =
        req.agentId === 'scriptwriter'
          ? scriptOutput
          : req.agentId === 'visual'
            ? visualOutput
          : req.agentId === 'packaging'
            ? buildMockPackaging({
          ...(req.input as Record<string, unknown>),
          actorNames: ((req.input as { actors?: Array<{ characterName: string }> }).actors ?? []).map(
            (actor) => actor.characterName
          ),
          revisionFeedback: req.revisionFeedback,
        } as never)
            : req.agentId === 'compliance'
              ? buildMockComplianceForInput(req.input as Record<string, unknown>)
            : req.agentId === 'style_analyst'
              ? FIXTURES.styleAnalyst
            : req.agentId === 'orchestrator'
              ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
              : FIXTURES[req.agentId];
      return {
        agentId: req.agentId,
        output,
        model: 'mock-sim-v1',
        providerId: 'mock',
        isMock: true,
        latencyMs: 5,
      } satisfies AgentResult;
    },
  });

  const completed = await runPipeline(
    {
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      contentMode: 'drama_percintaan',
      actors: [ACTOR],
    },
    makeCtx(visualWithPlan(DRAMA_SCRIPT as unknown as typeof SAMPLE_INPUTS.visual.script))
  );
  assert.equal(completed.status, 'completed');
  const visualReq = seenInputs.find((r) => r.agentId === 'visual');
  const visualReqInput = visualReq?.input as { actorReferencePhotos?: unknown[] };
  assert.equal(visualReqInput.actorReferencePhotos?.length, 1);
  // Prioritas 2: Penulis menerima ringkasan aktor saja, tanpa foto/base64/voice/assetId.
  const scriptReq = seenInputs.find((r) => r.agentId === 'scriptwriter');
  const scriptReqInput = scriptReq?.input as { actors?: unknown };
  assert.deepEqual(scriptReqInput.actors, [
    {
      actorId: ACTOR.id,
      characterName: ACTOR.characterName,
      appearance: ACTOR.appearance,
      wardrobe: ACTOR.wardrobe,
    },
  ]);
  assert.ok(!JSON.stringify(scriptReqInput).includes('foto-raka-utama'));
  assert.ok(!JSON.stringify(scriptReqInput).includes('voice-raka-1'));
  assert.ok(
    !JSON.stringify(saved).includes(photo.data),
    'base64 foto tidak boleh tersimpan di riwayat'
  );

  const failed = await runPipeline(
    {
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      contentMode: 'drama_percintaan',
      actors: [ACTOR],
    },
    makeCtx(FIXTURES.visual)
  );
  assert.notEqual(failed.status, 'completed');
  assert.equal(failed.steps.visual.status, 'failed');
  assert.ok(failed.steps.visual.error?.includes('productionPlan'));

  // Prioritas 2 lapis klien: pacing/dialog buruk dari model asli gagal di pipeline.
  const badPacing = visualWithPlan(DRAMA_SCRIPT as unknown as typeof SAMPLE_INPUTS.visual.script);
  badPacing.productionPlan!.shots[0].durationSec = 15;
  badPacing.productionPlan!.shots[0].dialogue = [];
  badPacing.productionPlan!.targetDurationSec += 11;
  const pacingFailed = await runPipeline(
    {
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      contentMode: 'drama_percintaan',
      actors: [ACTOR],
    },
    makeCtx(badPacing)
  );
  assert.notEqual(pacingFailed.status, 'completed');
  assert.equal(pacingFailed.steps.visual.status, 'failed');
  assert.ok(/pacing|dialog|shot/i.test(pacingFailed.steps.visual.error ?? ''));
});

test('Prioritas 2 server: input Penulis hanya ringkasan aktor; output naskah 300 detik Shorts ditolak, long-form lolos', () => {
  const parsed = scriptwriterIn.parse({
    topic: 'Chat terakhir',
    targetPlatform: 'youtube_shorts',
    actors: [
      {
        actorId: ACTOR.id,
        characterName: ACTOR.characterName,
        appearance: ACTOR.appearance,
        wardrobe: ACTOR.wardrobe,
        // Field terlarang bila ikut terkirim harus dibuang skema, bukan masuk prompt.
        referencePhotos: ACTOR.referencePhotos,
        voiceId: ACTOR.voiceId,
        data: 'base64-foto-rahasia',
      },
    ],
  });
  assert.deepEqual(parsed.actors, [
    {
      actorId: ACTOR.id,
      characterName: ACTOR.characterName,
      appearance: ACTOR.appearance,
      wardrobe: ACTOR.wardrobe,
    },
  ]);
  assert.ok(!JSON.stringify(parsed).includes('base64-foto-rahasia'));

  const script300 = {
    hooks: ['a', 'b', 'c'],
    script: [
      { section: 'Hook', durationSec: 4, narration: 'Kenapa ini penting?', onScreenText: 'Hook' },
      { section: 'Isi', durationSec: 296, narration: 'Isi singkat.', onScreenText: 'Isi' },
    ],
    cta: 'Komentar',
    estimatedDurationSec: 300,
  };
  const shorts = validateOutput('scriptwriter', { json: script300 }, { targetPlatform: 'youtube_shorts' });
  assert.equal(shorts.ok, false);
  if (!shorts.ok) assert.ok(/60|7 detik|hook/i.test(shorts.reason));
  const longScript = {
    hooks: [
      'Mengapa jam atom lebih presisi dari rotasi Bumi?',
      'Jam dinding terlihat tepat, padahal ayunannya berubah perlahan.',
      'Dalam video ini, kita bedah cara jam atom menjaga waktu.',
    ],
    hookTypes: ['question', 'contrast', 'promise'],
    script: [
      {
        section: 'Hook',
        durationSec: 4,
        narration: 'Mengapa jam atom lebih presisi dari rotasi Bumi?',
        onScreenText: 'Presisi Jam Atom',
      },
      {
        section: 'Isi 1',
        durationSec: 120,
        narration: 'Jam mekanik mengandalkan ayunan fisik yang dipengaruhi gesekan dan suhu.',
        onScreenText: 'Ayunan Fisik',
      },
      {
        section: 'Isi 2',
        durationSec: 120,
        narration: 'Jam atom menghitung getaran alami atom sesium yang sangat stabil.',
        onScreenText: 'Getaran Sesium',
      },
      {
        section: 'Penutup',
        durationSec: 56,
        narration: 'Acuan waktu presisi membantu navigasi dan jaringan komunikasi modern.',
        onScreenText: 'Navigasi Presisi',
      },
    ],
    cta: 'Komentar',
    estimatedDurationSec: 300,
    factualClaims: [
      {
        claim: 'Jam atom menghitung getaran alami atom sesium yang sangat stabil.',
        basis: 'needs_verification',
        evidenceRef: 'Perlu verifikasi: contoh tes tanpa riset nyata.',
        sectionIndex: 2,
      },
    ],
  };
  assert.equal(
    validateOutput('scriptwriter', { json: longScript }, { targetPlatform: 'youtube_long' }).ok,
    true
  );
  // Prioritas 1: fixture narasi ditolak bila Penulis beraktor, dialog drama lolos.
  assert.equal(
    validateOutput(
      'scriptwriter',
      { json: FIXTURES.scriptwriter },
      { targetPlatform: 'youtube_shorts', contentMode: 'drama_percintaan', scriptwriterActorIds: [ACTOR.id] }
    ).ok,
    false
  );
  assert.equal(
    validateOutput(
      'scriptwriter',
      { json: DRAMA_SCRIPT },
      { targetPlatform: 'youtube_shorts', contentMode: 'drama_percintaan', scriptwriterActorIds: [ACTOR.id] }
    ).ok,
    true
  );

  // Pacing buruk juga ditolak di server (memicu repair), bukan cuma mock/pipeline.
  const badVisual = visualWithPlan();
  badVisual.productionPlan!.shots[1].durationSec = 15;
  badVisual.productionPlan!.shots[1].dialogue = [];
  badVisual.productionPlan!.targetDurationSec += 15 - 7;
  assert.equal(
    validateOutput('visual', { json: badVisual }, { actors: [ACTOR], script: SAMPLE_INPUTS.visual.script }).ok,
    false
  );
});

test('Tahap 2 UI: pilihan aktor dibatasi maks 4 di Rencana Video', () => {
  const src = fs.readFileSync(path.resolve('src/ui/pages/VideoStudio.tsx'), 'utf8');
  assert.ok(src.includes('MAX_SELECTED_ACTORS'));
  assert.ok(src.includes('limitReached'));
  assert.ok(src.includes('selectedActorIds.length >= MAX_SELECTED_ACTORS'));
});

test('Prioritas 2 server model asli: naskah 300 detik memicu repair, prompt Penulis berisi ringkasan aktor tanpa foto', async () => {
  resetAuthStateForTests();
  const seen: LLMRequest[] = [];
  const script300 = {
    hooks: ['a', 'b', 'c'],
    script: [
      { section: 'Hook', durationSec: 4, narration: 'Kenapa ini penting?', onScreenText: 'Hook' },
      { section: 'Isi', durationSec: 296, narration: 'Isi singkat.', onScreenText: 'Isi' },
    ],
    cta: 'Komentar',
    estimatedDurationSec: 300,
  };
  try {
    const res = await runAgent(
      {
        agentId: 'scriptwriter',
        mode: 'default',
        input: {
          topic: 'Chat terakhir',
          targetPlatform: 'youtube_shorts',
          actors: [
            {
              actorId: ACTOR.id,
              characterName: ACTOR.characterName,
              appearance: ACTOR.appearance,
              wardrobe: ACTOR.wardrobe,
            },
          ],
        },
        profile: { ...SAMPLE_PROFILE_FOR_TEST, contentMode: 'drama_percintaan' as const },
        knowledge: DEFAULT_KNOWLEDGE,
        config: {
          ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'scriptwriter')!,
          providerId: 'mock',
          model: 'mock-sim-v1',
          fallbackModels: [],
          useSearch: false,
        },
      },
      {
        providerOverride: fakeProvider('mock', false, async (req) => {
          seen.push(req);
          return seen.length === 1
            ? { json: script300, tokens: 10 }
            : { json: DRAMA_SCRIPT, tokens: 10 };
        }),
      }
    );
    assert.equal(seen.length, 2, 'naskah 300 detik Shorts harus memicu repair');
    const promptText = seen[0].messages.map((m) => m.content).join('\n');
    assert.ok(promptText.includes(ACTOR.characterName));
    assert.ok(promptText.includes(ACTOR.wardrobe));
    assert.ok(!promptText.includes('foto-raka-utama'));
    assert.ok(!promptText.includes('voice-raka-1'));
    assert.equal(
      (res.output as { estimatedDurationSec: number }).estimatedDurationSec,
      45
    );
  } finally {
    resetAuthStateForTests();
  }
});
