import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import { importHistoryToEdl, resolveTargetRenderDimensions, type EdlProject } from './edl';
import {
  applyQcAutoFixToEdl,
  evaluateFinalQaBlocking,
  formatOwnMusicLicenseAssetSource,
  hasValidMusicLicenseProof,
  parseFfmpegVolumeStats,
  parseFfprobeJson,
  runRenderedVideoQc,
  validateRenderedOutput,
  type RenderedVideoProbe,
} from './renderQc';
import { generateUploadMetadata } from './uploadMetadata';
import type { HistoryEntry } from './schemas';

function createSampleEdl(platform: 'youtube_shorts' | 'youtube_long' | 'tiktok' = 'youtube_shorts'): EdlProject {
  const entry: HistoryEntry = {
    id: `hist_qc_${platform}`,
    createdAt: '2026-11-30T10:00:00.000Z',
    input: {
      topic: 'Cara Kerja Baterai Solid State',
      targetPlatform: platform,
      includeResearch: false,
    },
    run: {
      id: `run_qc_${platform}`,
      input: {
        topic: 'Cara Kerja Baterai Solid State',
        targetPlatform: platform,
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
            latencyMs: 25,
            output: FIXTURES.scriptwriter,
          },
        },
        visual: {
          status: 'done',
          result: {
            agentId: 'visual',
            providerId: 'mock',
            model: 'mock-sim-v1',
            latencyMs: 25,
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
      platform,
    },
  };

  const edl = importHistoryToEdl(entry);
  return { ...edl, aiLabelConfirmed: true, contentPolicyConfirmed: true };
}

function makeHealthyProbe(
  width: number,
  height: number,
  durationSec: number,
  overrides: Partial<RenderedVideoProbe> = {}
): RenderedVideoProbe {
  return {
    sizeBytes: 245_000,
    containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
    durationSec,
    videoStream: {
      present: true,
      codecName: 'h264',
      width,
      height,
      fps: 24,
      durationSec,
    },
    audioStream: {
      present: true,
      codecName: 'aac',
      sampleRate: 44100,
      channels: 2,
      durationSec,
      meanVolumeDb: -16.2,
      maxVolumeDb: -2.1,
    },
    ...overrides,
  };
}

test('resolveTargetRenderDimensions mendukung 9:16, 16:9, dan 1:1 untuk tier 720p dan 1080p', () => {
  assert.deepEqual(resolveTargetRenderDimensions('youtube_shorts', undefined, '720p'), {
    aspectRatio: '9:16',
    tier: '720p',
    width: 720,
    height: 1280,
    fps: 24,
  });
  assert.deepEqual(resolveTargetRenderDimensions('youtube_long', undefined, '1080p'), {
    aspectRatio: '16:9',
    tier: '1080p',
    width: 1920,
    height: 1080,
    fps: 24,
  });
  assert.deepEqual(resolveTargetRenderDimensions('tiktok', '1:1', '720p'), {
    aspectRatio: '1:1',
    tier: '720p',
    width: 720,
    height: 720,
    fps: 24,
  });
  assert.deepEqual(resolveTargetRenderDimensions('tiktok', '1:1', '1080p'), {
    aspectRatio: '1:1',
    tier: '1080p',
    width: 1080,
    height: 1080,
    fps: 24,
  });
});

test('parseFfprobeJson & parseFfmpegVolumeStats memparsing stream video/audio dan volume dB dengan benar', () => {
  const vol = parseFfmpegVolumeStats([
    '[Parsed_volumedetect_0 @ 0x1] n_samples: 1058400',
    '[Parsed_volumedetect_0 @ 0x1] mean_volume: -18.4 dB',
    '[Parsed_volumedetect_0 @ 0x1] max_volume: -1.5 dB',
  ]);
  assert.equal(vol.meanVolumeDb, -18.4);
  assert.equal(vol.maxVolumeDb, -1.5);

  const probe = parseFfprobeJson(
    JSON.stringify({
      format: { format_name: 'mov,mp4,m4a', duration: '12.040000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 720,
          height: 1280,
          avg_frame_rate: '24/1',
          duration: '12.000000',
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          sample_rate: '44100',
          channels: 2,
          duration: '12.020000',
        },
      ],
    }),
    512000,
    vol
  );

  assert.equal(probe.sizeBytes, 512000);
  assert.equal(probe.durationSec, 12.04);
  assert.equal(probe.videoStream.present, true);
  assert.equal(probe.videoStream.width, 720);
  assert.equal(probe.videoStream.height, 1280);
  assert.equal(probe.videoStream.fps, 24);
  assert.equal(probe.audioStream.present, true);
  assert.equal(probe.audioStream.sampleRate, 44100);
  assert.equal(probe.audioStream.meanVolumeDb, -18.4);
});

