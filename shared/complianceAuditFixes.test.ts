import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  auditGateViolation,
  auditOut,
  complianceGateViolation,
  complianceOut,
  type ComplianceGateFacts,
  type ComplianceOutput,
} from './agentSchemas';

const SCRIPT = {
  hooks: ['Kenapa jam atom sangat tepat?', 'Bukan jam biasa ternyata', 'Dalam 45 detik kita bedah'],
  script: [
    {
      section: 'Hook',
      durationSec: 4,
      narration: 'Kenapa jam atom sangat tepat menjaga waktu?',
      onScreenText: 'Jam Atom Tepat',
    },
    {
      section: 'Isi',
      durationSec: 7,
      narration: 'Jam atom memakai osilasi cesium untuk ketepatan waktu.',
      onScreenText: 'Osilasi Cesium',
    },
  ],
  cta: 'Tulis pertanyaan berikutnya di komentar.',
  estimatedDurationSec: 11,
  factualClaims: [
    {
      claim: 'Jam atom memakai osilasi cesium untuk ketepatan waktu',
      basis: 'research' as const,
      evidenceRef: 'Riset osilasi cesium ketepatan waktu jam atom',
      sectionIndex: 1,
    },
  ],
};

const VISUAL = {
  shotList: [
    {
      no: 1,
      visual: 'Diagram jam atom dan osilasi cesium berdenyut',
      assetSource: 'Diagram vektor jam atom dibuat sendiri, aset orisinal',
      durationSec: 4,
    },
  ],
  voiceDirection: 'Narasi jelas tempo sedang mengikuti diagram jam atom.',
  editingGuide: ['Cut bersih mengikuti denyut osilasi cesium.'],
  variationNotes: ['Variasikan diagram pembuka antar episode jam atom.'],
};

const PACKAGING = {
  titles: [
    'Gila Banget Cara Kerja Jam Atom!!',
    'Kenapa Jam Atom Sangat Tepat?',
    'Osilasi Cesium Penjaga Waktu',
    'Bedah Mekanisme Jam Atom',
    'Detail Kecil Penentu Waktu',
  ],
  thumbnailConcepts: [
    {
      mainText: 'JAM ATOM TEPAT',
      visualElements: 'Diagram jam atom kontras besar',
      colors: 'Hitam kuning putih',
    },
    {
      mainText: 'OSILASI CESIUM',
      visualElements: 'Gelombang cesium biru terang',
      colors: 'Biru putih gelap',
    },
  ],
  captions: ['Cara kerja jam atom dan osilasi cesium.', 'Kenapa jam atom tepat menjaga waktu.'],
  keywords: ['jam atom', 'osilasi cesium', 'ketepatan waktu', 'cara kerja', 'fisika'],
  hashtags: ['#JamAtom', '#Fisika', '#Edukasi'],
  playlistSuggestion: 'Seri Cara Kerja',
};

const FACTS: ComplianceGateFacts = {
  actors: [],
  aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
  script: SCRIPT as never,
  visual: VISUAL as never,
  packaging: PACKAGING as never,
  researchSummary: 'Riset osilasi cesium ketepatan waktu jam atom dari sumber fisika.',
  recentVideos: [],
  sensitiveNiche: false,
};

