import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from '../server/providers/mockFixtures';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { createDefaultModelConfigs } from '../src/state/defaults';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import type { PackagingOutput, ScriptwriterOutput, VisualOutput } from './agentSchemas';
import {
  EdlProjectSchema,
  attachKeyframeAssetsToEdl,
  importHistoryToEdl,
  resolveColorGradingFilter,
  selectApplicableKnowledgeBlocks,
} from './edl';
import { buildMockProductionPlan, type ActorProfile } from './production';

const PLAN_ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  voiceId: 'voice-raka-1',
  referencePhotos: [{ assetId: 'foto-raka-utama', role: 'primary', angle: 'front' }],
  consentConfirmed: true,
};
import {
  extractSubtitleCuesFromEdl,
  extractSubtitleCuesFromScript,
  formatAssTimestamp,
  formatSrtTimestamp,
  generateAss,
  generateSrt,
} from './subtitles';
import type { HistoryEntry } from './schemas';

const scriptFixture = FIXTURES.scriptwriter as ScriptwriterOutput;
const visualFixture = FIXTURES.visual as VisualOutput;
const packagingFixture = FIXTURES.packaging as PackagingOutput;

function makeSampleHistoryEntry(
  platform: HistoryEntry['input']['targetPlatform'] = 'youtube_shorts'
): HistoryEntry {
  const input = {
    topic: 'Cara Kerja Baterai Solid State',
    targetPlatform: platform,
    includeResearch: false,
  };
  return {
    id: `run_test_${platform}`,
    createdAt: '2026-11-30T10:00:00.000Z',
    input,
    run: {
      id: `run_test_${platform}`,
      input,
      round: 0,
      complianceRounds: [],
      status: 'completed',
      steps: {
        researcher: { status: 'skipped' },
        scriptwriter: {
          status: 'done',
          result: {
            agentId: 'scriptwriter',
            providerId: 'openrouter',
            model: 'qwen/qwen-test-model:free',
            latencyMs: 120,
            output: FIXTURES.scriptwriter,
          },
        },
        visual: {
          status: 'done',
          result: {
            agentId: 'visual',
            providerId: 'gemini',
            model: 'gemini-test-model',
            latencyMs: 150,
            output: FIXTURES.visual,
          },
        },
        packaging: {
          status: 'done',
          result: {
            agentId: 'packaging',
            providerId: 'mock',
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: FIXTURES.packaging,
          },
        },
        compliance: { status: 'done' },
        orchestrator: { status: 'done' },
      },
    },
    selection: { titleIndex: 1, hookIndex: 0 },
    profileSnapshot: {
      ...SAMPLE_PROFILE_FOR_TEST,
      platform,
    },
  };
}

