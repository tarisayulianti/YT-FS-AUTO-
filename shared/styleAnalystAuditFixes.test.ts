import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeStyleAnalystConfidence,
  normalizeStyleAnalystTemplates,
  styleAnalystGateViolation,
  styleAnalystOut,
  type StyleAnalystGateFacts,
  type StyleAnalystOutput,
} from './agentSchemas';
import { AGENTS } from './agentRegistry';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import { buildMockStyleAnalyst, FIXTURES } from '../server/providers/mockFixtures';
import { validateOutput } from '../server/validation';
import { buildSystemPrompt } from '../server/promptBuilder';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';

const attr = (value: string) => ({
  value,
  confidence: 'high' as const,
  source: 'model' as const,
  evidenceType: 'direct_visual' as const,
});

function validOutput(): StyleAnalystOutput {
  return {
    suggestedName: 'Drama Kafe Malam Hangat',
    oneLineSummary:
      'Medium close-up statis, cahaya lampu kafe hangat, pakaian kasual harian polos.',
    attributes: {
      rhythm: {
        value: { pattern: 'Cut mengikuti giliran dialog aktor', avgShotSec: null, cutsPerMin: null },
        confidence: 'high',
        source: 'model',
        evidenceType: 'direct_visual',
      },
      hookVisual: attr('Close-up layar chat menyala terang'),
      color: {
        value: { mood: 'Hangat malam kafe', dominantColors: ['#1F1147', '#FFD166'] },
        confidence: 'high',
        source: 'model',
        evidenceType: 'direct_visual',
      },
      onScreenText: attr('Teks konflik singkat di bawah'),
      subtitle: attr('Subtitle putih kontras di bawah'),
      assets: attr('Aktor drama di kafe kecil'),
      composition: attr('Dua aktor bergantian medium close-up'),
      transitions: attr('Cut bersih antar dialog aktor'),
      audio: attr('Piano lembut rendah di latar'),
      thumbnail: attr('Wajah aktor kaget gelembung chat'),
      camera: attr('Medium close-up statis, dorong masuk perlahan saat pengakuan'),
      lighting: attr('Cahaya lampu kafe hangat dari samping, latar malam gelap'),
      costume: attr('Pakaian kasual harian polos tanpa logo'),
      keyframePromptTemplate: attr(
        'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya lampu kafe hangat dari samping, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah'
      ),
      imageToVideoPromptTemplate: attr(
        'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera dorong masuk perlahan, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah/morphing'
      ),
    },
  };
}

function facts(overrides: Partial<StyleAnalystGateFacts> = {}): StyleAnalystGateFacts {
  return {
    referenceType: 'description',
    descriptionText:
      'Drama kafe malam medium close-up statis, cahaya lampu kafe hangat dari samping, pakaian kasual harian polos, piano lembut rendah.',
    hasVisualEvidence: false,
    ...overrides,
  };
}

test('Gaya 1: atribut kamera/cahaya/kostum generik ditolak, spesifik lolos', () => {
  assert.equal(styleAnalystGateViolation(validOutput(), facts()), null);
  const genericCamera = validOutput();
  genericCamera.attributes.camera = attr('Kamera bagus');
  assert.match(styleAnalystGateViolation(genericCamera, facts()) ?? '', /kamera wajib spesifik/);
  const genericLighting = validOutput();
  genericLighting.attributes.lighting = attr('Cahaya hangat');
  assert.match(styleAnalystGateViolation(genericLighting, facts()) ?? '', /cahaya wajib spesifik/);
  const genericCostume = validOutput();
  genericCostume.attributes.costume = attr('Kostum bagus sekali');
  assert.match(styleAnalystGateViolation(genericCostume, facts()) ?? '', /kostum wajib spesifik/);
});

