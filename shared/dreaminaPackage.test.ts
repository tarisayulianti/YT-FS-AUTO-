import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  PackagingOutput,
  ScriptwriterOutput,
  VisualOutput,
} from './agentSchemas';
import { DREAMINA_UNLIMITED_PROMO, isDreaminaPromoActive } from './dreaminaConfig';
import {
  buildDreaminaPackageEntries,
  createStoredZip,
  dreaminaPackageFilename,
  dreaminaPackageReadiness,
} from './dreaminaPackage';

const script = {
  hooks: ['Dia bilang cuma teman, tapi chat tengah malam?', 'Hook dua', 'Hook tiga'],
  script: [
    {
      section: 'Hook',
      durationSec: 5,
      narration: 'Dia bilang cuma teman, tapi chat tengah malam?',
      onScreenText: 'Cuma Teman?',
      dialogue: [
        {
          actorId: 'yonk',
          text: 'Dia bilang cuma teman, tapi chat tengah malam?',
          emotion: 'curiga',
        },
      ],
    },
  ],
  cta: 'Menurut kamu lanjut?',
  estimatedDurationSec: 5,
} as ScriptwriterOutput;

const visual = {
  shotList: [
    {
      no: 1,
      visual: 'Pria menatap ponsel di kafe malam',
      assetSource: 'gambar kunci',
      durationSec: 5,
    },
  ],
  voiceDirection: 'tempo pelan',
  editingGuide: ['potong cepat'],
  variationNotes: ['variasi bebas'],
  productionPlan: {
    title: 'Chat Terakhir',
    genre: 'drama percintaan',
    aspectRatio: '9:16',
    targetDurationSec: 5,
    actors: [
      {
        id: 'yonk',
        characterName: 'Yonk',
        appearance: 'pria Indonesia',
        wardrobe: 'kaos hitam',
        referencePhotos: [{ assetId: 'foto-1', role: 'primary' }],
        consentConfirmed: true,
      },
    ],
    shots: [
      {
        shotNo: 1,
        actorIds: ['yonk'],
        referencePhotos: [
          { actorId: 'yonk', assetId: 'foto-1', role: 'primary' },
        ],
        location: 'kafe malam',
        emotion: 'curiga',
        action: 'menatap ponsel',
        camera: 'close-up vertikal 9:16',
        keyframePrompt: 'Gambar kunci vertikal 9:16 pria kaos hitam menatap ponsel di kafe.',
        imageToVideoPrompt: 'Gerakan pelan menatap ponsel, kostum tetap, cahaya tetap.',
        dialogue: [
          {
            actorId: 'yonk',
            text: 'Dia bilang cuma teman, tapi chat tengah malam?',
            emotion: 'curiga',
          },
        ],
        soundEffects: ['notifikasi ponsel'],
        musicDirection: 'piano lembut',
        subtitleText: 'Cuma Teman?',
        transition: 'cut',
        durationSec: 5,
      },
    ],
    editor: {
      engine: 'ffmpeg',
      subtitleStyle: 'putih sederhana',
      pacing: 'cepat',
    },
    audio: {
      provider: 'elevenlabs',
      dialogue: true,
      soundEffects: true,
      music: true,
      wordTimestamps: true,
    },
  },
} as unknown as VisualOutput;

const packaging = {
  titles: ['Cuma Teman Tapi Chat Tengah Malam?', 'Judul 2', 'Judul 3', 'Judul 4', 'Judul 5'],
  thumbnailConcepts: [
    { mainText: 'CUMA TEMAN?', visualElements: 'wajah curiga', colors: 'hitam kuning' },
    { mainText: 'CHAT TENGAH MALAM', visualElements: 'ponsel menyala', colors: 'biru putih' },
  ],
  captions: ['Dia bilang cuma teman. Tapi kenapa chat tengah malam?', 'Caption dua'],
  keywords: ['drama', 'chat', 'teman', 'cemburu', 'shorts'],
  hashtags: ['#drama', '#shorts', '#chat'],
  playlistSuggestion: 'Chat Terakhir',
} as PackagingOutput;