const PASS: ComplianceOutput = {
  verdict: 'pass',
  issues: [],
  checks: {
    actorConsent: {
      status: 'not_applicable',
      evidence: 'Tanpa aktor pada run ini, cek konsen aktor tidak berlaku.',
    },
    aiDisclosure: { status: 'pass', evidence: AI_DISCLOSURE_PLANNED_TEXT },
    musicLicense: {
      status: 'not_applicable',
      evidence: 'Tanpa musik pada rencana visual diagram jam atom ini.',
    },
  },
  reviewedParts: {
    script: 'Naskah hook jam atom tepat dan section osilasi cesium diperiksa.',
    visual: 'Visual diagram jam atom osilasi cesium berdenyut diperiksa.',
    packaging: 'Packaging judul cara kerja jam atom dan thumbnail jam atom tepat diperiksa.',
  },
  sensitiveNicheCheck: {
    status: 'not_applicable',
    framing: 'not_applicable',
    evidence: 'Niche fisika jam atom ini bukan niche sensitif, tanpa saran personal.',
  },
  claimReviews: [
    {
      claim: 'Jam atom memakai osilasi cesium untuk ketepatan waktu',
      basis: 'research',
      status: 'supported',
      evidence: 'Riset osilasi cesium ketepatan waktu jam atom mendukung klaim ini.',
    },
  ],
  openingSimilarity: {
    status: 'not_applicable',
    comparedTitles: [],
    evidence: 'Tidak ada video terakhir untuk dibandingkan pola pembukanya.',
  },
  notes:
    'Naskah osilasi cesium, visual diagram jam atom, dan packaging judul cara kerja jam atom diperiksa; label AI dan klaim riset beres.',
};

const clone = () => structuredClone(PASS);

test('Kepatuhan audit: pass lengkap dengan bukti tiga bagian lolos, clickbait ringan boleh', () => {
  assert.equal(complianceOut.safeParse(PASS).success, true);
  assert.equal(complianceGateViolation(PASS, FACTS), null);
});

test('1/8 reviewedParts dan notes wajib bukti isi, bukan generik', () => {
  const missing = clone();
  delete missing.reviewedParts;
  assert.match(complianceGateViolation(missing, FACTS) ?? '', /reviewedParts/);
  const generic = clone();
  generic.reviewedParts!.script = 'Sudah diperiksa semua aman tidak ada masalah sama sekali.';
  assert.match(complianceGateViolation(generic, FACTS) ?? '', /reviewedParts\.script/);
  const unrelated = clone();
  unrelated.reviewedParts!.visual = 'Visual pantai tropis ombak biru matahari terbenam indah sekali.';
  assert.match(complianceGateViolation(unrelated, FACTS) ?? '', /reviewedParts\.visual/);
  const genericNotes = clone();
  genericNotes.notes =
    'Sudah diperiksa semuanya aman tidak ada masalah dan paket ini baik untuk diterbitkan.';
  assert.match(complianceGateViolation(genericNotes, FACTS) ?? '', /notes/);
});

test('5 label AI wajib dikutip persis', () => {
  const output = clone();
  output.checks!.aiDisclosure.evidence =
    'Label AI disclosure konten sintetis terencana sudah dicantumkan dengan benar.';
  assert.match(complianceGateViolation(output, FACTS) ?? '', /mengutip teks disclosure.*persis/);
});

test('6 rute lisensi musik wajib cocok rencana', () => {
  const noneMismatch = clone();
  noneMismatch.checks!.musicLicense = {
    status: 'pass',
    evidence: 'Lisensi musik ElevenLabs ID+tanggal dicatat sebagai bukti lisensi.',
  };
  assert.match(complianceGateViolation(noneMismatch, FACTS) ?? '', /tanpa musik/);

  const planVisual = {
    ...VISUAL,
    productionPlan: {
      title: 'Jam Atom',
      genre: 'edukasi',
      aspectRatio: '9:16',
      targetDurationSec: 11,
      actors: [],
      shots: [{ musicDirection: 'Musik piano lembut sepanjang episode' }],
      editor: { engine: 'ffmpeg', subtitleStyle: 'putih', pacing: 'cepat' },
      audio: { provider: 'elevenlabs', dialogue: true, soundEffects: true, music: true, wordTimestamps: true },
    },
  };
  const planMismatch = clone();
  planMismatch.checks!.musicLicense = {
    status: 'pass',
    evidence: 'Lisensi musik YouTube Audio Library dicatat sumbernya dengan benar.',
  };
  assert.match(
    complianceGateViolation(planMismatch, { ...FACTS, visual: planVisual as never }) ?? '',
    /ElevenLabs/
  );

  const ccVisual = {
    ...VISUAL,
    shotList: [
      {
        no: 1,
        visual: 'Diagram jam atom dengan lagu latar',
        assetSource: 'Musik CC-BY dari artis contoh, kredit dicantumkan',
        durationSec: 4,
      },
    ],
  };
  const ccMismatch = clone();
  ccMismatch.checks!.musicLicense = {
    status: 'pass',
    evidence: 'Lisensi musik ElevenLabs ID+tanggal dicatat sebagai bukti lisensi.',
  };
  assert.match(
    complianceGateViolation(ccMismatch, { ...FACTS, visual: ccVisual as never }) ?? '',
    /CC-BY/
  );
});

