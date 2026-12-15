import assert from 'node:assert/strict';
import test from 'node:test';
import { ProductionPlanSchema, StrictProductionPlanSchema } from './production';

const plan = {
  title: 'Chat Terakhir',
  genre: 'drama percintaan',
  aspectRatio: '9:16',
  targetDurationSec: 15,
  actors: [
    {
      id: 'raka',
      characterName: 'Raka',
      appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
      wardrobe: 'Kaos hitam dan jaket denim',
      referencePhotos: [{ assetId: 'actor-raka-primary', role: 'primary', angle: 'front' }],
      consentConfirmed: true,
    },
  ],
  shots: [1, 2, 3].map((shotNo) => ({
    shotNo,
    actorIds: ['raka'],
    location: 'Kamar kos malam hari',
    emotion: 'cemas',
    action: 'Menatap layar ponsel',
    camera: 'close-up vertikal, zoom perlahan',
    keyframePrompt: 'Raka menatap ponsel di kamar kos',
    imageToVideoPrompt: 'Raka menghela napas dan menunduk',
    dialogue: [{ actorId: 'raka', text: 'Kenapa cuma dibaca?', emotion: 'kecewa' }],
    soundEffects: ['notifikasi ponsel pelan'],
    musicDirection: 'piano lembut melankolis',
    subtitleText: 'Kenapa cuma dibaca?',
    transition: 'cut',
    durationSec: 5,
  })),
  editor: {
    engine: 'ffmpeg',
    subtitleStyle: 'putih tebal, aman dari UI Shorts',
    pacing: 'potongan mengikuti dialog',
  },
  audio: {
    provider: 'elevenlabs',
    dialogue: true,
    soundEffects: true,
    music: true,
    wordTimestamps: true,
  },
};

test('rencana produksi aktor valid diterima', () => {
  assert.equal(ProductionPlanSchema.safeParse(plan).success, true);
});

test('rencana produksi menolak aktor tanpa izin dan durasi tidak cocok', () => {
  const invalid = structuredClone(plan);
  invalid.actors[0].consentConfirmed = false as never;
  invalid.targetDurationSec = 20;
  assert.equal(ProductionPlanSchema.safeParse(invalid).success, false);
});

test('rencana produksi menolak aktor shot yang tidak terdaftar', () => {
  const invalid = structuredClone(plan);
  invalid.shots[0].actorIds = ['orang-asing'];
  assert.equal(ProductionPlanSchema.safeParse(invalid).success, false);
});

import {
  buildMockProductionPlan,
  episodeMusicPrompt,
  normalizeDialogueText,
  validateProductionPlanDialogue,
  validateProductionPlanPacing,
  type ActorProfile,
} from './production';

const ACTOR: ActorProfile = {
  id: 'raka',
  characterName: 'Raka',
  appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
  wardrobe: 'Kaos hitam dan jaket denim',
  referencePhotos: [{ assetId: 'actor-raka-primary', role: 'primary', angle: 'front' }],
  consentConfirmed: true,
};

const SCRIPT_45 = {
  hooks: ['Kenapa detail kecil ini bekerja?'],
  script: [
    { section: 'Hook', durationSec: 4, narration: '[SIMULASI MOCK] Kenapa detail kecil ini bekerja?', onScreenText: 'Mekanisme' },
    { section: 'Konteks', durationSec: 11, narration: '[SIMULASI MOCK] Kebanyakan orang hanya melihat hasil akhirnya saja, padahal ada aturan teknis yang menjaga semuanya tetap stabil.', onScreenText: 'Bukan Kebetulan' },
    { section: 'Inti', durationSec: 23, narration: '[SIMULASI MOCK] Pertama, sistem memfilter masukan awal. Kedua, komponen utama menyeimbangkan beban agar tidak terjadi kesalahan berulang.', onScreenText: '2 Tahap' },
    { section: 'Penutup', durationSec: 7, narration: '[SIMULASI MOCK] Jadi, setiap detail kecil dirancang untuk keandalan.', onScreenText: 'Komentar' },
  ],
  estimatedDurationSec: 45,
};

