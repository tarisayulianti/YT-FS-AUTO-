import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildElevenLabsDialogueBatchRequests,
  dialogueSegmentsFromElevenLabsAlignment,
  resolveElevenLabsAudioConfig,
} from './elevenLabsAudioRequest';
import { createDefaultProductionModelConfigs, DEFAULT_TTS_CONFIG } from './defaults';
import { EdlClipSchema } from './edl';
import {
  buildResearchCacheEntry,
  validateResearchCache,
} from './researchCache';
import type { ChannelProfile } from './schemas';
import type { ResearchResult } from './researchContext';

const dialogueConfig = resolveElevenLabsAudioConfig(
  createDefaultProductionModelConfigs(),
  'dialogue'
);

function alignmentFor(lines: string[], gapSec = 0.5) {
  const characters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let cursor = 0;
  for (const line of lines) {
    for (const ch of line) {
      characters.push(ch);
      starts.push(cursor);
      cursor += 0.1;
      ends.push(cursor);
    }
    characters.push(' ');
    starts.push(cursor);
    ends.push(cursor + gapSec);
    cursor += gapSec;
  }
  return {
    alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
    total: cursor,
  };
}

test('Optimisasi: 7 klip dialog jadi 1 request gabungan, >20 baris dipecah jujur', () => {
  const clips = Array.from({ length: 7 }, (_, i) => ({
    clipId: `clip-${i + 1}`,
    text: `Baris dialog nomor ${i + 1}.`,
    voiceId: 'voice-aktor-1',
  }));
  const built = buildElevenLabsDialogueBatchRequests({
    clips,
    audioConfig: dialogueConfig,
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.batches.length, 1);
  assert.equal(built.batches[0].clipIds.length, 7);
  assert.equal(built.batches[0].request.kind, 'dialogue');
  if (built.batches[0].request.kind === 'dialogue') {
    assert.equal(built.batches[0].request.lines.length, 7);
  }

  const many = buildElevenLabsDialogueBatchRequests({
    clips: Array.from({ length: 25 }, (_, i) => ({
      clipId: `c${i}`,
      text: `Baris ${i}.`,
      voiceId: 'voice-aktor-1',
    })),
    audioConfig: dialogueConfig,
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(many.ok, true);
  if (many.ok) {
    assert.deepEqual(
      many.batches.map((b) => b.clipIds.length),
      [20, 5]
    );
  }
});

test('Optimisasi: alignment gabungan dipecah jadi offset+durasi+timestamp per shot', () => {
  const lines = ['Kenapa cuma dibaca?', 'Aku cuma butuh kepastian.', 'Kenapa cuma dibaca?'];
  const { alignment, total } = alignmentFor(lines);
  const segments = dialogueSegmentsFromElevenLabsAlignment(
    alignment,
    lines.map((text, i) => ({ clipId: `clip-${i + 1}`, text })),
    total
  );
  assert.ok(segments);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].sourceOffsetSec, 0);
  // Baris berulang ketiga menunjuk kemunculan ketiganya, bukan pertama.
  assert.ok(segments[2].sourceOffsetSec > segments[1].sourceOffsetSec);
  assert.ok(segments[1].sourceOffsetSec > segments[0].sourceOffsetSec);
  for (const segment of segments) {
    assert.ok(segment.durationSec > 0);
    assert.ok(segment.sentenceTimestamps.length > 0);
    assert.ok(Math.abs(segment.sentenceTimestamps[0].startSec) < 0.02);
  }
  // Skema klip menerima offset segmen audio bersama.
  const clip = EdlClipSchema.parse({
    id: 'clip-2',
    track: 'voice',
    startSec: 4,
    durationSec: segments[1].durationSec,
    sourceType: 'asset',
    assetId: 'aset-dialog-gabungan',
    sourceOffsetSec: segments[1].sourceOffsetSec,
    text: lines[1],
    audioKind: 'dialogue',
  });
  assert.equal(clip.sourceOffsetSec, segments[1].sourceOffsetSec);
  // Alignment tidak cocok = null (gagal jujur, bukan offset tebakan).
  assert.equal(
    dialogueSegmentsFromElevenLabsAlignment(
      alignment,
      [{ clipId: 'x', text: 'Teks yang tidak ada di audio.' }],
      total
    ),
    null
  );
});

const profile: ChannelProfile = {
  contentMode: 'drama_percintaan',
  niche: 'drama percintaan relate',
  sensitiveNiche: false,
  audience: { ageRange: '18-24', interests: ['drama'], level: 'pemula' },
  language: 'Indonesia',
  tone: 'santai',
  platform: 'youtube_shorts',
  postingFrequency: 'harian',
  targetDuration: '45 detik',
  voiceType: 'pria muda',
  visualStyle: { mode: 'template', template: 'sinematik' },
};

const researchResult: ResearchResult = {
  nicheMap: 'Peta niche drama percintaan.',
  contentPillars: [
    { name: 'Chat', description: 'Konflik chat' },
    { name: 'Cemburu', description: 'Konflik cemburu' },
    { name: 'Kepastian', description: 'Menunggu kepastian' },
  ],
  series: [
    { name: 'Chat Terakhir', format: 'drama 45 detik', platform: 'youtube_shorts' },
    { name: 'Cuma Teman', format: 'drama 45 detik', platform: 'youtube_shorts' },
  ],
  ideas: Array.from({ length: 5 }, (_, i) => ({
    title: `Ide episode ${i + 1}`,
    reason: 'Relate',
    score: 80,
    originalAngle: 'Sudut keseharian',
    evidence: 'Bukti riset',
  })),
  calendar: [
    { day: 'Senin', topic: 'Chat dibaca', platform: 'youtube_shorts' },
    { day: 'Rabu', topic: 'Cuma teman', platform: 'youtube_shorts' },
    { day: 'Jumat', topic: 'Mantan muncul', platform: 'youtube_shorts' },
  ],
};

test('Optimisasi: cache riset dipakai ulang seri sama, basi saat niche/profil/platform berubah', () => {
  const entry = buildResearchCacheEntry({
    profile,
    targetPlatform: 'youtube_shorts',
    result: researchResult,
    sourceTopic: 'Dia Bilang Cuma Teman',
    savedAt: '2026-12-09T09:00:00.000Z',
  });
  // Episode berikut topik beda, seri sama: valid.
  assert.equal(validateResearchCache(entry, profile, 'youtube_shorts').valid, true);
  // Niche berubah: basi.
  assert.equal(
    validateResearchCache(
      entry,
      { ...profile, niche: 'cerita horor' },
      'youtube_shorts'
    ).valid,
    false
  );
  // Profil audiens berubah: basi.
  assert.equal(
    validateResearchCache(
      entry,
      { ...profile, audience: { ...profile.audience, ageRange: '25-34' } },
      'youtube_shorts'
    ).valid,
    false
  );
  // Platform target berubah: basi.
  assert.equal(validateResearchCache(entry, profile, 'tiktok').valid, false);
  assert.equal(validateResearchCache(null, profile, 'youtube_shorts').valid, false);
});