test('EDL schema memvalidasi struktur EDL valid dan menolak skema tidak valid', () => {
  const validEdl = {
    projectId: 'edl_valid_1',
    title: 'Judul Uji EDL',
    targetPlatform: 'youtube_shorts',
    totalDurationSec: 12,
    voiceTrack: {
      direction: 'Tenang, artikulasi jelas, jeda 0.4 detik antar kalimat.',
      voiceType: 'Narator pria hangat',
    },
    clips: [
      {
        id: 'clip_v1',
        track: 'video',
        layer: 0,
        startSec: 0,
        durationSec: 6,
        sourceType: 'asset',
        assetSource: 'B-roll laboratorium teknologi',
      },
      {
        id: 'clip_t1',
        track: 'text',
        layer: 1,
        startSec: 0,
        durationSec: 6,
        sourceType: 'text',
        text: 'Fakta 1: Kepadatan Energi',
        textPosition: 'center',
      },
    ],
    knowledgeRefs: [
      {
        id: 'yt_shorts',
        title: 'Sinyal & Pembaruan YouTube Shorts',
        group: 'platformSignals',
        certainty: 'reported',
        verifiedAt: '2026-11-22',
      },
    ],
    modelRefs: [
      {
        agentId: 'scriptwriter',
        providerId: 'gemini',
        model: 'gemini-2.5-flash',
        source: 'model_settings',
      },
    ],
    updatedAt: '2026-11-30T10:00:00.000Z',
  };

  const okRes = EdlProjectSchema.safeParse(validEdl);
  assert.equal(okRes.success, true, 'EDL valid harus lolos validasi Zod');

  // Kontrol negatif 1: startSec negatif
  const negStart = EdlProjectSchema.safeParse({
    ...validEdl,
    clips: [{ ...validEdl.clips[0], startSec: -2 }],
  });
  assert.equal(negStart.success, false);

  // Kontrol negatif 2: durasi 0
  const zeroDur = EdlProjectSchema.safeParse({
    ...validEdl,
    clips: [{ ...validEdl.clips[0], durationSec: 0 }],
  });
  assert.equal(zeroDur.success, false);

  // Kontrol negatif 3: track 'text' tanpa textPosition atau isi teks kosong
  const badTextClip = EdlProjectSchema.safeParse({
    ...validEdl,
    clips: [
      {
        id: 'clip_bad_text',
        track: 'text',
        layer: 1,
        startSec: 0,
        durationSec: 3,
        sourceType: 'text',
        text: '   ',
      },
    ],
  });
  assert.equal(badTextClip.success, false);

  // Kontrol negatif 4: track tidak dikenal
  const badTrack = EdlProjectSchema.safeParse({
    ...validEdl,
    clips: [{ ...validEdl.clips[0], track: 'hologram' }],
  });
  assert.equal(badTrack.success, false);

  // Kontrol negatif 5: klip video tanpa assetId maupun assetSource
  const emptyAssetClip = EdlProjectSchema.safeParse({
    ...validEdl,
    clips: [
      {
        id: 'clip_empty_asset',
        track: 'video',
        layer: 0,
        startSec: 0,
        durationSec: 4,
        sourceType: 'asset',
      },
    ],
  });
  assert.equal(emptyAssetClip.success, false);
});

test('importHistoryToEdl mengonversi naskah, shotList, voiceDirection, Pengetahuan platform, dan modelConfigs menjadi EDL valid', () => {
  const entry = makeSampleHistoryEntry('youtube_shorts');
  const modelConfigs = createDefaultModelConfigs();

  const edl = importHistoryToEdl(entry, {
    knowledge: DEFAULT_KNOWLEDGE,
    modelConfigs,
  });

  assert.equal(edl.projectId, `edl_${entry.id}`);
  assert.equal(edl.targetPlatform, 'youtube_shorts');
  assert.equal(edl.title, packagingFixture.titles[1]);
  assert.equal(edl.voiceTrack.direction, visualFixture.voiceDirection);

  const voiceClips = edl.clips.filter((c) => c.track === 'voice');
  const textClips = edl.clips.filter((c) => c.track === 'text');
  const visualClips = edl.clips.filter((c) => c.track === 'video' || c.track === 'image');

  assert.equal(voiceClips.length, scriptFixture.script.length);
  assert.equal(textClips.length, scriptFixture.script.length);
  assert.equal(visualClips.length, visualFixture.shotList.length);

  // Setiap klip text memiliki isi teks dan posisi
  for (const tClip of textClips) {
    assert.ok(tClip.text && tClip.text.length > 0);
    assert.ok(tClip.textPosition === 'top' || tClip.textPosition === 'center' || tClip.textPosition === 'bottom');
  }

  // Setiap klip visual membawa assetSource dari shotList
  visualClips.forEach((vClip, idx) => {
    assert.equal(vClip.assetSource, visualFixture.shotList[idx].assetSource);
  });

  // Blok Pengetahuan mengikuti platform target (youtube_shorts menyertakan yt_shorts, mengecualikan tt_fyp & yt_longform)
  const knowledgeIds = new Set(edl.knowledgeRefs.map((k) => k.id));
  assert.equal(knowledgeIds.has('yt_shorts'), true);
  assert.equal(knowledgeIds.has('quality_rules'), true);
  assert.equal(knowledgeIds.has('tt_fyp'), false);
  assert.equal(knowledgeIds.has('yt_longform'), false);

  // Atribusi model membaca dari hasil run & konfigurasi Pengaturan Model
  const scriptModelRef = edl.modelRefs.find((m) => m.agentId === 'scriptwriter');
  const visualModelRef = edl.modelRefs.find((m) => m.agentId === 'visual');
  const complianceModelRef = edl.modelRefs.find((m) => m.agentId === 'compliance');
  assert.equal(scriptModelRef?.model, 'qwen/qwen-test-model:free');
  assert.equal(scriptModelRef?.source, 'run_history');
  assert.equal(visualModelRef?.model, 'gemini-test-model');
  assert.equal(complianceModelRef?.source, 'model_settings');

  // Platform TikTok memilih blok tt_fyp dan mengecualikan blok khusus YouTube
  const ttBlocks = selectApplicableKnowledgeBlocks(DEFAULT_KNOWLEDGE, 'tiktok').map((b) => b.id);
  assert.equal(ttBlocks.includes('tt_fyp'), true);
  assert.equal(ttBlocks.includes('yt_shorts'), false);
});