test('rencana mock dibangun dari naskah: dialog potongan narasi, bukan template drama', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], {
    script: SCRIPT_45,
    shotList: [{ visual: '[SIMULASI MOCK] Close-up objek sehari-hari', durationSec: 4 }],
  });
  const narration = normalizeDialogueText(SCRIPT_45.script.map((s) => s.narration).join(' '));
  for (const shot of mockPlan.shots) {
    assert.ok(shot.dialogue.length >= 1, 'tiap shot wajib dialog');
    for (const line of shot.dialogue) {
      assert.ok(line.text.includes('[SIMULASI MOCK]'));
      assert.ok(
        narration.includes(normalizeDialogueText(line.text)),
        `dialog harus potongan narasi: ${line.text}`
      );
    }
  }
  assert.equal(mockPlan.genre.includes('drama percintaan'), false);
  assert.equal(validateProductionPlanDialogue(SCRIPT_45, { productionPlan: mockPlan }).ok, true);
});

test('rencana mock 45 detik: 7-9 shot, maks 7 detik, hook maks 5 detik, total pas', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45 });
  assert.ok(mockPlan.shots.length >= 7 && mockPlan.shots.length <= 9, `shot=${mockPlan.shots.length}`);
  assert.ok(mockPlan.shots[0].durationSec <= 5);
  for (const shot of mockPlan.shots) assert.ok(shot.durationSec <= 7, `shot ${shot.shotNo}=${shot.durationSec}`);
  assert.equal(mockPlan.shots.reduce((sum, s) => sum + s.durationSec, 0), 45);
  assert.equal(mockPlan.targetDurationSec, 45);
});

test('aksi dan SFX mock diturunkan dari dialog/lokasi shot, bukan berpasangan/rotasi', () => {
  const script = {
    hooks: ['Jam 11 malam, dia masih online.'],
    script: [
      { section: 'Hook', durationSec: 4, narration: 'Jam 11 malam, dia masih online. Tapi chatku cuma dibaca.', onScreenText: 'Dibaca' },
      { section: 'Kafe', durationSec: 20, narration: 'Di kafe kemarin dia bilang aku beda. Tiga bulan setiap hari kami bicara.', onScreenText: 'Beda' },
      { section: 'Penutup', durationSec: 21, narration: 'Ternyata dia sudah punya pacar. Aku cuma teman, katanya.', onScreenText: 'Cuma Teman' },
    ],
    estimatedDurationSec: 45,
  };
  const shotList = [
    { visual: 'Kamar kos malam hari, menatap ponsel', durationSec: 4 },
    { visual: 'Kafe kecil, dua cangkir di meja', durationSec: 20 },
    { visual: 'Teras rumah sore hari', durationSec: 21 },
  ];
  const mockPlan = buildMockProductionPlan([ACTOR], { script, shotList });
  const actions = mockPlan.shots.map((s) => s.action);
  assert.equal(new Set(actions).size, actions.length, 'aksi tiap shot unik substansi');
  assert.ok(actions.some((a) => a.includes('ponsel')), actions.join(' | '));
  for (const shot of mockPlan.shots) {
    assert.ok(!shot.action.includes('fokus dialog'), shot.action);
    assert.ok(shot.soundEffects.length >= 1);
  }
  const allSfx = mockPlan.shots.flatMap((s) => s.soundEffects).join(' | ');
  assert.ok(allSfx.includes('notifikasi ponsel'), allSfx);
  assert.ok(allSfx.includes('kafe'), allSfx);
  const kafeShots = mockPlan.shots.filter((s) => s.location.toLowerCase().includes('kafe'));
  assert.ok(kafeShots.length >= 1 && kafeShots.every((s) => s.soundEffects.join(' ').includes('kafe')));
});

test('validasi menolak dialog di luar naskah, menerima beda tanda baca/label', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45 });
  const karangan = structuredClone(mockPlan);
  karangan.shots[0].dialogue[0].text = 'Kenapa cuma dibaca?';
  assert.equal(validateProductionPlanDialogue(SCRIPT_45, { productionPlan: karangan }).ok, false);

  const bedaTandaBaca = structuredClone(mockPlan);
  bedaTandaBaca.shots[0].dialogue[0].text = 'kenapa detail kecil ini bekerja';
  assert.equal(validateProductionPlanDialogue(SCRIPT_45, { productionPlan: bedaTandaBaca }).ok, true);
});

