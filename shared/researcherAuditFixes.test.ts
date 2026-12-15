import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENTS } from './agentRegistry';
import {
  buildDerivedUploadCalendar,
  parsePostingFrequencyPerWeek,
  ResearcherOutputSchema,
  ResearchResultSchema,
  researchDramaViolation,
  researchEvidenceViolation,
  type ResearchResult,
} from './researchContext';
import {
  clearCatalogFreeModelsForTests,
  getCatalogModelSearchSupport,
  recordCatalogModelSearchSupport,
} from '../server/config';
import { FIXTURES, buildMockDramaResearch } from '../server/providers/mockFixtures';

function validResearch(): Record<string, unknown> {
  return structuredClone(FIXTURES.researcher) as Record<string, unknown>;
}

test('tugas 1: nicheMap terstruktur wajib, hasil lama teks tetap terbaca', () => {
  const parsed = ResearcherOutputSchema.parse(validResearch());
  assert.equal(typeof parsed.nicheMap, 'object');
  assert.equal('calendar' in parsed, false);

  const generic = validResearch();
  (generic.nicheMap as Record<string, unknown>).summary = 'Bagus';
  assert.equal(ResearcherOutputSchema.safeParse(generic).success, false);

  const legacy = validResearch();
  legacy.nicheMap = 'Peta niche lama teks bebas.';
  legacy.calendar = [
    { day: 'Senin', topic: 'Topik lama', platform: 'youtube_shorts' },
    { day: 'Rabu', topic: 'Topik lama dua', platform: 'youtube_shorts' },
    { day: 'Jumat', topic: 'Topik lama tiga', platform: 'youtube_shorts' },
  ];
  assert.equal(ResearchResultSchema.safeParse(legacy).success, true);
  assert.equal(ResearcherOutputSchema.safeParse(legacy).success, false);
});

test('tugas 2: pilar/seri bermakna, tidak duplikat, seri dan ide nyambung pilar', () => {
  const dup = validResearch();
  (dup.contentPillars as Array<Record<string, unknown>>)[1].name = (
    dup.contentPillars as Array<Record<string, unknown>>
  )[0].name;
  assert.equal(ResearcherOutputSchema.safeParse(dup).success, false);

  const badSeries = validResearch();
  (badSeries.series as Array<Record<string, unknown>>)[0].pillarName =
    'Pilar yang tidak ada';
  assert.equal(ResearcherOutputSchema.safeParse(badSeries).success, false);

  const badIdea = validResearch();
  (badIdea.ideas as Array<Record<string, unknown>>)[0].pillarName =
    'Pilar yang tidak ada';
  assert.equal(ResearcherOutputSchema.safeParse(badIdea).success, false);

  const badIdeaSeries = validResearch();
  (badIdeaSeries.ideas as Array<Record<string, unknown>>)[0].seriesName =
    'Seri yang tidak ada';
  assert.equal(ResearcherOutputSchema.safeParse(badIdeaSeries).success, false);
});

test('tugas 3: skor rata-rata lima unsur, peringkat menurun, judul unik', () => {
  const badScore = validResearch();
  (badScore.ideas as Array<Record<string, unknown>>)[0].score = 99;
  assert.equal(ResearcherOutputSchema.safeParse(badScore).success, false);

  const badRank = validResearch();
  const ideas = badRank.ideas as Array<Record<string, unknown>>;
  [ideas[0], ideas[1]] = [ideas[1], ideas[0]];
  assert.equal(ResearcherOutputSchema.safeParse(badRank).success, false);

  const dupTitle = validResearch();
  const dupIdeas = dupTitle.ideas as Array<Record<string, unknown>>;
  dupIdeas[1].title = dupIdeas[0].title;
  assert.equal(ResearcherOutputSchema.safeParse(dupTitle).success, false);
});

test('tugas 4: faceless/beraktor menolak field percintaan, tanpa mode tidak menebak', () => {
  const faceless = validResearch();
  (faceless.ideas as Array<Record<string, unknown>>)[0].conflict =
    'Konflik percintaan yang seharusnya tidak ada di faceless.';
  assert.equal(ResearcherOutputSchema.safeParse(faceless).success, false);

  const actor = validResearch();
  actor.contentMode = 'beraktor_umum';
  for (const idea of actor.ideas as Array<Record<string, unknown>>) {
    idea.actorFeasibility =
      'Bisa dibawakan aktor terdaftar di lokasi sederhana ruang studio.';
  }
  (actor.ideas as Array<Record<string, unknown>>)[0].cliffhanger =
    'Cliffhanger percintaan yang tidak boleh dipaksakan.';
  assert.equal(ResearcherOutputSchema.safeParse(actor).success, false);

  const parsed = ResearchResultSchema.parse(validResearch());
  assert.equal(
    researchDramaViolation(parsed, {
      texts: ['Drama percintaan mantan cemburu'],
      actorNames: ['Raka'],
    }),
    null
  );
});