test('validateRenderedOutput menerima output valid dan menolak resolusi salah, durasi menyimpang >±2s, 0 byte, atau tanpa audio', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  const okRes = validateRenderedOutput(
    makeHealthyProbe(target.width, target.height, edl.totalDurationSec + 0.4),
    edl,
    target
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.errors.length, 0);

  const zeroBytes = validateRenderedOutput(
    makeHealthyProbe(target.width, target.height, edl.totalDurationSec, { sizeBytes: 0 }),
    edl,
    target
  );
  assert.equal(zeroBytes.ok, false);
  assert.ok(zeroBytes.errors.some((e) => e.includes('0 byte')));

  const wrongRes = validateRenderedOutput(
    makeHealthyProbe(1280, 720, edl.totalDurationSec),
    edl,
    target
  );
  assert.equal(wrongRes.ok, false);
  assert.ok(wrongRes.errors.some((e) => e.includes('Resolusi video')));

  const badDuration = validateRenderedOutput(
    makeHealthyProbe(target.width, target.height, edl.totalDurationSec + 3.5),
    edl,
    target
  );
  assert.equal(badDuration.ok, false);
  assert.ok(badDuration.errors.some((e) => e.includes('toleransi')));

  const noAudio = validateRenderedOutput(
    makeHealthyProbe(target.width, target.height, edl.totalDurationSec, {
      audioStream: { present: false },
    }),
    edl,
    target
  );
  assert.equal(noAudio.ok, false);
  assert.ok(noAudio.errors.some((e) => e.includes('Audio stream')));
});

test('runRenderedVideoQc memberi verdict PASS untuk output sehat serta PASS WITH WARNINGS & REJECT lengkap dengan severity, waktu, dan autoFixable', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  // 1. PASS
  const passReport = runRenderedVideoQc(
    makeHealthyProbe(target.width, target.height, edl.totalDurationSec),
    edl,
    target
  );
  assert.equal(passReport.verdict, 'PASS');
  assert.equal(passReport.findings.length, 0);

  // 2. PASS WITH WARNINGS (kliping audio)
  const warnProbe = makeHealthyProbe(target.width, target.height, edl.totalDurationSec, {
    audioStream: {
      present: true,
      codecName: 'aac',
      sampleRate: 44100,
      channels: 2,
      durationSec: edl.totalDurationSec,
      meanVolumeDb: -14,
      maxVolumeDb: -0.1,
    },
  });
  const warnReport = runRenderedVideoQc(warnProbe, edl, target);
  assert.equal(warnReport.verdict, 'PASS WITH WARNINGS');
  assert.ok(warnReport.findings.length >= 1);
  for (const f of warnReport.findings) {
    assert.ok(f.severity === 'low' || f.severity === 'medium');
    assert.ok(typeof f.timeSec === 'number');
    assert.ok(/^\d{2}:\d{2}\.\d$/.test(f.timecode));
    assert.equal(typeof f.autoFixable, 'boolean');
  }

  // 3. REJECT (resolusi salah, durasi meleset >2s, audio hilang, atau subtitle di luar durasi video)
  const rejectReport = runRenderedVideoQc(
    makeHealthyProbe(1280, 720, edl.totalDurationSec + 4, {
      audioStream: { present: false },
    }),
    edl,
    target
  );
  assert.equal(rejectReport.verdict, 'REJECT');
  assert.ok(rejectReport.findings.some((f) => f.severity === 'high' && f.category === 'resolution'));
  assert.ok(rejectReport.findings.some((f) => f.severity === 'high' && f.category === 'duration'));
  assert.ok(rejectReport.findings.some((f) => f.severity === 'high' && f.category === 'audio'));
});