test('rencana mock tanpa naskah tetap valid dan shot pendek', () => {
  const mockPlan = buildMockProductionPlan([ACTOR]);
  assert.ok(mockPlan.shots.length >= 7 && mockPlan.shots.length <= 9);
  assert.ok(mockPlan.shots[0].durationSec <= 5);
  assert.ok(mockPlan.shots.every((s) => s.durationSec <= 7 && s.dialogue.length >= 1));
});

test('Prioritas 2 pacing model asli: shot 15 detik, hook >5 detik, dan shot tanpa dialog ditolak skema', () => {
  const shotPanjang = structuredClone(plan);
  shotPanjang.shots[1].durationSec = 15;
  shotPanjang.targetDurationSec = 25;
  assert.equal(StrictProductionPlanSchema.safeParse(shotPanjang).success, false);
  // Skema simpan legacy tetap menerima rencana lama (EDL/riwayat tidak invalid).
  assert.equal(ProductionPlanSchema.safeParse(shotPanjang).success, true);
  assert.equal(
    validateProductionPlanPacing({ productionPlan: shotPanjang as never }).ok,
    false
  );

  const hookPanjang = structuredClone(plan);
  hookPanjang.shots[0].durationSec = 6;
  hookPanjang.shots[2].durationSec = 4;
  assert.equal(StrictProductionPlanSchema.safeParse(hookPanjang).success, false);

  const tanpaDialog = structuredClone(plan);
  tanpaDialog.shots[1].dialogue = [];
  assert.equal(StrictProductionPlanSchema.safeParse(tanpaDialog).success, false);
  assert.equal(
    validateProductionPlanPacing({ productionPlan: tanpaDialog as never }).ok,
    false
  );

  // Rencana yang sesuai (termasuk mock) tidak ikut tertolak.
  assert.equal(validateProductionPlanPacing({ productionPlan: plan as never }).ok, true);
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45 });
  assert.equal(validateProductionPlanPacing({ productionPlan: mockPlan }).ok, true);
  assert.equal(StrictProductionPlanSchema.safeParse(mockPlan).success, true);
});

test('Prioritas 2 mock pacing edge: gabungan shot dan target minimum tetap maks 7/hook 5 detik', () => {
  const banyakSegmen = {
    script: [
      { section: 'Hook', durationSec: 4, narration: 'Kenapa chat ini belum dibalas juga?', onScreenText: 'Hook' },
      ...Array.from({ length: 12 }, (_, i) => ({
        section: `Isi ${i + 1}`,
        durationSec: 56 / 12,
        narration: `Bagian ${i + 1} menjelaskan alasan yang sebenarnya terjadi kemarin.`,
        onScreenText: `Isi ${i + 1}`,
      })),
    ],
    estimatedDurationSec: 60,
  };
  const plan60 = buildMockProductionPlan([ACTOR], { script: banyakSegmen });
  assert.equal(StrictProductionPlanSchema.safeParse(plan60).success, true);
  assert.ok(plan60.shots[0].durationSec <= 5);
  assert.ok(plan60.shots.every((s) => s.durationSec <= 7 && s.dialogue.length >= 1));
  assert.equal(plan60.targetDurationSec, 60);

  const naskahPendek = {
    script: [
      { section: 'Hook', durationSec: 2, narration: 'Tunggu dulu.', onScreenText: 'Hook' },
      { section: 'Isi', durationSec: 3, narration: 'Ini alasannya.', onScreenText: 'Isi' },
      { section: 'Penutup', durationSec: 2, narration: 'Sudah jelas?', onScreenText: 'Akhir' },
    ],
    estimatedDurationSec: 7,
  };
  const planPendek = buildMockProductionPlan([ACTOR], { script: naskahPendek });
  assert.equal(StrictProductionPlanSchema.safeParse(planPendek).success, true);
  assert.ok(planPendek.shots.every((s) => s.durationSec <= 7 && s.dialogue.length >= 1));
});