test('paket Dreamina berisi langkah, naskah, prompt, packaging, dan gambar kunci', () => {
  const entries = buildDreaminaPackageEntries({
    title: packaging.titles[0],
    script,
    visual,
    packaging,
    now: new Date('2026-12-15T00:00:00Z'),
    keyframes: [
      { shotNo: 1, filename: 'adegan-01.png', bytes: new Uint8Array([1, 2, 3]) },
    ],
  });
  assert.deepEqual(
    entries.map((entry) => entry.name),
    [
      '00-langkah-manual-dreamina.md',
      '01-naskah-final.md',
      '02-prompt-per-adegan.md',
      '03-packaging.md',
      'gambar-kunci/adegan-01.png',
    ]
  );
  const text = entries
    .slice(0, 4)
    .map((entry) => new TextDecoder().decode(entry.bytes))
    .join('\n');
  assert.match(text, /Seedance 2\.0 Fast/);
  assert.match(text, /sakelar \*\*Tanpa batas\*\*/);
  assert.match(text, /20 Desember 2026 pukul 00:59 WIB/);
  assert.match(text, /Dia bilang cuma teman/);
  assert.match(text, /Prompt Video Seedance/);
  assert.match(text, /9:16, durasi 5 detik/);
  assert.match(text, /#drama #shorts #chat/);
  assert.match(text, /gambar-kunci\/adegan-01\.png/);

  const zip = createStoredZip(entries);
  assert.equal(zip[0], 0x50); // P
  assert.equal(zip[1], 0x4b); // K
  assert.match(new TextDecoder().decode(zip), /01-naskah-final\.md/);
  assert.equal(
    dreaminaPackageFilename(packaging.titles[0]),
    'paket-dreamina-cuma-teman-tapi-chat-tengah-malam.zip'
  );
});

test('paket Dreamina jujur bila gambar kunci belum ada', () => {
  const entries = buildDreaminaPackageEntries({ script, visual, packaging });
  const text = entries
    .map((entry) => new TextDecoder().decode(entry.bytes))
    .join('\n');
  assert.match(text, /BELUM ADA gambar kunci/);
  assert.equal(entries.some((entry) => entry.name.startsWith('gambar-kunci/')), false);
});

test('download paket Dreamina disabled dengan alasan bila naskah/rencana belum ada', () => {
  assert.deepEqual(dreaminaPackageReadiness({}), {
    ready: false,
    reason: 'Belum ada naskah final. Jalankan pipeline sampai Penulis Naskah selesai dulu.',
  });
  assert.equal(dreaminaPackageReadiness({ script }).ready, false);
  assert.match(dreaminaPackageReadiness({ script }).reason, /rencana adegan/);
  assert.equal(dreaminaPackageReadiness({ script, visual }).ready, true);
  assert.throws(
    () => buildDreaminaPackageEntries({ script }),
    /rencana adegan/
  );
});


function multiScript(narrations: string[]): ScriptwriterOutput {
  return {
    ...script,
    script: narrations.map((narration, i) => ({
      section: `Bagian ${i + 1}`,
      durationSec: 5,
      narration,
      onScreenText: `Teks ${i + 1}`,
      dialogue: [],
    })),
  } as ScriptwriterOutput;
}

function multiShotVisual(count: number): VisualOutput {
  const baseShot = (visual.productionPlan as { shots: Array<Record<string, unknown>> }).shots[0];
  return {
    ...visual,
    productionPlan: {
      ...visual.productionPlan,
      shots: Array.from({ length: count }, (_, i) => ({
        ...baseShot,
        shotNo: i + 1,
        dialogue: [],
      })),
    },
  } as unknown as VisualOutput;
}

function scriptFileOf(input: Parameters<typeof buildDreaminaPackageEntries>[0]): string {
  const entry = buildDreaminaPackageEntries(input).find((e) => e.name === '01-naskah-final.md')!;
  return new TextDecoder().decode(entry.bytes);
}

const countOf = (text: string, needle: string) => text.split(needle).length - 1;

test('pemetaan adegan: 3 bagian naskah + 5 shot, tiap narasi muncul tepat sekali (tidak diulang)', () => {
  const text = scriptFileOf({
    script: multiScript(['NARASI-SATU', 'NARASI-DUA', 'NARASI-TIGA']),
    visual: multiShotVisual(5),
    now: new Date('2026-12-15T00:00:00Z'),
  });
  for (const n of ['NARASI-SATU', 'NARASI-DUA', 'NARASI-TIGA']) {
    assert.equal(countOf(text, n), 1, `${n} harus muncul tepat sekali`);
  }
});

test('pemetaan adegan: 3 bagian naskah + 2 shot, tidak ada bagian yang hilang', () => {
  const text = scriptFileOf({
    script: multiScript(['NARASI-SATU', 'NARASI-DUA', 'NARASI-TIGA']),
    visual: multiShotVisual(2),
    now: new Date('2026-12-15T00:00:00Z'),
  });
  for (const n of ['NARASI-SATU', 'NARASI-DUA', 'NARASI-TIGA']) {
    assert.equal(countOf(text, n), 1, `${n} harus muncul tepat sekali`);
  }
});

test('pemetaan adegan: jumlah bagian sama dengan jumlah shot tetap satu-satu', () => {
  const text = scriptFileOf({
    script: multiScript(['NARASI-SATU', 'NARASI-DUA']),
    visual: multiShotVisual(2),
    now: new Date('2026-12-15T00:00:00Z'),
  });
  assert.ok(text.indexOf('NARASI-SATU') < text.indexOf('NARASI-DUA'));
  assert.equal(countOf(text, 'NARASI-SATU'), 1);
  assert.equal(countOf(text, 'NARASI-DUA'), 1);
});

test('gerbang Kepatuhan: download diblokir bila verdict bukan pass', () => {
  const base = { script, visual };
  for (const verdict of ['reject', 'revise'] as const) {
    const r = dreaminaPackageReadiness({ ...base, compliance: { verdict } });
    assert.equal(r.ready, false, verdict);
    assert.match(r.reason, /Kepatuhan/);
    assert.throws(
      () => buildDreaminaPackageEntries({ ...base, compliance: { verdict } }),
      /Kepatuhan/
    );
  }
  const none = dreaminaPackageReadiness({ ...base, compliance: { verdict: null } });
  assert.equal(none.ready, false);
  assert.match(none.reason, /Kepatuhan/);
  const skipped = dreaminaPackageReadiness({ ...base, compliance: { verdict: 'pass', skipped: true } });
  assert.equal(skipped.ready, false);
  assert.equal(dreaminaPackageReadiness({ ...base, compliance: { verdict: 'pass' } }).ready, true);
});

test('teks promo berasal dari konfigurasi dan tidak diklaim setelah kedaluwarsa', () => {
  assert.ok(DREAMINA_UNLIMITED_PROMO);
  assert.equal(isDreaminaPromoActive(DREAMINA_UNLIMITED_PROMO, new Date('2026-12-15T00:00:00Z')), true);
  assert.equal(isDreaminaPromoActive(DREAMINA_UNLIMITED_PROMO, new Date('2026-12-21T00:00:00Z')), false);
  assert.equal(isDreaminaPromoActive(null, new Date('2026-12-15T00:00:00Z')), false);

  const expired = buildDreaminaPackageEntries({ script, visual, now: new Date('2026-12-21T00:00:00Z') })
    .slice(0, 4)
    .map((e) => new TextDecoder().decode(e.bytes))
    .join('\n');
  assert.doesNotMatch(expired, /20 Desember 2026/);
  assert.doesNotMatch(expired, /biaya tampil \*\*0 kredit\*\*/);
  assert.doesNotMatch(expired, /biaya 0 kredit/);
  assert.match(expired, /cek ulang/i);

  const custom = buildDreaminaPackageEntries({
    script,
    visual,
    promo: { endsAtIso: '2027-01-31T16:59:00Z', endsAtLabel: '31 Januari 2027 pukul 23:59 WIB' },
    now: new Date('2027-01-01T00:00:00Z'),
  })[0];
  assert.match(new TextDecoder().decode(custom.bytes), /31 Januari 2027 pukul 23:59 WIB/);
});
