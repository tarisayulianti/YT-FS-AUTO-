import assert from 'node:assert/strict';
import test from 'node:test';
import { visualAuditViolation, type VisualOutput } from './agentSchemas';
import {
  buildMockProductionPlan,
  directorShotPromptProblems,
  type ActorProfile,
} from './production';

const SCRIPT = {
  script: [
    { section: 'Hook', durationSec: 4, narration: 'Kenapa chat itu dibalas tengah malam?' },
    { section: 'Isi', durationSec: 7, narration: 'Dia mengaku hanya curhat soal kerjaan.' },
    { section: 'Akhir', durationSec: 7, narration: 'Pesan baru masuk, makasih semalam.' },
  ],
};

const ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  referencePhotos: [{ assetId: 'actor-raka-primary', role: 'primary' }],
  consentConfirmed: true,
};

function baseVisual(): VisualOutput {
  return {
    shotList: [
      {
        no: 1,
        visual: 'Close-up layar ponsel menyala di kafe kecil malam hari',
        assetSource: 'Rekaman layar ponsel dibuat sendiri, aset orisinal',
        durationSec: 4,
      },
      {
        no: 2,
        visual: 'Medium shot aktor defensif menggeleng di meja kafe',
        assetSource: 'Gambar kunci shot dua dari foto referensi aktor, belum dibuat',
        durationSec: 7,
      },
      {
        no: 3,
        visual: 'Notifikasi pesan baru muncul saat aktor menoleh kaget',
        assetSource: 'Animasi notifikasi ponsel dibuat sendiri, aset orisinal',
        durationSec: 7,
      },
    ],
    voiceDirection: 'Tempo dialog natural, jeda singkat sebelum pengakuan, emosi defensif jelas.',
    editingGuide: ['Cut bersih mengikuti giliran dialog dan reaksi aktor.'],
    variationNotes: ['Variasikan lokasi dan sudut kamera antar episode berikutnya.'],
  };
}

test('Audit Sutradara 1/3/4: shot list selaras naskah, spesifik, tidak duplikat/statis', () => {
  assert.equal(visualAuditViolation(baseVisual(), { script: SCRIPT }), null);

  const wrongCount = baseVisual();
  wrongCount.shotList.pop();
  assert.match(visualAuditViolation(wrongCount, { script: SCRIPT }) ?? '', /Jumlah shot/);

  const wrongDuration = baseVisual();
  wrongDuration.shotList[1].durationSec = 5;
  assert.match(visualAuditViolation(wrongDuration, { script: SCRIPT }) ?? '', /durationSec shot 2/);

  const generic = baseVisual();
  generic.shotList[0].visual = 'Visual menarik';
  generic.shotList[0].assetSource = 'Footage stok';
  assert.match(visualAuditViolation(generic, { script: SCRIPT }) ?? '', /Visual shot 1/);

  const genericSource = baseVisual();
  genericSource.shotList[0].assetSource = 'Video dari internet tanpa keterangan';
  assert.match(visualAuditViolation(genericSource, { script: SCRIPT }) ?? '', /sumber\/lisensi spesifik|sumber internet generik/);

  const duplicate = baseVisual();
  duplicate.shotList[1].visual = duplicate.shotList[0].visual;
  duplicate.shotList[1].assetSource = duplicate.shotList[0].assetSource;
  assert.match(visualAuditViolation(duplicate, { script: SCRIPT }) ?? '', /duplikat/);

  const statis = baseVisual();
  statis.shotList[1].visual =
    'Close-up layar ponsel menyala di kafe kecil malam hari sekali';
  assert.match(visualAuditViolation(statis, { script: SCRIPT }) ?? '', /nyaris identik|slideshow statis/);
});

test('Audit Sutradara 5: voiceDirection/editingGuide/variationNotes bermakna', () => {
  const genericVoice = baseVisual();
  genericVoice.voiceDirection = 'Suara bagus dan menarik.';
  assert.match(visualAuditViolation(genericVoice, { script: SCRIPT }) ?? '', /voiceDirection/);

  const genericEditing = baseVisual();
  genericEditing.editingGuide = ['Edit yang bagus.'];
  assert.match(visualAuditViolation(genericEditing, { script: SCRIPT }) ?? '', /editingGuide/);

  const genericVariation = baseVisual();
  genericVariation.variationNotes = ['Variasikan saja.'];
  assert.match(visualAuditViolation(genericVariation, { script: SCRIPT }) ?? '', /variationNotes/);
});