test('Gaya 2: belum teramati/tebakan confidence bukan low dinormalisasi low, bukan ditolak', () => {
  // Kasus persis kegagalan live: ritme tebakan confidence medium/high.
  for (const confidence of ['medium', 'high'] as const) {
    const rhythmGuess = validOutput();
    rhythmGuess.attributes.rhythm = {
      value: {
        pattern: 'Belum teramati dari referensi',
        avgShotSec: null,
        cutsPerMin: null,
      },
      confidence,
      source: 'model',
      evidenceType: 'guess',
    };
    const validated = validateOutput(
      'styleAnalyst',
      { json: rhythmGuess },
      { styleAnalystFacts: facts() }
    );
    assert.equal(validated.ok, true, `ritme guess ${confidence} harus lulus ternormalisasi`);
    if (validated.ok) {
      const data = validated.data as StyleAnalystOutput;
      assert.equal(data.attributes.rhythm.confidence, 'low');
      assert.equal(data.attributes.rhythm.evidenceType, 'guess');
    }
    // Output asal model tidak diubah; normalisasi menghasilkan salinan.
    assert.equal(rhythmGuess.attributes.rhythm.confidence, confidence);
  }

  // Atribut sejenis: belum teramati high + tebakan medium sekaligus.
  const mixed = validOutput();
  mixed.attributes.lighting = {
    value: 'Belum teramati dari referensi',
    confidence: 'high',
    source: 'model',
    evidenceType: 'direct_visual',
  };
  mixed.attributes.audio = {
    value: 'Piano lembut rendah di latar',
    confidence: 'medium',
    source: 'model',
    evidenceType: 'guess',
  };
  mixed.oneLineSummary = 'Medium close-up statis dan pakaian kasual harian polos.';
  mixed.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya {cahaya}, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah'
  );
  mixed.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera {kamera}, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah'
  );
  const normalized = normalizeStyleAnalystConfidence(mixed);
  assert.equal(normalized.attributes.lighting.confidence, 'low');
  assert.equal(normalized.attributes.lighting.evidenceType, 'guess');
  assert.equal(normalized.attributes.audio.confidence, 'low');
  assert.equal(styleAnalystGateViolation(normalized, facts()), null);
  assert.equal(
    validateOutput('styleAnalyst', { json: mixed }, { styleAnalystFacts: facts() }).ok,
    true
  );

  // Yang tetap ditolak: atribut generik walau ditandai tebakan.
  const genericGuess = validOutput();
  genericGuess.attributes.camera = {
    value: 'Kamera bagus',
    confidence: 'high',
    source: 'model',
    evidenceType: 'guess',
  };
  const genericValidated = validateOutput(
    'styleAnalyst',
    { json: genericGuess },
    { styleAnalystFacts: facts() }
  );
  assert.equal(genericValidated.ok, false);
  if (!genericValidated.ok) {
    assert.match(genericValidated.reason, /kamera wajib spesifik/);
  }
});

test('Gaya 3+4: template wajib placeholder dan larangan lengkap', () => {
  const missingPlaceholder = validOutput();
  missingPlaceholder.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, di {lokasi}, kamera medium close-up, cahaya lampu kafe hangat, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah'
  );
  assert.match(
    styleAnalystGateViolation(missingPlaceholder, facts()) ?? '',
    /placeholder \{aksi\}/
  );

  const missingBan = validOutput();
  missingBan.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya lampu kafe hangat, tanpa teks acak, wajah tidak berubah'
  );
  assert.match(styleAnalystGateViolation(missingBan, facts()) ?? '', /tangan cacat/);

  const missingContinuity = validOutput();
  missingContinuity.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera dorong masuk perlahan, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah'
  );
  assert.match(
    styleAnalystGateViolation(missingContinuity, facts()) ?? '',
    /wajah\/kostum\/cahaya tetap/
  );
});

test('Gaya 5: atribut belum teramati tidak masuk template sebagai fakta', () => {
  const output = validOutput();
  output.attributes.lighting = {
    value: 'Belum teramati dari referensi',
    confidence: 'low',
    source: 'model',
    evidenceType: 'guess',
  };
  output.oneLineSummary = 'Medium close-up statis dan pakaian kasual harian polos.';
  assert.match(
    styleAnalystGateViolation(output, facts()) ?? '',
    /template gambar kunci memuat cahaya sebagai fakta/
  );

  output.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera medium close-up, cahaya {cahaya}, tanpa tangan cacat, tanpa teks acak, wajah tidak berubah'
  );
  output.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera {kamera}, wajah/kostum/cahaya tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah'
  );
  assert.equal(styleAnalystGateViolation(output, facts()), null);
});