test('importHistoryToEdl membawa voiceSource episode dari input riwayat, dan EDL lama tanpa voiceSource tetap valid', () => {
  const withVoice = makeSampleHistoryEntry('youtube_shorts');
  withVoice.input = { ...withVoice.input, voiceSource: 'elevenlabs' };
  withVoice.run.input = { ...withVoice.run.input, voiceSource: 'elevenlabs' };
  const edlEleven = importHistoryToEdl(withVoice, { knowledge: DEFAULT_KNOWLEDGE });
  assert.equal(edlEleven.voiceSource, 'elevenlabs');

  const legacy = makeSampleHistoryEntry('youtube_shorts');
  const edlLegacy = importHistoryToEdl(legacy, { knowledge: DEFAULT_KNOWLEDGE });
  assert.equal(edlLegacy.voiceSource, undefined);
  assert.equal(EdlProjectSchema.safeParse(edlLegacy).success, true);
});

test('importHistoryToEdl menolak entri riwayat yang tidak memiliki output scriptwriter maupun visual', () => {
  const emptyEntry = makeSampleHistoryEntry('tiktok');
  emptyEntry.run.steps.scriptwriter = { status: 'idle' };
  emptyEntry.run.steps.visual = { status: 'idle' };

  assert.throws(
    () => importHistoryToEdl(emptyEntry, { knowledge: DEFAULT_KNOWLEDGE }),
    /belum memiliki output Penulis Naskah maupun Pengarah Visual/
  );
});

test('EDL Tahap 2 memvalidasi parameter motion, textStyle, colorGrading, audio klip, trackAudio, dan tetap backward-compatible', () => {
  const tahap2Edl = {
    projectId: 'edl_tahap2_1',
    title: 'Uji Parameter Tahap 2',
    targetPlatform: 'youtube_long',
    totalDurationSec: 10,
    voiceTrack: { direction: 'Tegas dan jernih' },
    trackAudio: {
      video: { volume: 0.8, muted: false },
      voice: { volume: 1.0, muted: false },
      music: { volume: 0.25, muted: false },
      sfx: { volume: 0.9, muted: true },
    },
    ttsModelRef: {
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini-tts',
      voice: 'nova',
    },
    clips: [
      {
        id: 'v_t2',
        track: 'video' as const,
        layer: 0,
        startSec: 0,
        durationSec: 10,
        sourceType: 'asset' as const,
        assetSource: 'B-roll lab robotik',
        motion: { preset: 'zoom_in' as const, intensity: 0.4 },
        colorGrading: { preset: 'warm' as const, brightness: 105, contrast: 112, saturation: 115 },
        audio: { volume: 0.7, muted: false, fadeInSec: 0.5, fadeOutSec: 1.0 },
      },
      {
        id: 'txt_t2',
        track: 'text' as const,
        layer: 1,
        startSec: 0,
        durationSec: 5,
        sourceType: 'text' as const,
        text: 'Robotika Otonom 2026',
        textPosition: 'bottom' as const,
        textStyle: {
          fontSize: 22,
          textColor: '#ffffff',
          bgColor: '#0f172a',
          bgOpacity: 0.85,
          fontWeight: 'bold' as const,
          outline: true,
        },
      },
    ],
    knowledgeRefs: [],
    modelRefs: [],
    updatedAt: '2026-11-30T11:00:00.000Z',
  };

  assert.equal(EdlProjectSchema.safeParse(tahap2Edl).success, true);

  // Filter grading warna menghasilkan CSS filter yang valid
  assert.equal(resolveColorGradingFilter({ preset: 'none', brightness: 100, contrast: 100, saturation: 100 }), 'none');
  const warmFilter = resolveColorGradingFilter(tahap2Edl.clips[0].colorGrading);
  assert.ok(warmFilter.includes('brightness(105%)'));
  assert.ok(warmFilter.includes('sepia(18%)'));

  // Kontrol negatif parameter Tahap 2
  const badHex = EdlProjectSchema.safeParse({
    ...tahap2Edl,
    clips: [
      tahap2Edl.clips[0],
      {
        ...tahap2Edl.clips[1],
        textStyle: { fontSize: 20, textColor: 'red', bgColor: '#000000', bgOpacity: 0.5, fontWeight: 'bold', outline: false },
      },
    ],
  });
  assert.equal(badHex.success, false);

  const badMotion = EdlProjectSchema.safeParse({
    ...tahap2Edl,
    clips: [{ ...tahap2Edl.clips[0], motion: { preset: 'zoom_in', intensity: 2.5 } }],
  });
  assert.equal(badMotion.success, false);

  const badVolume = EdlProjectSchema.safeParse({
    ...tahap2Edl,
    trackAudio: { music: { volume: 3.0, muted: false } },
  });
  assert.equal(badVolume.success, false);
});