test('Bolong mock 1: dialog dipotong di batas frasa, bukan tengah frasa', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45 });
  const dialogues = mockPlan.shots.map((s) =>
    s.dialogue[0].text.replace('[SIMULASI MOCK] ', '')
  );
  // Regresi temuan tinjauan: potongan tengah frasa ini tidak boleh muncul.
  assert.equal(dialogues.some((d) => d.endsWith('sistem memfilter')), false);
  assert.equal(dialogues.some((d) => d.startsWith('masukan awal')), false);
  assert.ok(dialogues.includes('Pertama, sistem memfilter masukan awal.'));
  // Setiap batas potong adalah batas frasa: dialog berakhir tanda baca,
  // atau dialog berikutnya dimulai kata pembuka anak kalimat.
  const starters = ['agar', 'padahal', 'yang', 'dan', 'karena', 'tetapi', 'lalu'];
  dialogues.forEach((dialogue, i) => {
    if (i === dialogues.length - 1) return;
    const nextFirstWord = dialogues[i + 1].split(/\s+/)[0].toLowerCase();
    assert.ok(
      /[,.;:!?]$/.test(dialogue) || starters.includes(nextFirstWord),
      `batas dialog ${i + 1}->${i + 2} tengah frasa: "${dialogue}" / "${dialogues[i + 1]}"`
    );
  });
  // Seluruh narasi tetap ter-cover persis dan validasi dialog lolos.
  assert.equal(
    normalizeDialogueText(dialogues.join(' ')),
    normalizeDialogueText(SCRIPT_45.script.map((s) => s.narration).join(' '))
  );
  assert.equal(validateProductionPlanDialogue(SCRIPT_45, { productionPlan: mockPlan }).ok, true);
});

test('Bolong mock 2+3: lokasi tempat (bukan nama segmen) dan aksi bervariasi per shot', () => {
  const shotList = [
    { visual: '[SIMULASI MOCK] Close-up objek sehari-hari', durationSec: 4 },
    { visual: '[SIMULASI MOCK] Diagram alur dua kolom', durationSec: 11 },
    { visual: '[SIMULASI MOCK] Animasi langkah demi langkah', durationSec: 23 },
    { visual: '[SIMULASI MOCK] Ringkasan di latar gelap', durationSec: 7 },
  ];
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45, shotList });
  const sectionNames = SCRIPT_45.script.map((s) => s.section);
  for (const shot of mockPlan.shots) {
    assert.equal(shot.location.includes('Segmen'), false, `lokasi nama segmen: ${shot.location}`);
    for (const name of sectionNames) {
      assert.equal(shot.location.includes(name), false, `lokasi memuat segmen ${name}`);
    }
    assert.match(shot.location, /\[SIMULASI MOCK\] .*(netral|Ruang|Teras|Kafe|Kamar|Taman)/);
  }
  const actions = mockPlan.shots.map((s) => s.action);
  assert.equal(new Set(actions).size, actions.length, `aksi berulang: ${actions.join(' | ')}`);

  // Shot list yang menyebut tempat dipakai sebagai lokasi.
  const withPlace = buildMockProductionPlan([ACTOR], {
    script: SCRIPT_45,
    shotList: [{ visual: '[SIMULASI MOCK] Aktor duduk di kafe kecil menatap ponsel', durationSec: 45 }],
  });
  assert.ok(withPlace.shots.every((s) => s.location.includes('Kafe')));
});

test('Bolong mock 4: satu arahan musik episode, prompt musik tidak mengulang 8 arahan', () => {
  const mockPlan = buildMockProductionPlan([ACTOR], { script: SCRIPT_45 });
  const directions = new Set(mockPlan.shots.map((s) => s.musicDirection));
  assert.equal(directions.size, 1, `arahan musik beda-beda: ${[...directions].join(' | ')}`);
  const prompt = episodeMusicPrompt(mockPlan.shots);
  assert.equal(prompt, mockPlan.shots[0].musicDirection);
  assert.equal(prompt.includes(';'), false);
  // Arahan sama yang berulang dari rencana lama juga tidak digandakan.
  assert.equal(
    episodeMusicPrompt([
      { musicDirection: 'piano lembut' },
      { musicDirection: 'piano lembut' },
      { musicDirection: ' piano lembut ' },
    ]),
    'piano lembut'
  );
});