test('applyQcAutoFixToEdl memperbaiki level audio dan normalisasi pada EDL', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  const brokenEdl: EdlProject = {
    ...edl,
    trackAudio: {
      ...edl.trackAudio,
      voice: { volume: 1.5, muted: true },
    },
  };

  let probe = makeHealthyProbe(target.width, target.height, edl.totalDurationSec, {
    audioStream: {
      present: true,
      codecName: 'aac',
      sampleRate: 44100,
      channels: 2,
      durationSec: edl.totalDurationSec,
      meanVolumeDb: -36,
      maxVolumeDb: -10,
    },
  });

  let report = runRenderedVideoQc(probe, brokenEdl, target);
  assert.equal(report.verdict, 'PASS WITH WARNINGS');

  let fixedEdl = brokenEdl;
  for (const finding of report.findings) {
    if (finding.autoFixable) {
      fixedEdl = applyQcAutoFixToEdl(fixedEdl, finding, probe.durationSec);
    }
  }

  // Simulasikan render ulang dengan audio level normal setelah auto-fix
  probe = makeHealthyProbe(target.width, target.height, fixedEdl.totalDurationSec);
  const recheck = runRenderedVideoQc(probe, fixedEdl, target);
  assert.equal(recheck.verdict, 'PASS');
  assert.equal(fixedEdl.trackAudio?.voice?.muted, false);
});

test('RenderQc (f) missing music license proof -> REJECT', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  // Add music clip without valid license proof (generic http url)
  const musicEdl: EdlProject = {
    ...edl,
    clips: [
      ...edl.clips,
      {
        id: 'music_1',
        track: 'music',
        startSec: 0,
        durationSec: 10,
        sourceType: 'asset',
        assetSource: 'http://example.com/unlicensed.mp3',
        layer: 0,
      },
    ],
  };

  const probe = makeHealthyProbe(target.width, target.height, musicEdl.totalDurationSec);
  const report = runRenderedVideoQc(probe, musicEdl, target);
  assert.equal(report.verdict, 'REJECT');
  assert.ok(report.findings.some((f) => f.category === 'audio' && f.title.includes('Lisensi Musik')));
});

test('RenderQc (g) subtitle desync > 0.5s or cumulative drift > 1.0s -> REJECT / high severity finding', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  // Offset text clips significantly from voice clips (>0.5s gap and >1.0s cumulative drift)
  const desyncEdl: EdlProject = {
    ...edl,
    clips: edl.clips.map((c) => {
      if (c.track === 'text') {
        return { ...c, startSec: c.startSec + 1.2 };
      }
      return c;
    }),
  };

  const probe = makeHealthyProbe(target.width, target.height, desyncEdl.totalDurationSec);
  const report = runRenderedVideoQc(probe, desyncEdl, target);
  assert.equal(report.verdict, 'REJECT');
  assert.ok(report.findings.some((f) => f.category === 'subtitle' && f.severity === 'high'));
});

test('RenderQc unconfirmed aiLabelConfirmed or contentPolicyConfirmed -> REJECT / high severity finding', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  const unconfirmedEdl: EdlProject = {
    ...edl,
    aiLabelConfirmed: false,
    contentPolicyConfirmed: false,
  };
  const probe = makeHealthyProbe(target.width, target.height, unconfirmedEdl.totalDurationSec);
  const report1 = runRenderedVideoQc(probe, unconfirmedEdl, target);
  assert.equal(report1.verdict, 'REJECT');
  assert.ok(report1.findings.some((f) => f.title.includes('Label Konten Sintetis')));
  assert.ok(report1.findings.some((f) => f.title.includes('Kebijakan Konten AI')));

  const confirmedEdl: EdlProject = {
    ...edl,
    aiLabelConfirmed: true,
    contentPolicyConfirmed: true,
  };
  const report2 = runRenderedVideoQc(probe, confirmedEdl, target);
  assert.equal(report2.verdict, 'PASS');
});