test('Audit Sutradara 6: atribut gaya terstruktur wajib tercermin', () => {
  const styleSummary = {
    camera: { value: 'Medium close-up statis dorong masuk perlahan', confidence: 'high', source: 'manual' },
    lighting: { value: 'Cahaya lampu kafe hangat dari samping', confidence: 'high', source: 'manual' },
    costume: { value: 'Pakaian kasual harian polos tanpa logo', confidence: 'high', source: 'manual' },
    keyframePromptTemplate: {
      value: 'Vertikal 9:16 {aktor} kostum {kostum} ekspresi {emosi} {aksi} di {lokasi} kamera medium close-up cahaya lampu kafe hangat tanpa tangan cacat',
      confidence: 'high',
      source: 'manual',
    },
    imageToVideoPromptTemplate: {
      value: 'Gerakan dari gambar kunci mengikuti dialog kamera dorong masuk perlahan wajah kostum cahaya tetap',
      confidence: 'high',
      source: 'manual',
    },
  };
  assert.match(
    visualAuditViolation(baseVisual(), { script: SCRIPT, styleSummary }) ?? '',
    /styleApplied/
  );

  const applied = baseVisual();
  applied.styleApplied = {
    camera: styleSummary.camera.value,
    lighting: styleSummary.lighting.value,
    costume: styleSummary.costume.value,
    keyframePromptTemplate: styleSummary.keyframePromptTemplate.value,
    imageToVideoPromptTemplate: styleSummary.imageToVideoPromptTemplate.value,
    applicationNote: 'Kamera medium close-up, cahaya lampu kafe, kostum kasual, template gaya diterapkan.',
  };
  assert.match(
    visualAuditViolation(applied, { script: SCRIPT, styleSummary }) ?? '',
    /tercermin/
  );

  const styleText = Object.values(styleSummary).map((attr) => attr.value).join('; ');
  applied.shotList = applied.shotList.map((shot) => ({
    ...shot,
    visual: `${shot.visual}; ${styleText}`,
  }));
  assert.equal(visualAuditViolation(applied, { script: SCRIPT, styleSummary }), null);
});

test('Audit Sutradara 9/10: prompt cocok kostum/emosi/lokasi/aksi/rasio dan larangan lengkap', () => {
  const plan = buildMockProductionPlan([ACTOR], { script: SCRIPT });
  const shot = plan.shots[0];
  assert.deepEqual(
    directorShotPromptProblems(shot, { actors: [ACTOR], aspectRatio: plan.aspectRatio }),
    []
  );

  const wrongWardrobe = {
    ...shot,
    keyframePrompt: shot.keyframePrompt.replaceAll(ACTOR.wardrobe, 'gaun merah pesta'),
  };
  assert.ok(
    directorShotPromptProblems(wrongWardrobe, { actors: [ACTOR], aspectRatio: '9:16' }).some(
      (problem) => /kostum aktor/.test(problem)
    )
  );

  const wrongContext = {
    ...shot,
    location: 'Pantai siang cerah',
    emotion: 'bahagia melompat gembira',
    dialogue: [{ actorId: 'raka', text: 'Halo', emotion: 'bahagia melompat gembira' }],
  };
  const contextProblems = directorShotPromptProblems(wrongContext, {
    actors: [ACTOR],
    aspectRatio: '16:9',
  });
  assert.ok(contextProblems.some((problem) => /emosi wajib cocok/.test(problem)));
  assert.ok(contextProblems.some((problem) => /lokasi wajib cocok/.test(problem)));
  assert.ok(contextProblems.some((problem) => /rasio format target 16:9/.test(problem)));

  const weakI2v = {
    ...shot,
    imageToVideoPrompt:
      'Vertikal 9:16 wajah konsisten dari foto referensi, kamera medium shot, gerakan berjalan jauh, ekspresi berubah.',
  };
  const i2vProblems = directorShotPromptProblems(weakI2v, {
    actors: [ACTOR],
    aspectRatio: '9:16',
  });
  assert.ok(i2vProblems.some((problem) => /kostum tetap/.test(problem)));
  assert.ok(i2vProblems.some((problem) => /cahaya tetap/.test(problem)));
  assert.ok(i2vProblems.some((problem) => /larangan belum lengkap/.test(problem)));
  assert.ok(i2vProblems.some((problem) => /gerakan wajib cocok aksi/.test(problem)));
});

test('Audit Sutradara 13: revisi wajib berbeda dan menyentuh issue visual', () => {
  const previous = baseVisual();
  const issue = {
    relatedAgent: 'visual',
    problem: 'Shot pembuka terlalu gelap dan wajah aktor tidak terlihat',
    fix: 'Terangi wajah aktor dengan cahaya lampu kafe dari samping',
  };
  const facts = {
    script: SCRIPT,
    revisionFeedback: { issues: [issue], previousOutput: previous },
  };

  assert.match(visualAuditViolation(baseVisual(), facts) ?? '', /revisionApplied/);

  const unchanged = baseVisual();
  unchanged.revisionApplied = {
    addressedIssues: [issue.problem],
    changes: ['Wajah aktor diterangi cahaya lampu kafe dari samping.'],
  };
  assert.match(visualAuditViolation(unchanged, facts) ?? '', /wajib berbeda/);

  const revised = baseVisual();
  revised.shotList[0].visual =
    'Close-up wajah aktor terang oleh cahaya lampu kafe dari samping, layar ponsel menyala';
  revised.revisionApplied = {
    addressedIssues: [issue.problem],
    changes: ['Wajah aktor diterangi cahaya lampu kafe dari samping pada shot pembuka.'],
  };
  assert.equal(visualAuditViolation(revised, facts), null);
});