test('7 issue wajib evidence kutipan dan fix konkret', () => {
  const bad = {
    ...clone(),
    verdict: 'revise' as const,
    issues: [
      {
        severity: 'medium' as const,
        relatedAgent: 'scriptwriter' as const,
        problem: 'Klaim lemah',
        evidence: 'Sudah diperiksa aman',
        fix: 'Perbaiki saja',
      },
    ],
  };
  assert.equal(complianceOut.safeParse(bad).success, false);
  assert.match(complianceGateViolation(bad, FACTS) ?? '', /Issue 1/);
});

test('10 similarityRisks wajib bila gaya aktif dan referenceId cocok', () => {
  const facts = { ...FACTS, styleActive: true, activeStyleReferenceIds: ['ref-gaya-1'] };
  assert.match(complianceGateViolation(clone(), facts) ?? '', /similarityRisks/);
  const wrong = clone();
  wrong.similarityRisks = [
    { referenceId: 'ref-lain', level: 'low', reason: 'Gaya diagram abstrak tidak menyalin identitas kreator referensi.' },
  ];
  assert.match(complianceGateViolation(wrong, facts) ?? '', /referenceId/);
  const ok = clone();
  ok.similarityRisks = [
    { referenceId: 'ref-gaya-1', level: 'low', reason: 'Gaya diagram abstrak tidak menyalin identitas kreator referensi.' },
  ];
  assert.equal(complianceGateViolation(ok, facts), null);
});

test('11 niche sensitif wajib cek terstruktur, saran personal tidak pass', () => {
  const facts = { ...FACTS, sensitiveNiche: true };
  const missing = clone();
  delete missing.sensitiveNicheCheck;
  assert.match(complianceGateViolation(missing, facts) ?? '', /sensitiveNicheCheck/);
  const ok = clone();
  ok.sensitiveNicheCheck = {
    status: 'pass',
    framing: 'education',
    evidence: 'Framing edukasi analisis bersumber dari riset osilasi cesium jam atom.',
  };
  assert.equal(complianceGateViolation(ok, facts), null);

  const personalScript = structuredClone(SCRIPT);
  personalScript.script[1].narration = 'Kamu harus minum obat ini dengan dosis dua kali sehari.';
  assert.match(
    complianceGateViolation(ok, { ...facts, script: personalScript as never }) ?? '',
    /saran personal/
  );
});

test('12 klaim riset terkait bukti, needs_verification tidak lolos diam-diam', () => {
  const unrelated = clone();
  unrelated.claimReviews![0].evidence = 'Bukti dari pantai tropis ombak biru matahari terbenam.';
  assert.match(complianceGateViolation(unrelated, FACTS) ?? '', /claimReviews/);

  const unverifiedScript = structuredClone(SCRIPT);
  unverifiedScript.factualClaims = [
    {
      claim: 'Jam atom memakai osilasi cesium untuk ketepatan waktu',
      basis: 'needs_verification' as never,
      evidenceRef: 'Perlu verifikasi, bukti belum cukup',
      sectionIndex: 1,
    },
  ];
  const silent = clone();
  silent.claimReviews = [
    {
      claim: 'Jam atom memakai osilasi cesium untuk ketepatan waktu',
      basis: 'needs_verification',
      status: 'needs_verification',
      evidence: 'Klaim ini perlu verifikasi, bukti belum cukup dari riset.',
    },
  ];
  assert.match(
    complianceGateViolation(silent, { ...FACTS, script: unverifiedScript as never }) ?? '',
    /diam-diam/
  );
  const explicit = structuredClone(silent);
  explicit.notes += ' Klaim osilasi cesium perlu verifikasi, bukti belum cukup.';
  explicit.issues = [
    {
      severity: 'low',
      relatedAgent: 'scriptwriter',
      problem: 'Klaim osilasi cesium masih perlu verifikasi sumbernya.',
      evidence: 'Section Isi naskah: jam atom memakai osilasi cesium, bukti belum cukup.',
      fix: 'Verifikasi klaim osilasi cesium ke sumber resmi sebelum publikasi.',
    },
  ];
  assert.equal(
    complianceGateViolation(explicit, { ...FACTS, script: unverifiedScript as never }),
    null
  );
});