test('RenderQc & UploadMetadata: audio TTS mock valid untuk pipeline (PASS WITH WARNINGS, tidak diblokir) tetapi wajib mencatat warning bukan suara asli', () => {
  const edl = createSampleEdl('youtube_shorts');
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');

  const mockTtsEdl: EdlProject = {
    ...edl,
    ttsModelRef: {
      providerId: 'mock',
      model: 'mock-sim-v1',
      voice: 'alloy',
    },
    clips: edl.clips.map((c) =>
      c.track === 'voice'
        ? {
            ...c,
            sourceType: 'asset',
            assetId: 'asset_mock_1',
            label: `[SIMULASI MOCK] ${c.label ?? c.id}`,
            assetSource: '[SIMULASI MOCK] Audio placeholder sunyi lokal — bukan suara narasi asli',
            isMockTts: true,
          }
        : c
    ),
  };

  const probe = makeHealthyProbe(target.width, target.height, mockTtsEdl.totalDurationSec);
  const report = runRenderedVideoQc(probe, mockTtsEdl, target);
  assert.equal(report.verdict, 'PASS WITH WARNINGS');
  assert.ok(
    report.findings.some(
      (f) => f.category === 'audio' && f.title.toLowerCase().includes('audio narasi mock — bukan suara asli')
    )
  );

  const blocking = evaluateFinalQaBlocking({ qcReport: report, edl: mockTtsEdl });
  assert.equal(blocking.blocked, false);

  const metadata = generateUploadMetadata({
    title: mockTtsEdl.title,
    platform: mockTtsEdl.targetPlatform,
    edl: mockTtsEdl,
  });
  assert.equal(metadata.hasMockTtsAudio, true);
  assert.ok(metadata.copyPasteBlock.includes('bukan suara narasi asli'));
});

test('Prioritas 1 QC: adegan >1 dialog sah (subtitle satu adegan) tidak selalu REJECT', () => {
  const base = createSampleEdl('youtube_shorts');
  const edl: EdlProject = {
    ...base,
    totalDurationSec: 6,
    clips: [
      {
        id: 'shot1', track: 'video', layer: 0, startSec: 0, durationSec: 6,
        sourceType: 'asset', assetId: 'asset_video_1', label: 'Adegan 1',
        sourceRef: 'production_shot_1', productionShotNo: 1,
      },
      {
        id: 'dlg1', track: 'voice', layer: 0, startSec: 0, durationSec: 3,
        sourceType: 'asset', assetId: 'asset_dlg_1', text: 'Halo, apa kabar?',
        sourceRef: 'production_shot_1_dialogue_1', productionShotNo: 1, audioKind: 'dialogue',
        sentenceTimestamps: [{ sentence: 'Halo, apa kabar?', startSec: 0, endSec: 3, durationSec: 3 }],
      },
      {
        id: 'dlg2', track: 'voice', layer: 0, startSec: 3, durationSec: 3,
        sourceType: 'asset', assetId: 'asset_dlg_2', text: 'Baik, terima kasih.',
        sourceRef: 'production_shot_1_dialogue_2', productionShotNo: 1, audioKind: 'dialogue',
        sentenceTimestamps: [{ sentence: 'Baik, terima kasih.', startSec: 3, endSec: 6, durationSec: 3 }],
      },
      {
        id: 'sub1', track: 'text', layer: 1, startSec: 0, durationSec: 6,
        sourceType: 'text', text: 'Halo, apa kabar? Baik, terima kasih.', textPosition: 'bottom',
        sourceRef: 'production_shot_1_dialogue_1', productionShotNo: 1,
      },
    ],
  };
  const target = resolveTargetRenderDimensions('youtube_shorts', '9:16', '720p');
  const report = runRenderedVideoQc(makeHealthyProbe(target.width, target.height, 6), edl, target);
  assert.notEqual(report.verdict, 'REJECT', JSON.stringify(report.findings));
  assert.equal(report.findings.filter((f) => f.severity === 'high').length, 0, JSON.stringify(report.findings));
});

test('musik sendiri: pernyataan hak milik + ID + tanggal lolos, klaim tanpa bukti tidak', () => {
  const recorded = formatOwnMusicLicenseAssetSource({
    assetId: 'asset_musik_sendiri_1',
    uploadedAt: '2026-12-11',
  });
  assert.ok(recorded.includes('Musik sendiri'), recorded);
  assert.ok(recorded.includes('hak milik pengunggah'), recorded);
  assert.equal(hasValidMusicLicenseProof(recorded), true, recorded);

  // Tanpa frasa hak milik pengunggah = bukan bukti.
  assert.equal(
    hasValidMusicLicenseProof('Musik sendiri | ID: asset_musik_sendiri_1 | Dibuat: 2026-12-11'),
    false
  );
  // Tanpa ID/tanggal asli = bukan bukti.
  assert.equal(
    hasValidMusicLicenseProof(
      'Musik sendiri | Sumber: file diunggah user, hak milik pengunggah | ID: x | Dibuat: 2026-12-11'
    ),
    false
  );
  assert.equal(
    hasValidMusicLicenseProof(
      'Musik sendiri | Sumber: file diunggah user, hak milik pengunggah | ID: asset_musik_sendiri_1 | Dibuat: kemarin'
    ),
    false
  );
});