test('Gaya 6: penanda bukti wajib dan cocok bukti yang diberikan', () => {
  const missing = validOutput() as unknown as Record<string, unknown>;
  delete ((missing.attributes as Record<string, Record<string, unknown>>).camera).evidenceType;
  assert.equal(styleAnalystOut.safeParse(missing).success, false);

  assert.match(
    styleAnalystGateViolation(validOutput(), facts({ descriptionText: '' })) ?? '',
    /Tanpa gambar, metrik, atau deskripsi bukti/
  );

  const fakeMetric = validOutput();
  fakeMetric.attributes.rhythm = {
    value: { pattern: 'Cut mengikuti giliran dialog aktor', avgShotSec: 4, cutsPerMin: 15 },
    confidence: 'medium',
    source: 'local_metric',
    evidenceType: 'local_metric',
  };
  assert.match(styleAnalystGateViolation(fakeMetric, facts()) ?? '', /metrik lokal tidak diberikan/);

  const withMetrics = facts({
    localMetrics: {
      avgShotSec: 4,
      estimatedCutsPerMin: 15,
      dominantColors: ['#1F1147', '#FFD166'],
      sampledDurationSec: 60,
      denseFrameCount: 20,
    },
  });
  fakeMetric.attributes.color = {
    value: { mood: 'Hangat malam kafe', dominantColors: ['#1F1147', '#FFD166'] },
    confidence: 'medium',
    source: 'local_metric',
    evidenceType: 'local_metric',
  };
  assert.equal(styleAnalystGateViolation(fakeMetric, withMetrics), null);
});

test('Gaya 7: suggestedName generik ditolak', () => {
  const output = validOutput();
  output.suggestedName = 'Gaya 1';
  assert.match(styleAnalystGateViolation(output, facts()) ?? '', /suggestedName wajib bermakna/);
});

test('Gaya 8: link tanpa bukti wajib belum teramati, mock jujur', () => {
  const linkFacts = facts({
    referenceType: 'youtube_link',
    youtubeUrl: 'https://www.youtube.com/watch?v=contoh',
    descriptionText: '',
    hasVisualEvidence: false,
  });
  assert.match(
    styleAnalystGateViolation(validOutput(), linkFacts) ?? '',
    /cuma link tanpa gambar/
  );

  const mock = buildMockStyleAnalyst(linkFacts) as StyleAnalystOutput;
  assert.equal(styleAnalystGateViolation(mock, { ...linkFacts, isMockSimulation: true }), null);
  assert.match(mock.attributes.camera.value, /Belum teramati/);
  assert.match(mock.oneLineSummary ?? '', /Belum teramati/);
  assert.equal(
    validateOutput(
      'styleAnalyst',
      { json: mock },
      { styleAnalystFacts: { ...linkFacts, isMockSimulation: true } }
    ).ok,
    true
  );
});

test('Gaya 9: ringkasan satu baris wajib konsisten atribut teramati', () => {
  const missing = validOutput();
  delete missing.oneLineSummary;
  assert.match(styleAnalystGateViolation(missing, facts()) ?? '', /oneLineSummary/);

  const multiline = validOutput();
  multiline.oneLineSummary = 'Medium close-up statis.\nCahaya lampu kafe hangat.';
  assert.match(styleAnalystGateViolation(multiline, facts()) ?? '', /satu baris/);

  const inconsistent = validOutput();
  inconsistent.oneLineSummary = 'Animasi cerah warna neon futuristik bergerak cepat.';
  assert.match(styleAnalystGateViolation(inconsistent, facts()) ?? '', /oneLineSummary/);

  const viewSource = readFileSync(
    new URL('../src/ui/renderers/StyleProfileView.tsx', import.meta.url),
    'utf8'
  );
  assert.match(viewSource, /Ringkasan Gaya:/);
  assert.match(viewSource, /Bukti:/);
});

test('Gaya mock berbukti + prompt gerbang selaras', () => {
  const mockFacts = facts({ isMockSimulation: true });
  const mock = buildMockStyleAnalyst(mockFacts) as StyleAnalystOutput;
  assert.equal(styleAnalystGateViolation(mock, mockFacts), null);
  assert.equal(styleAnalystOut.safeParse(FIXTURES.styleAnalyst).success, true);
  assert.match(mock.oneLineSummary ?? '', /\[SIMULASI MOCK\]/);

  const joined = [...AGENTS.style_analyst.tasks, ...(AGENTS.style_analyst.examples ?? [])].join('\n');
  assert.match(joined, /evidenceType/);
  assert.match(joined, /oneLineSummary/);
  assert.match(joined, /link tanpa bukti/);

  const config = DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'style_analyst')!;
  const prompt = buildSystemPrompt({
    agentId: 'style_analyst',
    schemaId: 'styleAnalyst',
    profile: SAMPLE_PROFILE_FOR_TEST,
    blocks: DEFAULT_KNOWLEDGE,
    config,
  });
  assert.match(prompt, /GERBANG ANALIS GAYA/);
  assert.match(prompt, /oneLineSummary satu baris/);
});