test('13 kemiripan pembuka wajib terstruktur bila recentVideos ada', () => {
  const facts = {
    ...FACTS,
    recentVideos: [
      { title: 'Video Jam Lama', hook: 'Kenapa jam sangat tepat?', openingPattern: 'Pertanyaan jam tepat' },
    ],
  };
  assert.match(complianceGateViolation(clone(), facts) ?? '', /openingSimilarity/);
  const ok = clone();
  ok.openingSimilarity = {
    status: 'not_similar',
    comparedTitles: ['Video Jam Lama'],
    evidence: 'Hook jam atom tepat dibandingkan pertanyaan jam tepat video lama, pola kalimatnya berbeda.',
  };
  assert.equal(complianceGateViolation(ok, facts), null);
});

test('janji palsu judul ditolak, clickbait ringan lolos', () => {
  const packaging = structuredClone(PACKAGING);
  packaging.titles[0] = 'Jam Atom Ini Pasti Viral Dijamin 100%';
  const output = clone();
  output.reviewedParts!.packaging =
    'Packaging judul jam atom pasti viral dan thumbnail jam atom tepat diperiksa.';
  output.notes =
    'Naskah osilasi cesium, visual diagram jam atom, dan packaging judul jam atom viral diperiksa.';
  assert.match(
    complianceGateViolation(output, { ...FACTS, packaging: packaging as never }) ?? '',
    /janji palsu/
  );
});

test('14 mode audit: tepat video input, alasan terkait, tidak generik/duplikat', () => {
  const videos = [
    { title: 'Video Jam Atom', summary: 'Osilasi cesium menjaga ketepatan waktu' },
    { title: 'Video Lift Pintar', summary: 'Sensor lift membaca lantai tujuan' },
  ];
  const valid = {
    perVideo: [
      {
        title: 'Video Jam Atom',
        riskLevel: 'low' as const,
        reasons: ['Judul jam atom dan ringkasan osilasi cesium menunjukkan sudut spesifik berbeda.'],
      },
      {
        title: 'Video Lift Pintar',
        riskLevel: 'low' as const,
        reasons: ['Judul lift pintar dan ringkasan sensor lantai menunjukkan pola pembuka berbeda.'],
      },
    ],
    variationScore: 80,
    findings: [
      {
        severity: 'low' as const,
        problem: 'Pola pembuka antar video dapat lebih bervariasi lagi.',
        fix: 'Variasikan hook pertanyaan dan kontras antar episode berikutnya.',
      },
    ],
    notes: 'Skor variasi dari perbedaan judul jam atom dan lift pintar beserta ringkasannya.',
  };
  assert.equal(auditOut.safeParse(valid).success, true);
  assert.equal(auditGateViolation(valid, { videos }), null);
  assert.match(
    auditGateViolation({ ...valid, perVideo: valid.perVideo.slice(0, 1) }, { videos }) ?? '',
    /tepat 2 video/
  );
  const generic = structuredClone(valid);
  generic.perVideo[0].reasons = ['Sudah diperiksa aman tidak ada masalah sama sekali.'];
  assert.equal(auditOut.safeParse(generic).success, true);
  assert.match(auditGateViolation(generic, { videos }) ?? '', /terkait judul/);
  const duplicate = structuredClone(valid);
  duplicate.perVideo[1].reasons = [...duplicate.perVideo[0].reasons];
  assert.equal(auditOut.safeParse(duplicate).success, false);
});
