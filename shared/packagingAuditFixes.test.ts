import assert from 'node:assert/strict';
import test from 'node:test';
import {
  packagingAuditViolation,
  type PackagingGateFacts,
  type PackagingOutput,
} from './agentSchemas';

const base: PackagingOutput = {
  titles: [
    'Cara Kerja Jam Atom Dibanding Jam Biasa',
    'Kenapa Satu Detik Diukur dari Atom Sesium',
    'Rahasia Waktu Super Presisi di GPS',
    'Perbedaan Rotasi Bumi dan Jam Atom Modern',
    'Jam Terakurat Bukan Pakai Roda Gigi',
  ],
  thumbnailConcepts: [
    {
      mainText: 'SEMBILAN MILIAR GETARAN',
      visualElements: 'Ilustrasi atom bercahaya bersebelahan jarum jam besar',
      colors: 'Biru tua, putih bersih, aksen kuning',
    },
    {
      mainText: 'BUKAN RODA GIGI',
      visualElements: 'Perbandingan jam mekanik dan atom sesium kontras',
      colors: 'Hitam pekat, kuning lembut, putih',
    },
  ],
  captions: [
    'Penjelasan singkat standar waktu modern berbasis atom sesium.',
    'Kenapa atom sesium dipakai mengukur satu detik secara presisi.',
  ],
  keywords: ['jam atom', 'atom sesium', 'pengukuran waktu', 'fakta sains', 'detik presisi'],
  hashtags: ['#FaktaSains', '#JamAtom', '#EdukasiSingkat'],
  playlistSuggestion: 'Seri Sains di Balik Benda Sehari-hari',
};

const facts: PackagingGateFacts = {
  contentMode: 'faceless',
  topic: 'Cara kerja jam atom dan atom sesium',
  scriptSummary: 'Jam atom mengukur detik dari getaran atom sesium untuk GPS presisi.',
  hooks: ['Kenapa satu detik diukur dari atom sesium?'],
};

test('Packaging valid lolos gerbang audit', () => {
  assert.equal(packagingAuditViolation(base, facts), null);
});

test('1 judul generik/janji palsu/tidak nyambung konteks ditolak, clickbait ringan lolos', () => {
  assert.match(
    packagingAuditViolation({ ...base, titles: ['Video Seru', ...base.titles.slice(1)] }, facts) ?? '',
    /bermakna/
  );
  assert.match(
    packagingAuditViolation(
      { ...base, titles: ['Jam Atom Ini Pasti Viral Dijamin', ...base.titles.slice(1)] },
      facts
    ) ?? '',
    /janji palsu/
  );
  // Clickbait ringan: pemancing penasaran, tanda seru wajar, kapital sebagian.
  assert.equal(
    packagingAuditViolation(
      {
        ...base,
        titles: [
          'Gila Banget, Jam Atom Ini Wajib Nonton!!',
          'JANGAN SKIP! Rahasia Atom Sesium di GPS',
          ...base.titles.slice(2),
        ],
      },
      facts
    ),
    null
  );
  // Janji palsu/berlebihan tetap ditolak.
  for (const bad of [
    'Jam Atom Bikin Penghasilan Pasti Tiap Bulan',
    'Cara Jam Atom 100% Pasti Berhasil',
    'Jam Atom Nomor Satu di Dunia!!!',
  ]) {
    assert.match(
      packagingAuditViolation({ ...base, titles: [bad, ...base.titles.slice(1)] }, facts) ?? '',
      /janji palsu/
    );
  }
  assert.match(
    packagingAuditViolation(
      {
        ...base,
        titles: [
          'Resep Rendang Empuk untuk Lebaran',
          'Cara Memancing Ikan di Danau',
          'Tips Berkebun Cabai di Pot',
          'Review Sepatu Lari Terbaru',
          'Wisata Pantai Tersembunyi Indonesia',
        ],
      },
      facts
    ) ?? '',
    /nyambung/
  );
});

test('2 judul mengulang persis teks thumbnail ditolak', () => {
  assert.match(
    packagingAuditViolation(
      { ...base, titles: ['Bukan Roda Gigi', ...base.titles.slice(1)] },
      facts
    ) ?? '',
    /mengulang persis/
  );
});

test('3 thumbnail mainText/visual/colors digerbang', () => {
  const longMain: PackagingOutput = {
    ...base,
    thumbnailConcepts: [
      { ...base.thumbnailConcepts[0], mainText: 'SATU DUA TIGA EMPAT LIMA' },
      base.thumbnailConcepts[1],
    ],
  };
  assert.match(packagingAuditViolation(longMain, facts) ?? '', /1-4 kata/);
  const dupVisual: PackagingOutput = {
    ...base,
    thumbnailConcepts: [
      base.thumbnailConcepts[0],
      { ...base.thumbnailConcepts[1], visualElements: base.thumbnailConcepts[0].visualElements },
    ],
  };
  assert.match(packagingAuditViolation(dupVisual, facts) ?? '', /duplikat/);
  const genericColors: PackagingOutput = {
    ...base,
    thumbnailConcepts: [
      { ...base.thumbnailConcepts[0], colors: 'Bagus' },
      base.thumbnailConcepts[1],
    ],
  };
  assert.match(packagingAuditViolation(genericColors, facts) ?? '', /colors/);
});

