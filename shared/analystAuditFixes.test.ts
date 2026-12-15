import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { buildMockAnalyst, FIXTURES } from '../server/providers/mockFixtures';
import { buildSystemPrompt } from '../server/promptBuilder';
import { validateOutput } from '../server/validation';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import { AGENTS } from './agentRegistry';
import {
  analystDataSufficiency,
  analystGateViolation,
  analystOut,
  parseAnalystMetrics,
  type AnalystGateFacts,
  type AnalystOutput,
} from './agentSchemas';
import { buildHouseThresholdsBrief } from './nicheValidationConfig';
import { formatAnalyticsEntriesAsCsv, type VideoAnalyticsEntry } from './analyticsLoop';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import { AnalystView } from '../src/ui/renderers/AnalystView';

const METRICS = [
  'Judul,Platform,Impresi,Retensi 3-5 detik,APV,CTR,Durasi',
  'Video A,youtube_shorts,5000,45%,25%,6%,45',
  'Video B,youtube_shorts,6000,50%,28%,5%,40',
  'Video C,youtube_shorts,7000,40%,22%,7%,50',
].join('\n');

function facts(overrides: Partial<AnalystGateFacts> = {}): AnalystGateFacts {
  return {
    metricsText: METRICS,
    targetPlatform: 'youtube_shorts',
    houseThresholds: buildHouseThresholdsBrief(),
    ...overrides,
  };
}

function validOutput(): AnalystOutput {
  return {
    diagnosis: [
      {
        finding:
          'Retensi 3-5 detik pertama median 45% belum mencapai ambang rumah 60%, penonton banyak berhenti di awal.',
        evidence:
          'Angka retensi awal dari data tempelan 45%, 50%, 40% dengan ambang rumah 60%.',
        confidence: 'medium',
      },
      {
        finding:
          'APV median 25% belum mencapai ambang rumah 30%, isi video belum menahan penonton sampai jauh.',
        evidence: 'Angka APV dari data tempelan 25%, 28%, 22% dengan ambang rumah 30%.',
        confidence: 'medium',
      },
      {
        finding: 'CTR median 6% tercatat dan dibaca terakhir setelah retensi awal dan APV.',
        evidence: 'Angka CTR dari data tempelan 6%, 5%, 7%.',
        confidence: 'medium',
      },
    ],
    recommendations: [
      'Ubah dialog hook 3-5 detik pertama karena retensi awal median 45% di bawah ambang rumah 60%.',
      'Perbaiki pacing isi dan cliffhanger karena APV median 25% di bawah ambang rumah 30%.',
    ],
    testPlan: [
      {
        hypothesis: 'Hook dialog yang lebih spesifik menaikkan retensi awal video berikutnya.',
        change: 'Ubah kalimat pembuka video berikutnya tanpa mengubah bagian lain.',
        sampleSize: '5 video berikutnya',
        duration: '14 hari',
        successMetric: 'Retensi 3-5 detik pertama mencapai ambang rumah 60%.',
      },
    ],
    dataWarnings: [],
    mainConclusion: {
      mainProblem: 'hook',
      summary: 'Masalah utama di hook: retensi awal 45% belum mencapai ambang rumah 60%.',
    },
  };
}

test('Analis audit 1: diagnosis wajib bukti angka data tempelan, tidak generik/duplikat', () => {
  const valid = validOutput();
  assert.equal(analystGateViolation(valid, facts()), null);
  assert.equal(validateOutput('analyst', { json: valid }, { analystFacts: facts() }).ok, true);

  const generic = structuredClone(valid);
  generic.diagnosis[0].finding = 'Konten lebih menarik.';
  assert.match(analystGateViolation(generic, facts()) ?? '', /bermakna spesifik/);

  const noNumber = structuredClone(valid);
  noNumber.diagnosis[0].evidence = 'Retensi awal terlihat lemah dari data yang ditempel user.';
  assert.match(analystGateViolation(noNumber, facts()) ?? '', /mengutip angka persis/);

  const duplicate = structuredClone(valid);
  duplicate.diagnosis[1].finding = duplicate.diagnosis[0].finding;
  assert.match(analystGateViolation(duplicate, facts()) ?? '', /tidak boleh duplikat/);
});

