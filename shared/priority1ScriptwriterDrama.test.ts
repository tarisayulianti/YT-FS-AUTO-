import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptDramaViolation, scriptwriterOut } from './agentSchemas';
import { buildEpisodeMemory, scriptwriterIn } from './agentInputs';
import { AGENTS } from './agentRegistry';
import { mockProvider } from '../server/providers/mock';
import {
  buildMockDramaScript,
  summarizeActorsForScriptwriter,
  type ActorProfile,
} from './production';

const ACTORS: ActorProfile[] = [
  {
    id: 'yonk',
    characterName: 'Yonk',
    appearance: 'Pria Indonesia dewasa',
    wardrobe: 'Kaos hitam',
    referencePhotos: [{ assetId: 'foto-yonk', role: 'primary' }],
    consentConfirmed: true,
  },
  {
    id: 'sari',
    characterName: 'Sari',
    appearance: 'Wanita Indonesia dewasa',
    wardrobe: 'Kemeja putih',
    referencePhotos: [{ assetId: 'foto-sari', role: 'primary' }],
    consentConfirmed: true,
  },
];
const BRIEFS = summarizeActorsForScriptwriter(ACTORS);
const IDS = ACTORS.map((a) => a.id);

function dramaScript() {
  return structuredClone(buildMockDramaScript(BRIEFS));
}

test('Prioritas 1: brief Penulis membawa actorId tanpa foto/voice/assetId', () => {
  assert.deepEqual(BRIEFS, [
    { actorId: 'yonk', characterName: 'Yonk', appearance: 'Pria Indonesia dewasa', wardrobe: 'Kaos hitam' },
    { actorId: 'sari', characterName: 'Sari', appearance: 'Wanita Indonesia dewasa', wardrobe: 'Kemeja putih' },
  ]);
  assert.ok(!JSON.stringify(BRIEFS).includes('foto-yonk'));
});