test('4 caption/keyword/hashtag/playlist digerbang', () => {
  assert.match(
    packagingAuditViolation({ ...base, captions: ['Bagus', base.captions[1]] }, facts) ?? '',
    /Caption/
  );
  assert.match(
    packagingAuditViolation(
      { ...base, keywords: ['rendang', 'memancing', 'berkebun', 'sepatu', 'pantai'] },
      facts
    ) ?? '',
    /Keyword.*relevan/
  );
  assert.match(
    packagingAuditViolation({ ...base, hashtags: ['FaktaSains', '#JamAtom', '#Edukasi'] }, facts) ?? '',
    /format #kata/
  );
  assert.match(
    packagingAuditViolation({ ...base, playlistSuggestion: 'Seri' }, facts) ?? '',
    /playlistSuggestion/
  );
});

const drama: PackagingOutput = {
  titles: [
    'Katanya Cuma Teman, Tapi Chat Tengah Malam?',
    'Pesan Terakhir Itu dari Siapa?',
    'Dia Bilang Kangen, Tapi Dulu Pergi',
    'Kenapa Chat Mantan Masih Dibalas?',
    'Menunggu Kepastian Sampai Kapan?',
  ],
  thumbnailConcepts: [
    {
      mainText: 'CUMA TEMAN?',
      visualElements: 'Wajah Raka kaget menatap layar ponsel menyala',
      colors: 'Latar gelap, teks putih, aksen kuning',
      actorFace: 'Wajah Raka, ekspresi kaget dan curiga',
    },
    {
      mainText: 'CHAT TENGAH MALAM',
      visualElements: 'Wajah Sinta gugup memegang ponsel di kafe',
      colors: 'Arang gelap, putih bersih, aksen merah',
      actorFace: 'Wajah Sinta, ekspresi gugup dan defensif',
    },
  ],
  captions: [
    'Chat Terakhir episode berikutnya: katanya cuma teman, tapi chat tengah malam.',
    'Konflik percintaan relate; akhir episode belum terjawab sama sekali.',
  ],
  keywords: ['drama percintaan', 'chat terakhir', 'cuma teman', 'cliffhanger', 'drama shorts'],
  hashtags: ['#DramaPercintaan', '#ChatTerakhir', '#DramaShorts'],
  playlistSuggestion: 'Chat Terakhir — Episode Berikutnya',
  episodeLabel: 'Chat Terakhir — Episode Berikutnya',
};
const dramaFacts: PackagingGateFacts = {
  contentMode: 'drama_percintaan',
  topic: 'Dia bilang cuma teman tapi chat tengah malam',
  scriptSummary: 'Raka curiga chat mantan Sinta dibalas tengah malam, menunggu kepastian.',
  hooks: ['Katanya cuma teman, tapi chat tengah malam?'],
  actorNames: ['Raka', 'Sinta'],
  seriesLabel: 'Chat Terakhir',
};

test('5 drama konflik wajib dan spoiler akhir ditolak', () => {
  assert.equal(packagingAuditViolation(drama, dramaFacts), null);
  assert.match(
    packagingAuditViolation(
      { ...drama, titles: ['Akhirnya Mereka Jadian dan Bahagia', ...drama.titles.slice(1)] },
      dramaFacts
    ) ?? '',
    /membocorkan/
  );
  assert.match(
    packagingAuditViolation(
      {
        ...drama,
        titles: [
          'Raka dan Sinta di Kafe Kecil',
          'Obrolan Raka Sepulang Kerja Sore',
          'Sinta Duduk Santai di Teras',
          'Pertemuan Raka Sinta Hari Biasa',
          'Cerita Harian Raka dan Sinta',
        ],
      },
      dramaFacts
    ) ?? '',
    /konflik/
  );
});

test('6 beraktor umum wajah wajib tanpa formula percintaan/label', () => {
  const actorBase: PackagingOutput = {
    ...base,
    thumbnailConcepts: base.thumbnailConcepts.map((concept) => ({
      ...concept,
      visualElements: `Wajah Raka subjek dominan, ${concept.visualElements}`,
      actorFace: 'Wajah Raka, ekspresi penasaran menghadap kamera',
    })),
  };
  const actorFacts: PackagingGateFacts = { ...facts, contentMode: 'beraktor_umum', actorNames: ['Raka'] };
  assert.equal(packagingAuditViolation(actorBase, actorFacts), null);
  assert.match(packagingAuditViolation(base, actorFacts) ?? '', /actorFace|wajah aktor/);
  assert.match(
    packagingAuditViolation({ ...actorBase, episodeLabel: 'Chat Terakhir — Episode Berikutnya' }, actorFacts) ?? '',
    /episodeLabel/
  );
  assert.match(
    packagingAuditViolation(
      { ...actorBase, titles: ['Katanya Cuma Teman, Tapi Chat Tengah Malam?', ...actorBase.titles.slice(1)] },
      actorFacts
    ) ?? '',
    /formula percintaan/
  );
});