test('Analis audit 2: urutan retensi awal > APV > CTR, metrik ada wajib didiagnosis', () => {
  const valid = validOutput();
  const reordered = structuredClone(valid);
  reordered.diagnosis = [valid.diagnosis[2], valid.diagnosis[0], valid.diagnosis[1]];
  assert.match(analystGateViolation(reordered, facts()) ?? '', /Urutan diagnosis/);

  const missingApv = structuredClone(valid);
  missingApv.diagnosis = [valid.diagnosis[0], valid.diagnosis[2]];
  assert.match(analystGateViolation(missingApv, facts()) ?? '', /wajib mendiagnosis APV/);
});

test('Analis audit 3: ambang rumah config disebut + status lolos/belum benar', () => {
  const valid = validOutput();
  const noThreshold = structuredClone(valid);
  noThreshold.diagnosis[0].finding =
    'Retensi 3-5 detik pertama median 45% belum kuat, penonton banyak berhenti di awal video.';
  noThreshold.diagnosis[0].evidence = 'Angka retensi awal dari data tempelan 45%, 50%, 40%.';
  noThreshold.recommendations[0] =
    'Ubah dialog hook 3-5 detik pertama karena retensi awal median 45% masih lemah.';
  assert.match(analystGateViolation(noThreshold, facts()) ?? '', /ambang rumah 60%/);

  const wrongStatus = structuredClone(valid);
  wrongStatus.diagnosis[0].finding =
    'Retensi 3-5 detik pertama median 45% lolos mencapai ambang rumah 60% dengan baik.';
  assert.match(analystGateViolation(wrongStatus, facts()) ?? '', /belum lolos|tidak boleh menyatakan/);

  // Ambang kosong jujur belum dikonfigurasi, bukan angka pengganti.
  const nullFacts = facts({
    houseThresholds: buildHouseThresholdsBrief({
      minApvPct: null,
      minRetentionEarlyPct: null,
      maxCompetitionScore: null,
    }),
  });
  const mockNull = buildMockAnalyst(nullFacts) as AnalystOutput;
  assert.equal(analystGateViolation(mockNull, nullFacts), null);
  assert.match(
    [...mockNull.diagnosis.map((d) => d.finding), ...mockNull.dataWarnings].join(' '),
    /belum dikonfigurasi/
  );
});

test('Analis audit 4: rekomendasi wajib nyambung angka gagal ambang', () => {
  const valid = validOutput();
  const generic = structuredClone(valid);
  generic.recommendations = ['Buat konten lebih menarik dan konsisten setiap hari.'];
  assert.match(analystGateViolation(generic, facts()) ?? '', /rekomendasi|Rekomendasi/);

  const missingApvRec = structuredClone(valid);
  missingApvRec.recommendations = [valid.recommendations[0]];
  assert.match(
    analystGateViolation(missingApvRec, facts()) ?? '',
    /nyambung angka APV yang gagal ambang/
  );
});

test('Analis audit 5: data sedikit wajib confidence low + belum cukup data', () => {
  const smallFacts = facts({ metricsText: 'Judul,APV\nEpisode A,20%' });
  const mock = buildMockAnalyst(smallFacts) as AnalystOutput;
  assert.equal(analystGateViolation(mock, smallFacts), null);
  assert.equal(mock.mainConclusion?.mainProblem, 'belum_cukup_data');
  assert.match(mock.dataWarnings.join(' '), /belum cukup data/i);
  assert.match(mock.dataWarnings.join(' '), /Retensi 3-5 detik pertama belum tercatat/);

  const overconfident = structuredClone(mock);
  overconfident.diagnosis[0].confidence = 'high';
  assert.match(analystGateViolation(overconfident, smallFacts) ?? '', /confidence.*low/);

  const noWarning = structuredClone(mock);
  noWarning.dataWarnings = noWarning.dataWarnings.filter(
    (warning) => !/belum cukup data/i.test(warning)
  );
  assert.match(analystGateViolation(noWarning, smallFacts) ?? '', /belum cukup data/);
});