test('Gaya faceless: tanpa wajah lulus, beraktor tanpa wajah tetap gagal', () => {
  const faceless = validOutput();
  faceless.suggestedName = 'Tutorial Layar Neon Tanpa Muka';
  faceless.oneLineSummary =
    'Demo layar statis cahaya neon biru, subjek objek teknologi tanpa muka presenter.';
  faceless.attributes.assets = attr('Demo layar dan objek teknologi tanpa muka presenter');
  faceless.attributes.composition = attr('Subjek objek di tengah bingkai demo layar');
  faceless.attributes.camera = attr('Kamera statis demo layar, dorong masuk perlahan');
  faceless.attributes.lighting = attr('Cahaya neon biru dari samping, latar gelap');
  faceless.attributes.costume = {
    value: 'Belum teramati dari referensi',
    confidence: 'low',
    source: 'model',
    evidenceType: 'guess',
  };
  faceless.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, {subjek} {aksi} di {lokasi}, tanpa muka/wajah, kamera statis demo layar, cahaya neon biru dari samping, tanpa tangan cacat, tanpa teks acak'
  );
  faceless.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {subjek} {aksi} di {lokasi}, tanpa muka/wajah, kamera dorong masuk perlahan, subjek tetap, cahaya tetap, komposisi tetap, tanpa tangan cacat, tanpa teks acak'
  );
  const facelessFacts = facts({
    referenceType: 'youtube_link',
    youtubeUrl: 'https://youtube.com/@aifamily115',
    descriptionText: 'TANPA MUKA/FACELESS',
    hasVisualEvidence: true,
  });
  assert.equal(styleAnalystGateViolation(faceless, facelessFacts), null);
  assert.match(faceless.attributes.imageToVideoPromptTemplate.value, /tanpa muka/);
  assert.match(faceless.attributes.imageToVideoPromptTemplate.value, /subjek tetap/);

  // Observasi model sendiri faceless juga cukup walau deskripsi kosong.
  assert.equal(
    styleAnalystGateViolation(faceless, facts({ descriptionText: 'Tutorial teknologi layar' })),
    null
  );

  // Template faceless yang masih memaksakan wajah tetap ditolak jelas.
  const forcedFace = structuredClone(faceless);
  forcedFace.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {subjek} {aksi} di {lokasi}, tanpa muka/wajah, wajah tetap, subjek tetap, cahaya tetap, komposisi tetap, tanpa tangan cacat, tanpa teks acak'
  );
  assert.match(
    styleAnalystGateViolation(forcedFace, facelessFacts) ?? '',
    /faceless tidak boleh memaksakan wajah tetap/
  );

  // Beraktor: template tanpa wajah tetap tetap gagal seperti sebelumnya.
  const actorNoFace = validOutput();
  actorNoFace.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera dorong masuk perlahan, subjek tetap, cahaya tetap, komposisi tetap, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah'
  );
  assert.match(
    styleAnalystGateViolation(actorNoFace, facts()) ?? '',
    /wajah\/kostum\/cahaya tetap/
  );
});