test('7 faceless menolak episodeLabel dan actorFace', () => {
  assert.match(
    packagingAuditViolation({ ...base, episodeLabel: 'Seri Jam — Episode Berikutnya' }, facts) ?? '',
    /faceless.*episodeLabel/
  );
  const withFace: PackagingOutput = {
    ...base,
    thumbnailConcepts: base.thumbnailConcepts.map((concept) => ({
      ...concept,
      actorFace: 'Wajah Raka, ekspresi penasaran',
    })),
  };
  assert.match(packagingAuditViolation(withFace, facts) ?? '', /faceless.*actorFace/);
});

test('8 draft user wajib digemakan atau diubah beralasan', () => {
  const draftFacts: PackagingGateFacts = {
    ...facts,
    draftTitleThumbnail: {
      selectedTitle: 'Jam Atom Bukan Pakai Roda Gigi Biasa',
      thumbnailConcept: { mainText: 'BUKAN RODA GIGI' },
    },
  };
  assert.match(packagingAuditViolation(base, draftFacts) ?? '', /draftApplied/);
  const kept: PackagingOutput = {
    ...base,
    draftApplied: {
      draftTitleQuote: 'Jam Atom Bukan Pakai Roda Gigi Biasa',
      disposition: 'kept_angle',
      note: 'Sudut draft dipertahankan pada judul jam terakurat bukan roda gigi.',
    },
  };
  assert.equal(packagingAuditViolation(kept, draftFacts), null);
  const changedNoReason: PackagingOutput = {
    ...base,
    draftApplied: {
      draftTitleQuote: 'Jam Atom Bukan Pakai Roda Gigi Biasa',
      disposition: 'changed',
      note: 'Judul diganti dengan sudut yang terasa lebih segar saja.',
    },
  };
  assert.match(packagingAuditViolation(changedNoReason, draftFacts) ?? '', /alasan ubah/);
});

test('9 analitik wajib pola nyata dan angka tidak karangan', () => {
  const analyticsFacts: PackagingGateFacts = {
    ...facts,
    analyticsSummary:
      'Judul pertanyaan kenapa meraih CTR 8,5 persen dan APV 42 persen pada video jam atom sebelumnya.',
  };
  assert.match(packagingAuditViolation(base, analyticsFacts) ?? '', /analyticsApplied/);
  const applied: PackagingOutput = {
    ...base,
    analyticsApplied: {
      patternUsed: 'Judul pertanyaan kenapa dengan CTR 8,5 persen dari video sebelumnya',
      note: 'Pola pertanyaan kenapa diterapkan pada judul kedua soal atom sesium.',
    },
  };
  assert.equal(packagingAuditViolation(applied, analyticsFacts), null);
  const invented: PackagingOutput = {
    ...applied,
    captions: ['CTR naik 99 persen berkat jam atom sesium presisi ini.', base.captions[1]],
  };
  assert.match(packagingAuditViolation(invented, analyticsFacts) ?? '', /angka karangan|tidak ada di ringkasan/i);
});

test('10 revisi wajib berbeda dan menyentuh issue packaging', () => {
  const revisionFacts: PackagingGateFacts = {
    ...facts,
    revisionFeedback: {
      issues: [
        {
          relatedAgent: 'packaging',
          problem: 'Judul jam atom kurang jelas untuk penonton awam',
          fix: 'Tambahkan kata penjelasan awam pada caption pertama',
        },
      ],
      previousOutput: base,
    },
  };
  assert.match(packagingAuditViolation(base, revisionFacts) ?? '', /revisionApplied/);
  const revised: PackagingOutput = {
    ...base,
    captions: [
      'Penjelasan awam standar waktu modern berbasis atom sesium untuk penonton baru.',
      base.captions[1],
    ],
    revisionApplied: {
      addressedIssues: ['Judul jam atom kurang jelas untuk penonton awam'],
      changes: ['Caption pertama ditambah penjelasan awam untuk penonton baru'],
    },
  };
  assert.equal(packagingAuditViolation(revised, revisionFacts), null);
  const identical: PackagingOutput = { ...base, revisionApplied: revised.revisionApplied };
  assert.match(packagingAuditViolation(identical, revisionFacts) ?? '', /berbeda/);
});