test('Analis audit 6: campur platform/format/durasi wajib diperingatkan tidak sebanding', () => {
  const mixedMetrics = [
    'Judul,Platform,Impresi,Retensi 3-5 detik,APV,CTR,Durasi',
    'Video A,youtube_shorts,5000,45%,25%,6%,45',
    'Video B,tiktok,6000,50%,28%,5%,40',
    'Video C,youtube_shorts,7000,40%,22%,7%,300',
  ].join('\n');
  const mixedFacts = facts({ metricsText: mixedMetrics });
  const parsed = parseAnalystMetrics(mixedFacts);
  assert.ok(parsed.mixedDimensions.includes('platform'));
  assert.ok(parsed.mixedDimensions.includes('durasi'));

  const mock = buildMockAnalyst(mixedFacts) as AnalystOutput;
  assert.equal(analystGateViolation(mock, mixedFacts), null);
  assert.match(mock.dataWarnings.join(' '), /tidak sebanding/);

  const noWarning = structuredClone(mock);
  noWarning.dataWarnings = noWarning.dataWarnings.filter(
    (warning) => !/tidak sebanding/i.test(warning)
  );
  assert.match(analystGateViolation(noWarning, mixedFacts) ?? '', /tidak sebanding/);
});

test('Analis audit 7: testPlan wajib satu perubahan, sampel, durasi, target angka', () => {
  const valid = validOutput();

  const noSample = structuredClone(valid);
  delete noSample.testPlan[0].sampleSize;
  assert.match(analystGateViolation(noSample, facts()) ?? '', /sampleSize/);

  const noDuration = structuredClone(valid);
  delete noDuration.testPlan[0].duration;
  assert.match(analystGateViolation(noDuration, facts()) ?? '', /duration/);

  const multiChange = structuredClone(valid);
  multiChange.testPlan[0].change =
    'Ubah kalimat pembuka dan judul video berikutnya sekaligus.';
  assert.match(analystGateViolation(multiChange, facts()) ?? '', /satu perubahan utama/);

  const noTarget = structuredClone(valid);
  noTarget.testPlan[0].successMetric = 'Retensi awal membaik pada video tes berikutnya.';
  assert.match(analystGateViolation(noTarget, facts()) ?? '', /target angka/);

  const wrongTarget = structuredClone(valid);
  wrongTarget.testPlan[0].successMetric = 'Retensi 3-5 detik pertama mencapai 50%.';
  assert.match(analystGateViolation(wrongTarget, facts()) ?? '', /target ambang rumah/);
});

test('Analis audit 8: angka karangan di luar data/ambang ditolak', () => {
  const valid = validOutput();
  const invented = structuredClone(valid);
  invented.diagnosis[2].finding =
    'CTR median 99% tercatat dan dibaca terakhir setelah retensi awal dan APV.';
  assert.match(analystGateViolation(invented, facts()) ?? '', /tidak ada di data tempelan/);

  const inventedRec = structuredClone(valid);
  inventedRec.recommendations[0] =
    'Ubah dialog hook 3-5 detik pertama karena retensi awal 45% bisa naik 88% minggu ini.';
  assert.match(analystGateViolation(inventedRec, facts()) ?? '', /mengarang angka/);
});