test('subtitles: format timestamp SRT/ASS dan pembuatan file subtitle dari EDL serta ScriptwriterOutput', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(65.25), '00:01:05,250');
  assert.equal(formatAssTimestamp(65.25), '0:01:05.25');

  const entry = makeSampleHistoryEntry('youtube_shorts');
  const edl = importHistoryToEdl(entry, { knowledge: DEFAULT_KNOWLEDGE });

  const cues = extractSubtitleCuesFromEdl(edl);
  const totalSentences = edl.clips
    .filter((c) => c.track === 'voice')
    .reduce((sum, v) => sum + (v.sentenceTimestamps?.length ?? 0), 0);
  assert.equal(cues.length, totalSentences);
  assert.equal(cues[0].fromSentenceTimestamp, true);
  assert.equal(cues[0].startSec, 0);

  // Fallback ke teks section jika voice clips tidak memiliki sentenceTimestamps (kompatibilitas mundur)
  const legacyEdl = {
    ...edl,
    clips: edl.clips.map((c) =>
      c.track === 'voice'
        ? { ...c, sentenceTimestamps: undefined, sentenceTimestampEstimated: undefined }
        : c
    ),
  };
  const fallbackCues = extractSubtitleCuesFromEdl(legacyEdl);
  assert.equal(fallbackCues.length, scriptFixture.script.length);
  assert.equal(fallbackCues[0].text, scriptFixture.script[0].onScreenText.trim());
  assert.equal(fallbackCues[0].startSec, 0);

  const srt = generateSrt(cues);
  assert.ok(srt.includes('1\n00:00:00,000 --> '));
  assert.ok(srt.includes(cues[0].text));

  const ass = generateAss(cues, { title: edl.title, targetPlatform: edl.targetPlatform });
  assert.ok(ass.includes('[Script Info]'));
  assert.ok(ass.includes('PlayResX: 1080'));
  assert.ok(ass.includes('Dialogue: 0,0:00:00.00,'));

  const directScriptCues = extractSubtitleCuesFromScript(scriptFixture, 'top');
  assert.equal(directScriptCues.length, scriptFixture.script.length);
  assert.equal(directScriptCues[0].position, 'top');
});

test('importHistoryToEdl tidak mengonfirmasi aiLabelConfirmed maupun contentPolicyConfirmed secara otomatis', () => {
  const entry = makeSampleHistoryEntry('youtube_shorts');
  const edl = importHistoryToEdl(entry, { knowledge: DEFAULT_KNOWLEDGE });
  assert.equal(edl.aiLabelConfirmed, undefined);
  assert.equal(edl.contentPolicyConfirmed, undefined);
});