test('tugas 5: kalender bukan tugas Periset, aplikasi membuat slot deterministik', () => {
  const tasks = AGENTS.researcher.tasks.join('\n');
  assert.match(tasks, /Kalender slot unggah BUKAN tugas Periset/);
  assert.doesNotMatch(tasks, /Menyusun kalender/);
  assert.equal(
    AGENTS.researcher.skills.some((skill) => /kalender/i.test(skill)),
    false
  );

  assert.equal(parsePostingFrequencyPerWeek('1x/minggu'), 1);
  assert.equal(parsePostingFrequencyPerWeek('2-3x/minggu'), 3);
  assert.equal(parsePostingFrequencyPerWeek('Harian'), 7);
  assert.equal(parsePostingFrequencyPerWeek('Lebih dari 1x/hari'), 7);
  assert.equal(parsePostingFrequencyPerWeek('Lainnya', '4 kali seminggu'), 4);
  assert.equal(parsePostingFrequencyPerWeek('Lainnya'), null);

  const parsed = ResearchResultSchema.parse(validResearch());
  const derived = buildDerivedUploadCalendar({
    ideas: parsed.ideas,
    postingFrequency: '2-3x/minggu',
    platform: 'youtube_shorts',
    referenceDate: new Date(2026, 11, 14), // Senin
  });
  assert.equal(derived.slotsPerWeek, 3);
  assert.deepEqual(
    derived.slots.map((slot) => slot.dateISO),
    ['2026-12-14', '2026-12-16', '2026-12-18']
  );
  assert.deepEqual(
    derived.slots.map((slot) => slot.topic),
    parsed.ideas.slice(0, 3).map((idea) => idea.title)
  );
});

test('tugas 6: bukti terikat sumber grounding, kosong wajib bukti belum cukup', () => {
  const parsed = ResearchResultSchema.parse(validResearch()) as ResearchResult;
  for (const idea of parsed.ideas) {
    idea.evidence = 'Klaim tren generik tanpa menyebut sumber apa pun.';
  }
  if (typeof parsed.nicheMap !== 'string') {
    for (const gap of parsed.nicheMap.contentGaps) {
      gap.evidenceBasis = 'Celah diklaim ada tanpa dasar sumber apa pun.';
    }
  }
  assert.match(
    researchEvidenceViolation(parsed, {
      searchAttempted: true,
      sources: [{ title: 'Laporan Tren Contoh', url: 'https://example.com/tren' }],
    }) ?? '',
    /sumber grounding/
  );
  assert.match(
    researchEvidenceViolation(parsed, { searchAttempted: true, sources: [] }) ?? '',
    /bukti belum cukup/
  );
  assert.match(
    researchEvidenceViolation(parsed, { searchAttempted: false, sources: [] }) ?? '',
    /bukti belum cukup/
  );
  assert.equal(
    researchEvidenceViolation(parsed, {
      searchAttempted: false,
      sources: [],
      isMock: true,
    }),
    null
  );

  const cited = structuredClone(parsed);
  for (const idea of cited.ideas) {
    idea.evidence = 'Berdasarkan laporan di example.com tentang topik ini.';
  }
  if (typeof cited.nicheMap !== 'string') {
    for (const gap of cited.nicheMap.contentGaps) {
      gap.evidenceBasis = 'Dasar bukti dari example.com untuk celah ini.';
    }
  }
  assert.equal(
    researchEvidenceViolation(cited, {
      searchAttempted: true,
      sources: [{ title: 'Laporan Tren Contoh', url: 'https://example.com/tren' }],
    }),
    null
  );
});

test('tugas 6: dukungan pencarian per model dari katalog dicatat apa adanya', () => {
  clearCatalogFreeModelsForTests();
  recordCatalogModelSearchSupport('openrouter', [
    ['model-dengan-search', true],
    ['model-tanpa-search', false],
  ]);
  assert.equal(getCatalogModelSearchSupport('openrouter', 'model-dengan-search'), true);
  assert.equal(getCatalogModelSearchSupport('openrouter', 'model-tanpa-search'), false);
  assert.equal(getCatalogModelSearchSupport('openrouter', 'model-asing'), undefined);
  clearCatalogFreeModelsForTests();
});

test('mock Periset faceless dan drama lolos skema ketat tanpa calendar', () => {
  assert.equal(ResearcherOutputSchema.safeParse(FIXTURES.researcher).success, true);
  const drama = buildMockDramaResearch(['Raka', 'Sinta']);
  assert.equal(ResearcherOutputSchema.safeParse(drama).success, true);
  assert.equal('calendar' in (drama as Record<string, unknown>), false);
});