test('Analis audit 9: kesimpulan akhir satu baris konsisten + tampil di UI', () => {
  const valid = validOutput();

  const missing = structuredClone(valid);
  delete missing.mainConclusion;
  assert.match(analystGateViolation(missing, facts()) ?? '', /mainConclusion/);

  const wrongProblem = structuredClone(valid);
  wrongProblem.mainConclusion = {
    mainProblem: 'judul',
    summary: 'Masalah utama di judul: CTR 6% perlu diperbaiki lebih dulu.',
  };
  assert.match(analystGateViolation(wrongProblem, facts()) ?? '', /tidak konsisten/);

  const multiline = structuredClone(valid);
  multiline.mainConclusion = {
    mainProblem: 'hook',
    summary: 'Masalah utama di hook.\nRetensi awal 45% belum mencapai ambang 60%.',
  };
  assert.match(analystGateViolation(multiline, facts()) ?? '', /satu baris/);

  const html = renderToString(React.createElement(AnalystView, { data: valid }));
  assert.match(html, /Masalah utama: hook/);
  assert.match(html, /retensi awal 45% belum mencapai ambang rumah 60%/);
  assert.match(html, /5 video berikutnya/);
});

test('Analis mock sadar konteks: lolos gerbang, berlabel simulasi, kesimpulan benar', () => {
  const mock = buildMockAnalyst(facts()) as AnalystOutput;
  assert.equal(analystOut.safeParse(mock).success, true);
  assert.equal(analystGateViolation(mock, facts()), null);
  assert.match(mock.diagnosis[0].finding, /\[SIMULASI MOCK\].*Retensi 3-5 detik pertama median 45%/);
  assert.equal(mock.mainConclusion?.mainProblem, 'hook');
  assert.ok(mock.diagnosis.every((item) => item.confidence === 'low'));

  // APV saja yang gagal -> masalah utama isi.
  const isiFacts = facts({
    metricsText: [
      'Judul,Impresi,Retensi 3-5 detik,APV,CTR',
      'Video A,5000,70%,25%,6%',
      'Video B,6000,72%,28%,5%',
      'Video C,7000,68%,22%,7%',
    ].join('\n'),
  });
  const isiMock = buildMockAnalyst(isiFacts) as AnalystOutput;
  assert.equal(analystGateViolation(isiMock, isiFacts), null);
  assert.equal(isiMock.mainConclusion?.mainProblem, 'isi');

  // Semua ambang tercapai -> tidak ada masalah utama.
  const passFacts = facts({
    metricsText: [
      'Judul,Impresi,Retensi 3-5 detik,APV,CTR',
      'Video A,5000,70%,45%,6%',
      'Video B,6000,72%,48%,5%',
      'Video C,7000,68%,42%,7%',
    ].join('\n'),
  });
  const passMock = buildMockAnalyst(passFacts) as AnalystOutput;
  assert.equal(analystGateViolation(passMock, passFacts), null);
  assert.equal(passMock.mainConclusion?.mainProblem, 'tidak_ada_masalah_utama');

  // Tanpa angka metrik: jujur belum cukup data, tanpa vonis.
  const emptyFacts = facts({ metricsText: 'Belum ada data minggu ini.' });
  const emptyMock = buildMockAnalyst(emptyFacts) as AnalystOutput;
  assert.equal(analystGateViolation(emptyMock, emptyFacts), null);
  assert.equal(emptyMock.mainConclusion?.mainProblem, 'belum_cukup_data');

  assert.equal(analystOut.safeParse(FIXTURES.analyst).success, true);
});

test('Analis prompt: gerbang + mainConclusion masuk tugas dan prompt server', () => {
  const joined = [...AGENTS.analyst.tasks, ...(AGENTS.analyst.examples ?? [])].join('\n');
  assert.match(joined, /mainConclusion/);
  assert.match(joined, /tidak sebanding/);
  assert.match(joined, /sampleSize/);

  const config = DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'analyst')!;
  const prompt = buildSystemPrompt({
    agentId: 'analyst',
    schemaId: 'analyst',
    profile: SAMPLE_PROFILE_FOR_TEST,
    blocks: DEFAULT_KNOWLEDGE,
    config,
    targetPlatform: 'youtube_shorts',
  });
  assert.match(prompt, /GERBANG ANALIS/);
  assert.match(prompt, /mainConclusion satu baris/);
  assert.match(prompt, /retensi 3-5 detik pertama minimal 60%/);
});