function makePlanHistoryEntry(): HistoryEntry {
  const base = makeSampleHistoryEntry('youtube_shorts');
  const visualWithPlan = {
    ...(FIXTURES.visual as VisualOutput),
    productionPlan: buildMockProductionPlan([PLAN_ACTOR], {
      script: FIXTURES.scriptwriter as ScriptwriterOutput,
      shotList: (FIXTURES.visual as VisualOutput).shotList,
    }),
  };
  return {
    ...base,
    run: {
      ...base.run,
      steps: {
        ...base.run.steps,
        visual: {
          status: 'done',
          result: {
            agentId: 'visual',
            providerId: 'mock',
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: visualWithPlan,
          },
        },
      },
    },
  };
}

test('attachKeyframeAssetsToEdl memasang gambar kunci per adegan sebagai gambar diam (bukan video AI)', () => {
  const edl = importHistoryToEdl(makePlanHistoryEntry(), { knowledge: DEFAULT_KNOWLEDGE });
  assert.ok(edl.productionPlan, 'EDL rencana produksi harus membawa productionPlan');
  const shotNos = edl.productionPlan!.shots.map((s) => s.shotNo);
  assert.ok(shotNos.length >= 3, `Rencana harus punya minimal 3 adegan, dapat ${shotNos.length}`);
  const totalBefore = edl.totalDurationSec;

  const { edl: attached, attachedShotNos, skippedShotNos } = attachKeyframeAssetsToEdl(edl, [
    { shotNo: shotNos[0], assetId: 'asset_keyframe_1' },
    { shotNo: shotNos[1], assetId: 'asset_keyframe_2', isMock: true },
    { shotNo: 999, assetId: 'asset_keyframe_999' },
    { shotNo: 0, assetId: 'asset_invalid' },
    { shotNo: shotNos[0], assetId: '' },
  ]);

  assert.deepEqual(attachedShotNos, [shotNos[0], shotNos[1]].sort((a, b) => a - b));
  assert.deepEqual(skippedShotNos, [999]);
  assert.equal(attached.totalDurationSec, totalBefore);
  assert.equal(EdlProjectSchema.safeParse(attached).success, true);

  const clip1 = attached.clips.find((c) => c.productionShotNo === shotNos[0]);
  const clip2 = attached.clips.find((c) => c.productionShotNo === shotNos[1]);
  assert.equal(clip1?.track, 'image');
  assert.equal(clip1?.sourceType, 'asset');
  assert.equal(clip1?.assetId, 'asset_keyframe_1');
  assert.ok(clip1?.assetSource?.includes('gambar diam'));
  assert.ok(clip1?.assetSource?.includes('image-to-video belum ada'));
  assert.ok(!clip1?.assetSource?.includes('[SIMULASI MOCK]'));
  assert.equal(clip1?.motion?.preset, 'zoom_in');
  assert.equal(clip2?.track, 'image');
  assert.equal(clip2?.assetId, 'asset_keyframe_2');
  assert.ok(clip2?.assetSource?.includes('[SIMULASI MOCK]'));

  // Klip non-visual (dialog, subtitle, SFX, musik) tidak berubah.
  const dialogue = attached.clips.find((c) => c.track === 'voice');
  assert.ok(dialogue, 'EDL rencana harus punya klip dialog');
  assert.equal(dialogue.assetId, undefined);

  // Adegan tanpa gambar kunci tetap video tanpa assetId.
  const untouched = attached.clips.find(
    (c) => c.productionShotNo === shotNos[2] && (c.track === 'video' || c.track === 'image')
  );
  assert.ok(untouched, 'Adegan ketiga harus ada sebagai klip visual');
  assert.equal(untouched.track, 'video');
  assert.equal(untouched.assetId, undefined);
});

test('attachKeyframeAssetsToEdl tanpa klip adegan: tidak ada yang terpasang, semua dilewati', () => {
  const edl = importHistoryToEdl(makeSampleHistoryEntry('youtube_shorts'), {
    knowledge: DEFAULT_KNOWLEDGE,
  });
  const res = attachKeyframeAssetsToEdl(edl, [{ shotNo: 1, assetId: 'asset_x' }]);
  assert.deepEqual(res.attachedShotNos, []);
  assert.deepEqual(res.skippedShotNos, [1]);
  assert.equal(res.edl.clips.length, edl.clips.length);
  assert.equal(EdlProjectSchema.safeParse(res.edl).success, true);
});