test('Normalisasi template: frasa baku ditambah server-side, generik/wajah tetap tetap ditolak', () => {
  const facelessFacts = facts({
    referenceType: 'youtube_link',
    youtubeUrl: 'https://youtube.com/@aifamily115?si=3NUBMqm9BNH_sUQs',
    descriptionText: 'TANPA MUKA/FACELESS',
    hasVisualEvidence: true,
  });
  const facelessBase = () => {
    const output = validOutput();
    output.suggestedName = 'Tutorial Layar Neon Tanpa Muka';
    output.oneLineSummary =
      'Demo layar statis cahaya neon biru, subjek objek teknologi tanpa muka presenter.';
    output.attributes.assets = attr('Demo layar dan objek teknologi tanpa muka presenter');
    output.attributes.composition = attr('Subjek objek di tengah bingkai demo layar');
    output.attributes.camera = attr('Kamera statis demo layar, dorong masuk perlahan');
    output.attributes.lighting = attr('Cahaya neon biru dari samping, latar gelap');
    output.attributes.costume = {
      value: 'Belum teramati dari referensi',
      confidence: 'low',
      source: 'model',
      evidenceType: 'guess',
    };
    output.attributes.keyframePromptTemplate = attr(
      'Vertikal 9:16, {subjek} {aksi} di {lokasi}, tanpa muka/wajah, kamera statis demo layar, cahaya neon biru dari samping, tanpa tangan cacat, tanpa teks acak'
    );
    return output;
  };

  // Kasus persis live: isi gaya benar, frasa kontinuitas faceless lupa
  // ditulis model (juga sesudah retry) -> kalimat baku ditambahkan.
  const missingContinuity = facelessBase();
  missingContinuity.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {subjek} {aksi} di {lokasi}, tanpa muka/wajah, kamera dorong masuk perlahan, tanpa tangan cacat, tanpa teks acak'
  );
  assert.match(
    styleAnalystGateViolation(missingContinuity, facelessFacts) ?? '',
    /Template image-to-video faceless wajib subjek\/objek tetap/
  );
  const validated = validateOutput(
    'styleAnalyst',
    { json: missingContinuity },
    { styleAnalystFacts: facelessFacts }
  );
  assert.equal(validated.ok, true, 'faceless kurang frasa baku harus lulus ternormalisasi');
  if (validated.ok) {
    const data = validated.data as StyleAnalystOutput;
    assert.match(
      data.attributes.imageToVideoPromptTemplate.value,
      /Subjek\/objek tetap, cahaya tetap, komposisi tetap, tanpa wajah\.$/
    );
    // Isi gaya asal tidak diubah, hanya kalimat penutup ditambahkan.
    assert.match(
      data.attributes.imageToVideoPromptTemplate.value,
      /^Gerakan dari gambar kunci \{subjek\}/
    );
  }
  // Output asal model tidak diubah; normalisasi menghasilkan salinan.
  assert.doesNotMatch(
    missingContinuity.attributes.imageToVideoPromptTemplate.value,
    /Subjek\/objek tetap/
  );

  // Placeholder subjek/aksi/lokasi yang kurang juga ditambahkan.
  const missingPlaceholders = facelessBase();
  missingPlaceholders.attributes.keyframePromptTemplate = attr(
    'Vertikal 9:16, demo layar teknologi neon biru di studio gelap, tanpa muka/wajah, kamera statis demo layar, cahaya neon biru dari samping, tanpa tangan cacat, tanpa teks acak'
  );
  missingPlaceholders.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan demo layar teknologi neon biru, tanpa muka/wajah, kamera dorong masuk perlahan, tanpa tangan cacat, tanpa teks acak'
  );
  const normalizedPlaceholders = normalizeStyleAnalystTemplates(
    missingPlaceholders,
    facelessFacts
  );
  for (const template of [
    normalizedPlaceholders.attributes.keyframePromptTemplate.value,
    normalizedPlaceholders.attributes.imageToVideoPromptTemplate.value,
  ]) {
    assert.match(template, /\{subjek\}/);
    assert.match(template, /\{aksi\}/);
    assert.match(template, /\{lokasi\}/);
  }
  assert.equal(styleAnalystGateViolation(normalizedPlaceholders, facelessFacts), null);

  // Beraktor kurang wajah/kostum/cahaya tetap: kalimat baku aktor ditambah.
  const actorMissing = validOutput();
  actorMissing.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {aktor} kostum {kostum}, ekspresi {emosi}, {aksi} di {lokasi}, kamera dorong masuk perlahan, tanpa tangan cacat, tanpa teks acak, tanpa wajah berubah'
  );
  const actorValidated = validateOutput(
    'styleAnalyst',
    { json: actorMissing },
    { styleAnalystFacts: facts() }
  );
  assert.equal(actorValidated.ok, true);
  if (actorValidated.ok) {
    const data = actorValidated.data as StyleAnalystOutput;
    assert.match(
      data.attributes.imageToVideoPromptTemplate.value,
      /Wajah tetap, kostum tetap, cahaya tetap\.$/
    );
  }

  // Template kosong/generik tidak diselamatkan normalisasi.
  for (const generic of ['', 'Video bagus menarik']) {
    const genericOutput = facelessBase();
    genericOutput.attributes.imageToVideoPromptTemplate = attr(generic);
    const genericValidated = validateOutput(
      'styleAnalyst',
      { json: genericOutput },
      { styleAnalystFacts: facelessFacts }
    );
    assert.equal(genericValidated.ok, false, `template "${generic}" harus tetap ditolak`);
  }

  // Faceless memaksakan wajah tetap sebagai subjek utama tetap ditolak.
  const forcedFace = facelessBase();
  forcedFace.attributes.imageToVideoPromptTemplate = attr(
    'Gerakan dari gambar kunci {subjek} {aksi} di {lokasi}, tanpa muka/wajah, wajah tetap, tanpa tangan cacat, tanpa teks acak'
  );
  const forcedValidated = validateOutput(
    'styleAnalyst',
    { json: forcedFace },
    { styleAnalystFacts: facelessFacts }
  );
  assert.equal(forcedValidated.ok, false);
  if (!forcedValidated.ok) {
    assert.match(forcedValidated.reason, /faceless tidak boleh memaksakan wajah tetap/);
  }
});
