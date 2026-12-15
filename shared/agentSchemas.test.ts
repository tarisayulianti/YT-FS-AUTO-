import test from 'node:test';
import assert from 'node:assert/strict';
import { complianceOut, packagingOut, SCHEMA_IDS, scriptTotalDurationViolation, scriptwriterOut, toJsonSchema } from './agentSchemas';

test('toJsonSchema menghasilkan JSON schema valid tanpa $schema atau additionalProperties untuk seluruh 9 schemaId', () => {
  for (const id of SCHEMA_IDS) {
    const schema = toJsonSchema(id);
    assert.equal(typeof schema, 'object');
    assert.ok(schema !== null);
    assert.equal('$schema' in schema, false);
    assert.equal('additionalProperties' in schema, false);
    assert.equal(schema.type, 'object');
  }
});

test('complianceOut superRefine menolak verdict reject tanpa issue severity high', () => {
  const invalidReject = complianceOut.safeParse({
    verdict: 'reject',
    issues: [
      {
        severity: 'medium',
        relatedAgent: 'scriptwriter',
        problem: 'Catatan ringan pada naskah',
        evidence: 'Section naskah: catatan ringan yang perlu diperbaiki.',
        fix: 'Perbaiki kalimat naskah itu',
      },
    ],
    notes: 'Harus ditolak skema karena tidak ada issue high.',
  });
  assert.equal(invalidReject.success, false);

  const validReject = complianceOut.safeParse({
    verdict: 'reject',
    issues: [
      {
        severity: 'high',
        relatedAgent: 'scriptwriter',
        problem: 'Klaim medis berbahaya tanpa dasar',
        evidence: 'Section naskah: klaim medis berbahaya tanpa dasar sumber.',
        fix: 'Ubah menjadi penjelasan edukatif bersumber.',
      },
    ],
    notes: 'Valid.',
  });
  assert.equal(validReject.success, true);
});


test('scriptwriterOut menolak total durasi tidak cocok, narasi terlalu padat, dan teks layar terlalu panjang', () => {
  const base = {
    hooks: ['a', 'b', 'c'],
    script: [{ section: 'Hook', durationSec: 4, narration: 'Satu dua tiga empat.', onScreenText: 'Hook' }],
    cta: 'Komentar',
    estimatedDurationSec: 4,
  };
  assert.equal(scriptwriterOut.safeParse(base).success, true);
  assert.equal(scriptwriterOut.safeParse({ ...base, estimatedDurationSec: 9 }).success, false);
  assert.equal(
    scriptwriterOut.safeParse({
      ...base,
      script: [{ ...base.script[0], durationSec: 1, narration: 'satu dua tiga empat lima enam' }],
      estimatedDurationSec: 1,
    }).success,
    false
  );
  assert.equal(
    scriptwriterOut.safeParse({
      ...base,
      script: [{ ...base.script[0], onScreenText: 'x'.repeat(49) }],
    }).success,
    false
  );
});


test('packagingOut membatasi judul, teks thumbnail, caption, keyword, dan hashtag', () => {
  const base = {
    titles: ['Satu', 'Dua', 'Tiga', 'Empat', 'Lima'],
    thumbnailConcepts: [
      { mainText: 'CARA ASLI', visualElements: 'Diagram', colors: 'Hitam kuning' },
      { mainText: 'BUKAN MITOS', visualElements: 'Perbandingan', colors: 'Putih biru' },
    ],
    captions: ['Caption satu', 'Caption dua'],
    keywords: ['a', 'b', 'c', 'd', 'e'],
    hashtags: ['#Satu', '#Dua', '#Tiga'],
    playlistSuggestion: 'Seri Fakta',
  };
  assert.equal(packagingOut.safeParse(base).success, true);
  assert.equal(packagingOut.safeParse({ ...base, titles: ['x'.repeat(71), ...base.titles.slice(1)] }).success, false);
  assert.equal(packagingOut.safeParse({ ...base, keywords: ['a'] }).success, false);
});

test('complianceOut menolak pass dengan issue medium dan revise tanpa issue', () => {
  assert.equal(
    complianceOut.safeParse({
      verdict: 'pass',
      issues: [{ severity: 'medium', relatedAgent: 'scriptwriter', problem: 'Klaim lemah', evidence: 'Section naskah: kutipan klaim lemah.', fix: 'Perbaiki klaim naskah' }],
      notes: 'Tidak boleh pass.',
    }).success,
    false
  );
  assert.equal(complianceOut.safeParse({ verdict: 'revise', issues: [], notes: 'Harus ada issue.' }).success, false);
});

test('Prioritas 2 total durasi Shorts/TikTok maks 60 detik, long-form tidak ikut dibatasi', () => {
  const script300 = [
    { durationSec: 4 },
    { durationSec: 296 },
  ];
  assert.ok(scriptTotalDurationViolation(script300, 'youtube_shorts')?.includes('60'));
  assert.ok(scriptTotalDurationViolation([{ durationSec: 61 }], 'tiktok')?.includes('60'));
  assert.equal(
    scriptTotalDurationViolation([{ durationSec: 4 }, { durationSec: 56 }], 'youtube_shorts'),
    null
  );
  assert.equal(scriptTotalDurationViolation(script300, 'youtube_long'), null);
});