test('Prioritas 1: dialog per aktor valid, beat hook-eskalasi-cliffhanger, hook terucap', () => {
  const script = dramaScript();
  assert.equal(scriptwriterOut.safeParse(script).success, true);
  assert.equal(scriptDramaViolation(script, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' }), null);
  assert.equal(script.script[0].beat, 'hook');
  assert.ok(script.script[0].durationSec <= 5);
  assert.equal(script.script[script.script.length - 1].beat, 'cliffhanger');
  assert.equal(script.estimatedDurationSec, 45);
  assert.ok(script.script.every((s) => s.durationSec <= 7));
  const speakers = new Set(script.script.flatMap((s) => s.dialogue.map((l) => l.actorId)));
  assert.deepEqual([...speakers].sort(), ['sari', 'yonk']);
  assert.ok(script.script.every((s) => s.dialogue.every((l) => l.emotion.trim().length > 0)));
  // Mock jujur berlabel simulasi.
  assert.ok(JSON.stringify(script).includes('[SIMULASI MOCK]'));
});

test('Prioritas 1: narator / narasi satu suara ditolak untuk drama beraktor', () => {
  const narrationOnly = {
    hooks: [
      'Kenapa chat mantan dibalas tengah malam?',
      'Ponselnya bergetar lagi, padahal janji setia baru diucapkan.',
      'Dalam 45 detik, satu pesan terhapus mengubah segalanya.',
    ],
    hookTypes: ['question', 'contrast', 'promise'] as Array<'question' | 'contrast' | 'promise'>,
    script: [
      {
        section: 'Hook',
        beat: 'hook' as const,
        durationSec: 4,
        narration: 'Kenapa chat mantan dibalas tengah malam?',
        onScreenText: 'Chat Tengah Malam',
      },
      ...Array.from({ length: 5 }, (_, index) => ({
        section: `Eskalasi ${index + 1}`,
        beat: 'escalation' as const,
        durationSec: 7,
        narration: 'Mereka bertengkar soal pesan yang dihapus diam-diam.',
        onScreenText: 'Pesan Dihapus',
      })),
      {
        section: 'Cliffhanger',
        beat: 'cliffhanger' as const,
        durationSec: 6,
        narration: 'Lalu pesan baru masuk: makasih semalam, maksudnya apa?',
        onScreenText: 'Pesan Masuk',
      },
    ],
    cta: 'Komentar',
    estimatedDurationSec: 45,
    factualClaims: [
      {
        claim: 'Kenapa chat mantan dibalas tengah malam?',
        basis: 'fiction' as const,
        evidenceRef: 'Dialog fiksi adegan drama, bukan klaim faktual.',
        sectionIndex: 0,
      },
    ],
  };
  // Skema generik masih menerima (jalur faceless), gerbang drama menolak.
  assert.equal(scriptwriterOut.safeParse(narrationOnly).success, true);
  assert.ok(scriptDramaViolation(narrationOnly, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('narator'));

  const narratorSpeaker = dramaScript();
  narratorSpeaker.script[1].dialogue[0].actorId = 'narator';
  assert.ok(scriptDramaViolation(narratorSpeaker, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('narator'));

  const silentActor = dramaScript();
  silentActor.script.forEach((s) => s.dialogue.forEach((l) => (l.actorId = 'yonk')));
  assert.ok(scriptDramaViolation(silentActor, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('tidak pernah bicara'));
});

test('Prioritas 1: hook wajib terucap <=5 detik dan cliffhanger wajib ada', () => {
  const hookNotSpoken = dramaScript();
  hookNotSpoken.hooks[0] = 'Hook yang tidak pernah diucapkan siapa pun';
  assert.ok(scriptDramaViolation(hookNotSpoken, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('hooks[0]'));

  const hookTooLong = dramaScript();
  hookTooLong.script[0].durationSec = 6;
  hookTooLong.estimatedDurationSec += 2;
  assert.ok(scriptDramaViolation(hookTooLong, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('5 detik'));

  const noCliffhanger = dramaScript();
  noCliffhanger.script[noCliffhanger.script.length - 1].beat = 'escalation';
  assert.ok(scriptDramaViolation(noCliffhanger, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' })?.includes('cliffhanger'));
  assert.equal(scriptwriterOut.safeParse(noCliffhanger).success, false);

  const narrationDrift = dramaScript();
  narrationDrift.script[1].narration = 'Narator menjelaskan perasaan mereka.';
  assert.equal(
    scriptwriterOut.safeParse(narrationDrift).success,
    false,
    'narration drama wajib gabungan dialog persis'
  );
});

test('Prioritas 1: jalur faceless valid tetap lolos tanpa aktor', () => {
  const faceless = {
    hooks: [
      'Kenapa detail kecil ini bisa mengubah hasil akhir?',
      'Detailnya terlihat sepele, padahal dampaknya terasa besar.',
      'Dalam 45 detik, kita bedah detail kecil yang menentukan hasil.',
    ],
    hookTypes: ['question', 'contrast', 'promise'] as Array<'question' | 'contrast' | 'promise'>,
    script: [
      {
        section: 'Hook',
        durationSec: 4,
        narration: 'Kenapa detail kecil ini bisa mengubah hasil akhir?',
        onScreenText: 'Detail Penentu',
      },
      ...Array.from({ length: 5 }, (_, index) => ({
        section: `Isi ${index + 1}`,
        durationSec: 7,
        narration: `Penjelasan inti bagian ${index + 1} disampaikan ringkas dan jelas.`,
        onScreenText: `Inti ${index + 1}`,
      })),
      {
        section: 'Penutup',
        durationSec: 6,
        narration: 'Simpan penjelasan ini untuk dibandingkan pada percobaan berikutnya.',
        onScreenText: 'Simpan Dulu',
      },
    ],
    cta: 'Komentar',
    estimatedDurationSec: 45,
    factualClaims: [
      {
        claim: 'Penjelasan inti bagian 1 disampaikan ringkas dan jelas.',
        basis: 'needs_verification' as const,
        evidenceRef: 'Perlu verifikasi: contoh tes tanpa riset nyata.',
        sectionIndex: 1,
      },
    ],
  };
  assert.equal(scriptwriterOut.safeParse(faceless).success, true);
  assert.equal(
    scriptDramaViolation(faceless, [], {
      contentMode: 'faceless',
      targetPlatform: 'youtube_shorts',
    }),
    null
  );
  assert.equal(
    scriptwriterIn.safeParse({ topic: 'Fakta unik', targetPlatform: 'youtube_shorts' }).success,
    true
  );
});

test('Prioritas 1: memori episode dari riwayat aktor sama, tidak mengarang bila tidak ada', () => {
  const previous = dramaScript();
  const history = [
    {
      id: 'run-lain',
      input: { topic: 'Topik aktor lain', actors: [{ id: 'orang-lain' }] },
      run: { steps: { scriptwriter: { result: { output: previous } } } },
    },
    {
      id: 'run-sebelumnya',
      input: { topic: 'Chat Terakhir episode 1', actors: [{ id: 'yonk' }, { id: 'sari' }] },
      run: { steps: { scriptwriter: { result: { output: previous } } } },
    },
  ];
  const memory = buildEpisodeMemory(history, IDS, 'run-sekarang');
  assert.equal(memory?.previousTopic, 'Chat Terakhir episode 1');
  assert.ok(memory?.previousCliffhanger?.includes('makasih semalam'));
  assert.deepEqual(memory?.sharedActorIds, ['yonk', 'sari']);
  assert.equal(
    scriptwriterIn.safeParse({
      topic: 'Chat Terakhir episode 2',
      targetPlatform: 'youtube_shorts',
      actors: BRIEFS,
      episodeMemory: memory,
    }).success,
    true
  );
  assert.equal(buildEpisodeMemory([], IDS, 'run-sekarang'), undefined);
  assert.equal(buildEpisodeMemory(history, ['aktor-asing'], 'run-sekarang'), undefined);
  // Run yang sedang jalan tidak boleh jadi memori dirinya sendiri.
  assert.equal(
    buildEpisodeMemory(
      [{ ...history[1], id: 'run-sekarang' }],
      IDS,
      'run-sekarang'
    ),
    undefined
  );
});

test('Prioritas 1: prompt Penulis melarang narator drama dan contohnya percintaan', () => {
  const spec = AGENTS.scriptwriter;
  const tasks = spec.tasks.join('\n');
  assert.ok(tasks.includes('DILARANG narator'));
  assert.ok(tasks.includes('cliffhanger'));
  assert.ok(tasks.includes('episodeMemory'));
  assert.ok(tasks.includes('hooks[0]'));
  assert.ok((spec.examples ?? []).join('\n').includes('cuma teman'));
});

test('Prioritas 1: mock Penulis mode drama eksplisit menghasilkan drama, tanpa mode fixture faceless', async () => {
  const base = {
    system: '',
    messages: [{ role: 'user' as const, content: 'tes' }],
    schemaId: 'scriptwriter' as const,
    jsonMode: 'json_object' as const,
    temperature: null,
    maxTokens: 1000,
    useSearch: false,
    timeoutMs: 1000,
  };
  const drama = await mockProvider.generate({ ...base, contentMode: 'drama_percintaan' as const, scriptwriterActors: BRIEFS }, 'mock');
  const parsedDrama = scriptwriterOut.parse(drama.json);
  assert.equal(scriptDramaViolation(parsedDrama, IDS, { contentMode: 'drama_percintaan', targetPlatform: 'youtube_shorts' }), null);
  const faceless = await mockProvider.generate(base, 'mock');
  const parsedFaceless = scriptwriterOut.parse(faceless.json);
  assert.ok(parsedFaceless.script.every((section) => !section.dialogue));
});