test('ANALYTICS-7: CSV catatan tersimpan terbaca gerbang Analis sebagai data tempelan', () => {
  const entry = (id: string, title: string): VideoAnalyticsEntry => ({
    id,
    recordedAt: '2026-12-11T00:00:00.000Z',
    title,
    platform: 'youtube_shorts',
    views: 15400,
    impressions: 5000,
    ctrPercent: 6,
    avgViewPercent: 25,
    retentionEarlyPercent: 45,
    durationSec: 45,
  });
  const entries = [
    entry('m1', 'Video A'),
    { ...entry('m2', 'Video B'), views: 3200, impressions: 6000, ctrPercent: 5, avgViewPercent: 28, retentionEarlyPercent: 50, durationSec: 40 },
    { ...entry('m3', 'Video C'), views: 900, impressions: 7000, ctrPercent: 7, avgViewPercent: 22, retentionEarlyPercent: 40, durationSec: 50 },
  ];
  const csv = formatAnalyticsEntriesAsCsv(entries);
  assert.match(
    csv,
    /^Judul,Platform,Impresi,Tontonan,Retensi 3-5 detik,APV,CTR,Durasi \(detik\)\n/
  );
  assert.ok(csv.includes('Video A,youtube_shorts,5000,15400,45%,25%,6%,45'));

  // Gerbang membaca CSV ini persis seperti data tempelan: jumlah video,
  // tiap metrik, dan median impresi untuk cek kecukupan data.
  const parsed = parseAnalystMetrics({ metricsText: csv });
  assert.equal(parsed.videoCount, 3);
  assert.deepEqual(parsed.values.retentionEarly, [45, 50, 40]);
  assert.deepEqual(parsed.values.apv, [25, 28, 22]);
  assert.deepEqual(parsed.values.ctr, [6, 5, 7]);
  assert.deepEqual(parsed.impressions, [5000, 6000, 7000]);
  const sufficiency = analystDataSufficiency(
    {
      metricsText: csv,
      targetPlatform: 'youtube_shorts',
      houseThresholds: buildHouseThresholdsBrief(),
    },
    parsed
  );
  assert.equal(sufficiency.insufficient, false);

  // Satu video saja = belum cukup data (di bawah minimum 3 video rumah).
  const thinCsv = formatAnalyticsEntriesAsCsv(entries.slice(0, 1));
  const thinParsed = parseAnalystMetrics({ metricsText: thinCsv });
  const thinSufficiency = analystDataSufficiency(
    {
      metricsText: thinCsv,
      targetPlatform: 'youtube_shorts',
      houseThresholds: buildHouseThresholdsBrief(),
    },
    thinParsed
  );
  assert.equal(thinSufficiency.insufficient, true);
  assert.match(thinSufficiency.reasons.join(' '), /baru 1 video dari minimum 3 video/);

  // Kosong -> teks kosong (pemanggil wajib menolak sebelum kirim);
  // lebih dari 50 entri -> dipotong di 50, sama dengan batas ringkasan.
  assert.equal(formatAnalyticsEntriesAsCsv([]), '');
  const many = Array.from({ length: 60 }, (_, i) => entry(`m${i}`, `Video ${i}`));
  assert.equal(formatAnalyticsEntriesAsCsv(many).split('\n').length, 51);

  // Judul berkoma tidak boleh menggeser kolom CSV.
  const tricky = formatAnalyticsEntriesAsCsv([
    { ...entry('m9', 'Video, "Koma"'), retentionEarlyPercent: undefined },
  ]);
  assert.ok(tricky.includes('Video Koma,youtube_shorts,5000,15400,,25%,6%,45'));
  const trickyParsed = parseAnalystMetrics({ metricsText: tricky });
  assert.equal(trickyParsed.videoCount, 1);
  assert.deepEqual(trickyParsed.values.retentionEarly, []);
});
