import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import type { ScriptwriterOutput } from './agentSchemas';
import {
  EdlProjectSchema,
  importHistoryToEdl,
  resolveTargetRenderDimensions,
  resyncEdlAfterVoiceDurationUpdate,
  type EdlProject,
} from './edl';
import { runRenderedVideoQc, type RenderedVideoProbe } from './renderQc';
import type { HistoryEntry } from './schemas';
import { extractSubtitleCuesFromEdl } from './subtitles';
import {
  TTS_TIMESTAMP_ESTIMATE_LABEL,
  computeSentenceTimestamps,
  mapShotsToSentences,
  splitTextIntoSentences,
} from './ttsTimestamps';
import {
  YOUTUBE_AUDIO_LIBRARY_TRACKS,
  applyMusicLicenseEvidence,
  formatMusicLicenseAssetSource,
  hasMusicLibraryTracks,
  selectRotatedMusicTrack,
} from '../src/config/musicLibrary';

function makeSampleEntry(): HistoryEntry {
  return {
    id: 'hist_ts_test_1',
    createdAt: '2026-12-01T08:00:00.000Z',
    input: {
      topic: 'Teknologi Baterai Solid State',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
    },
    run: {
      id: 'run_ts_test_1',
      input: {
        topic: 'Teknologi Baterai Solid State',
        targetPlatform: 'youtube_shorts',
        includeResearch: false,
      },
      round: 0,
      complianceRounds: [],
      status: 'completed',
      steps: {
        researcher: { status: 'skipped' },
        scriptwriter: {
          status: 'done',
          result: {
            agentId: 'scriptwriter',
            providerId: 'mock',
            model: 'mock-sim-v1',
            latencyMs: 10,
            output: {
              ...(structuredClone(FIXTURES.scriptwriter) as ScriptwriterOutput),
              script: (structuredClone(FIXTURES.scriptwriter) as ScriptwriterOutput).script.map(
                (section, index) =>
                  index === 1
                    ? {
                        ...section,
                        narration: `${section.narration} Kalimat kedua menjelaskan dampaknya.`,
                      }
                    : section
              ),
            },
          },
        },
        visual: {
          status: 'done',
          result: {
            agentId: 'visual',
            providerId: 'mock',
            model: 'mock-sim-v1',
            latencyMs: 10,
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
    selection: { titleIndex: 0, hookIndex: 0 },
    profileSnapshot: {
      ...SAMPLE_PROFILE_FOR_TEST,
      platform: 'youtube_shorts',
    },
  };
}

function makeHealthyProbe(edl: EdlProject): RenderedVideoProbe {
  const target = resolveTargetRenderDimensions(edl.targetPlatform, '9:16', '720p');
  return {
    sizeBytes: 240_000,
    containerFormat: 'mp4',
    durationSec: edl.totalDurationSec,
    videoStream: {
      present: true,
      codecName: 'h264',
      width: target.width,
      height: target.height,
      fps: 24,
      durationSec: edl.totalDurationSec,
    },
    audioStream: {
      present: true,
      codecName: 'aac',
      sampleRate: 44100,
      channels: 2,
      durationSec: edl.totalDurationSec,
      meanVolumeDb: -16,
      maxVolumeDb: -2,
    },
  };
}

test('ttsTimestamps: pembagian timestamp proporsional karakter menghasilkan total durasi == durasi section & berlabel estimasi', () => {
  assert.ok(TTS_TIMESTAMP_ESTIMATE_LABEL.toLowerCase().includes('estimasi'));

  const text = 'Kalimat satu pendek. Kalimat kedua sedikit lebih panjang dari sebelumnya!';
  const timestamps = computeSentenceTimestamps(text, 2.5, 10.0);

  assert.equal(timestamps.length, 2);
  assert.equal(timestamps[0].startSec, 2.5);
  assert.equal(timestamps[1].startSec, timestamps[0].endSec);
  assert.equal(timestamps[1].endSec, 12.5);
  const totalDuration = timestamps.reduce((acc, st) => acc + st.durationSec, 0);
  assert.equal(Math.round(totalDuration * 100) / 100, 10.0);
  assert.ok(timestamps[1].durationSec > timestamps[0].durationSec);
  assert.equal(timestamps[0].isEstimated, true);
  assert.equal(timestamps[1].isEstimated, true);
});

test('ttsTimestamps: kalimat kosong, spasi saja, atau baris kosong dilewati', () => {
  assert.deepEqual(splitTextIntoSentences('   \n\n  '), []);
  assert.deepEqual(computeSentenceTimestamps('   \n  ', 0, 5), []);

  const sentences = splitTextIntoSentences('Kalimat pertama.\n\n   \nKalimat kedua!\n   ');
  assert.deepEqual(sentences, ['Kalimat pertama.', 'Kalimat kedua!']);

  const ts = computeSentenceTimestamps('Kalimat pertama.\n\n   \nKalimat kedua!\n   ', 0, 6);
  assert.equal(ts.length, 2);
  assert.equal(ts[0].sentence, 'Kalimat pertama.');
  assert.equal(ts[1].sentence, 'Kalimat kedua!');
  assert.equal(ts[1].endSec, 6);
});

test('EDL backward compatibility: EDL lama tanpa sentenceTimestamps maupun boundSentenceRange tetap valid & subtitle fallback ke waktu section', () => {
  const legacyEdlRaw = {
    projectId: 'edl_legacy_v1',
    title: 'Proyek Lama',
    targetPlatform: 'youtube_shorts' as const,
    totalDurationSec: 12,
    voiceTrack: { direction: 'Tenang' },
    clips: [
      {
        id: 'v1',
        track: 'video' as const,
        layer: 0,
        startSec: 0,
        durationSec: 12,
        sourceType: 'asset' as const,
        assetSource: 'B-roll lab',
      },
      {
        id: 'vo1',
        track: 'voice' as const,
        layer: 0,
        startSec: 0,
        durationSec: 6,
        sourceType: 'text' as const,
        sourceRef: 'script_section_1',
        text: 'Narasi satu. Narasi dua.',
      },
      {
        id: 'vo2',
        track: 'voice' as const,
        layer: 0,
        startSec: 6,
        durationSec: 6,
        sourceType: 'text' as const,
        sourceRef: 'script_section_2',
        text: 'Narasi tiga.',
      },
      {
        id: 'txt1',
        track: 'text' as const,
        layer: 1,
        startSec: 0,
        durationSec: 6,
        sourceType: 'text' as const,
        sourceRef: 'script_section_1',
        text: 'Judul Layar 1',
        textPosition: 'center' as const,
      },
      {
        id: 'txt2',
        track: 'text' as const,
        layer: 1,
        startSec: 6,
        durationSec: 6,
        sourceType: 'text' as const,
        sourceRef: 'script_section_2',
        text: 'Judul Layar 2',
        textPosition: 'center' as const,
      },
    ],
    knowledgeRefs: [],
    modelRefs: [],
    updatedAt: '2026-11-30T10:00:00.000Z',
  };

  const parsed = EdlProjectSchema.safeParse(legacyEdlRaw);
  assert.equal(parsed.success, true);

  const cues = extractSubtitleCuesFromEdl(parsed.data);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Judul Layar 1');
  assert.equal(cues[0].startSec, 0);
  assert.equal(cues[0].endSec, 6);
  assert.equal(cues[0].fromSentenceTimestamp, undefined);
  assert.equal(cues[1].text, 'Judul Layar 2');
  assert.equal(cues[1].startSec, 6);
  assert.equal(cues[1].endSec, 12);
});

test('subtitles: extractSubtitleCuesFromEdl membaca timestamp per kalimat bila tersedia dan memetakan cue per kalimat', () => {
  const edl = importHistoryToEdl(makeSampleEntry());
  const voiceClips = edl.clips.filter((c) => c.track === 'voice');
  const totalSentences = voiceClips.reduce(
    (sum, v) => sum + (v.sentenceTimestamps?.length ?? 0),
    0
  );
  assert.ok(totalSentences > voiceClips.length, 'Fixture memiliki lebih dari 1 kalimat per section');

  const cues = extractSubtitleCuesFromEdl(edl);
  assert.equal(cues.length, totalSentences);
  assert.equal(cues[0].fromSentenceTimestamp, true);
  assert.equal(cues[0].startSec, voiceClips[0].sentenceTimestamps![0].startSec);
  assert.equal(cues[0].endSec, voiceClips[0].sentenceTimestamps![0].endSec);
  assert.equal(cues[0].text, voiceClips[0].sentenceTimestamps![0].sentence);
});

test('visual sync & resync: shot visual terikat ke rentang kalimat dan ikut tersinkron saat durasi audio TTS diperbarui', () => {
  const edl = {
    ...importHistoryToEdl(makeSampleEntry()),
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
  };
  const visualClips = edl.clips.filter((c) => c.track === 'video' || c.track === 'image');
  assert.ok(visualClips.length > 0);

  const voiceSentences = edl.clips
    .filter((c) => c.track === 'voice')
    .flatMap((v) => v.sentenceTimestamps ?? []);

  for (const vClip of visualClips) {
    assert.ok(vClip.boundSentenceRange, `Shot ${vClip.id} harus terikat rentang kalimat`);
    const sStart = voiceSentences[vClip.boundSentenceRange.startSentenceIndex];
    const sEnd = voiceSentences[vClip.boundSentenceRange.endSentenceIndex];
    assert.ok(sStart && sEnd);
    assert.equal(vClip.startSec, sStart.startSec);
    assert.equal(vClip.durationSec, Math.round((sEnd.endSec - sStart.startSec) * 100) / 100);
  }

  // Simulasikan hasil decode audio TTS untuk klip voice pertama menjadi 8.0 detik (awal 4.0 detik)
  const firstVoice = edl.clips.find((c) => c.track === 'voice')!;
  const resynced = resyncEdlAfterVoiceDurationUpdate(edl, firstVoice.id, 8.0, 8.0);
  const updatedVoice1 = resynced.clips.find((c) => c.id === firstVoice.id)!;
  assert.equal(updatedVoice1.durationSec, 8.0);
  assert.equal(updatedVoice1.ttsMeasuredDurationSec, 8.0);
  assert.equal(updatedVoice1.sentenceTimestamps![0].endSec, 8.0);

  // Klip voice kedua ikut bergeser mulai detik 8.0, dan shot visual ikut tersinkron
  const updatedVoices = resynced.clips.filter((c) => c.track === 'voice');
  assert.equal(updatedVoices[1].startSec, 8.0);
  const updatedVisuals = resynced.clips.filter((c) => c.track === 'video' || c.track === 'image');
  assert.equal(updatedVisuals[0].durationSec, 8.0);
  assert.equal(updatedVisuals[1].startSec, 8.0);

  // QC harus tetap PASS setelah resync
  const qc = runRenderedVideoQc(makeHealthyProbe(resynced), resynced, resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p'));
  assert.equal(qc.verdict, 'PASS');
});

test('mapShotsToSentences mendukung kasus jumlah shot lebih banyak daripada jumlah kalimat', () => {
  const sentences = computeSentenceTimestamps('Kalimat tunggal pendek saja.', 0, 9.0);
  const mapped = mapShotsToSentences(
    [
      { no: 1, durationSec: 3 },
      { no: 2, durationSec: 3 },
      { no: 3, durationSec: 3 },
    ],
    [{ startSec: 0, durationSec: 9, sentenceTimestamps: sentences }]
  );
  assert.equal(mapped.length, 3);
  assert.equal(mapped[0].startSec, 0);
  assert.equal(mapped[0].boundSentenceRange?.startSentenceIndex, 0);
  assert.equal(mapped[2].boundSentenceRange?.endSentenceIndex, 0);
  assert.equal(
    Math.round(mapped.reduce((acc, m) => acc + m.durationSec, 0) * 100) / 100,
    9.0
  );
});

test('musicLibrary: katalog dapat dicek ketersediaannya, mendukung rotasi track, dan bukti lisensi lolos QC (tanpa bukti -> REJECT)', () => {
  assert.equal(hasMusicLibraryTracks(YOUTUBE_AUDIO_LIBRARY_TRACKS), true);
  assert.equal(hasMusicLibraryTracks([]), false);
  assert.equal(selectRotatedMusicTrack([]), null);

  const t1 = selectRotatedMusicTrack(YOUTUBE_AUDIO_LIBRARY_TRACKS, { rotationIndex: 0 })!;
  const t2 = selectRotatedMusicTrack(YOUTUBE_AUDIO_LIBRARY_TRACKS, { lastTrackId: t1.id })!;
  assert.notEqual(t1.id, t2.id);

  const baseEdl = {
    ...importHistoryToEdl(makeSampleEntry()),
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
  };
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  // Musik dengan bukti lisensi lengkap dan ID nyata -> PASS (ID placeholder katalog ditolak)
  const licensedEdl: EdlProject = {
    ...baseEdl,
    clips: [
      ...baseEdl.clips,
      {
        id: 'music_licensed',
        track: 'music',
        layer: 0,
        startSec: 0,
        durationSec: baseEdl.totalDurationSec,
        sourceType: 'asset',
        label: `Musik: ${t1.title}`,
        assetSource: formatMusicLicenseAssetSource(
          applyMusicLicenseEvidence(t1, {
            youtubeAudioLibraryId: 'real-track-123',
            libraryUrl: 'https://studio.youtube.com/audiolibrary',
            downloadedAt: '2026-12-01',
          })
        ),
      },
    ],
  };
  const passQc = runRenderedVideoQc(makeHealthyProbe(licensedEdl), licensedEdl, target);
  assert.equal(passQc.verdict, 'PASS');

  // Musik tanpa bukti lisensi -> REJECT
  const unlicensedEdl: EdlProject = {
    ...baseEdl,
    clips: [
      ...baseEdl.clips,
      {
        id: 'music_unlicensed',
        track: 'music',
        layer: 0,
        startSec: 0,
        durationSec: baseEdl.totalDurationSec,
        sourceType: 'asset',
        label: 'Musik acak',
        assetSource: 'ambient_random.mp3',
      },
    ],
  };
  const failQc = runRenderedVideoQc(makeHealthyProbe(unlicensedEdl), unlicensedEdl, target);
  assert.equal(failQc.verdict, 'REJECT');
  assert.ok(failQc.findings.some((f) => f.category === 'audio' && f.title.includes('Lisensi Musik')));
});

test('sync tolerance QC: subtitle & visual terhadap timestamp TTS dalam batas ±0.5s & drift <=1.0s PASS, di luar batas REJECT', () => {
  const edl = {
    ...importHistoryToEdl(makeSampleEntry()),
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
  };
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');
  const probe = makeHealthyProbe(edl);

  // 1. Pergeseran kecil dalam toleransi (start +0.25s, end -0.1s -> startGap 0.25s <= 0.5s, durGap 0.35s <= 0.5s, drift 0.25s <= 1.0s, tanpa tumpang tindih) -> PASS
  const slightCues = extractSubtitleCuesFromEdl(edl).map((c, idx) =>
    idx === 0 ? { ...c, startSec: c.startSec + 0.25, endSec: c.endSec - 0.1 } : c
  );
  const slightVisualEdl: EdlProject = {
    ...edl,
    clips: edl.clips.map((c) =>
      c.id.startsWith('clip_shot_1_') ? { ...c, startSec: c.startSec + 0.25 } : c
    ),
  };
  const okQc = runRenderedVideoQc(probe, slightVisualEdl, target, slightCues);
  assert.equal(okQc.verdict, 'PASS');

  // 2. Shot visual bergeser >0.5s terhadap kalimat terikatnya -> REJECT
  const badVisualEdl: EdlProject = {
    ...edl,
    clips: edl.clips.map((c) =>
      c.id.startsWith('clip_shot_1_') ? { ...c, startSec: c.startSec + 0.8 } : c
    ),
  };
  const badVisualQc = runRenderedVideoQc(probe, badVisualEdl, target);
  assert.equal(badVisualQc.verdict, 'REJECT');
  assert.ok(badVisualQc.findings.some((f) => f.title.includes('Visual') && f.title.includes('tidak sinkron')));

  // 3. Drift kumulatif subtitle > 1.0s (masing-masing segmen cuma 0.4s < 0.5s, tapi 3 segmen = 1.2s > 1.0s) -> REJECT
  const driftCues = extractSubtitleCuesFromEdl(edl).map((c, idx) =>
    idx < 3 ? { ...c, startSec: c.startSec + 0.4, endSec: c.endSec + 0.4 } : c
  );
  const driftQc = runRenderedVideoQc(probe, edl, target, driftCues);
  assert.equal(driftQc.verdict, 'REJECT');
  assert.ok(driftQc.findings.some((f) => f.category === 'subtitle' && f.title.includes('drift kumulatif')));
});
