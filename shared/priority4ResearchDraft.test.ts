import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMockOrchestratorForInput, buildMockComplianceForInput, FIXTURES } from '../server/providers/mockFixtures';
import { runAgent } from '../server/agentRunner';
import { SAMPLE_PROFILE_FOR_TEST, scriptwriterIn } from './agentInputs';
import type { ResearcherOutput, ScriptwriterOutput } from './agentSchemas';
import {
  buildResearchBrief,
  buildResearchContext,
  type ResearchResult,
} from './researchContext';
import { RunInputSchema, type ChannelProfile, type StyleProfile } from './schemas';
import {
  generateDraftTitleThumbnailOptions,
  isDraftTitleThumbnailStale,
  toDraftTitleThumbnailBrief,
} from './titleThumbnail';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import type { AgentResult } from './schemas';

const IDEA_TITLE = 'Dia Bilang Cuma Teman, Tapi Chat-nya Tiap Malam';

const research: ResearchResult = {
  nicheMap: 'Drama percintaan keseharian anak muda Indonesia, konflik chat dan gengsi.',
  contentPillars: [
    { name: 'Chat Terakhir', description: 'Chat lama yang dibalas tengah malam.' },
    { name: 'Gengsi vs Perasaan', description: 'Suka tapi malu mengaku duluan.' },
    { name: 'Uang Pas-pasan', description: 'Kencan hemat yang tetap romantis.' },
  ],
  series: [
    { name: 'Chat Terakhir', format: 'Drama Shorts 45 detik vertikal 9:16', platform: 'youtube_shorts' },
    { name: 'Cuma Teman?', format: 'Drama Shorts dialog dua aktor', platform: 'youtube_shorts' },
  ],
  ideas: [
    {
      title: IDEA_TITLE,
      reason: 'Relate dengan penonton yang terjebak friendzone.',
      score: 88,
      originalAngle: 'Sudut dari notifikasi chat jam 23.47 yang selalu dibalas cepat.',
      evidence: 'Komentar penonton seri sebelumnya ramai soal chat tengah malam.',
    },
    ...[2, 3, 4, 5].map((n) => ({
      title: `Ide percintaan ${n}`,
      reason: 'Cadangan seri.',
      score: 70,
      originalAngle: `Sudut cadangan ${n}.`,
      evidence: `Bukti cadangan ${n}.`,
    })),
  ],
  calendar: [
    { day: 'Senin', topic: IDEA_TITLE, platform: 'youtube_shorts' },
    { day: 'Rabu', topic: 'Ide percintaan 2', platform: 'youtube_shorts' },
    { day: 'Jumat', topic: 'Ide percintaan 3', platform: 'youtube_shorts' },
  ],
};

const romanceProfile: ChannelProfile = {
  ...SAMPLE_PROFILE_FOR_TEST,
  niche: 'Lainnya',
  customNiche: 'Drama percintaan relate',
  tone: 'Santai dan emosional',
  audience: {
    ageRange: '18-24',
    interests: ['Percintaan', 'Drama'],
    level: 'Pemula',
  },
  visualStyle: { mode: 'template', template: 'Drama vertikal dua aktor' },
};

const styleProfile: StyleProfile = {
  id: 'gaya-romansa',
  name: 'Romansa Malam',
  referenceIds: [],
  weights: {},
  edited: false,
  attributes: {
    rhythm: { value: { pattern: 'Cepat', avgShotSec: 3, cutsPerMin: 20 }, confidence: 'high', source: 'manual' },
    hookVisual: { value: 'Close-up layar chat menyala di kamar gelap', confidence: 'high', source: 'manual' },
    color: { value: { mood: 'Hangat malam', dominantColors: ['#1F1147', '#FFD166', '#FFFFFF'] }, confidence: 'high', source: 'manual' },
    onScreenText: { value: 'Teks besar bawah', confidence: 'high', source: 'manual' },
    subtitle: { value: 'Subtitle putih', confidence: 'high', source: 'manual' },
    assets: { value: 'Aktor drama', confidence: 'high', source: 'manual' },
    composition: { value: 'Dua aktor bergantian', confidence: 'high', source: 'manual' },
    transitions: { value: 'Cut bersih', confidence: 'high', source: 'manual' },
    audio: { value: 'Piano lembut', confidence: 'high', source: 'manual' },
    thumbnail: { value: 'Wajah aktor kaget + gelembung chat besar', confidence: 'high', source: 'manual' },
  },
};

function makeResult(agentId: AgentResult['agentId'], output: unknown): AgentResult {
  return {
    agentId,
    output,
    model: 'mock-sim-v1',
    providerId: 'mock',
    isMock: true,
    latencyMs: 5,
  };
}

function makeCtx(captured: Map<string, Record<string, unknown>>): PipelineContext {
  return {
    profile: romanceProfile,
    styleProfiles: [styleProfile],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    onRunUpdate: () => {},
    onHistorySave: () => {},
    runAgentFn: async (req) => {
      captured.set(req.agentId, req.input as Record<string, unknown>);
      if (req.agentId === 'researcher') return makeResult('researcher', research);
      if (req.agentId === 'scriptwriter') {
        const input = req.input as {
          researchBrief?: {
            status?: string;
            selectedIdea?: { evidence?: string; originalAngle?: string };
          };
          styleHints?: {
            rhythmPattern?: string;
            avgShotSec?: number;
            cutsPerMin?: number;
            hookVisual?: string;
          };
        };
        const script = structuredClone(FIXTURES.scriptwriter) as ScriptwriterOutput;
        const evidence = input.researchBrief?.selectedIdea?.evidence;
        if (input.researchBrief?.status === 'available' && evidence) {
          script.factualClaims = [
            {
              claim: evidence,
              basis: 'research',
              evidenceRef: `${evidence} ${input.researchBrief.selectedIdea?.originalAngle ?? ''}`,
              sectionIndex: 1,
            },
          ];
          script.cta = `${evidence} Pilar/seri riset: Chat Terakhir`;
        }
        if (input.styleHints) {
          script.styleApplied = {
            ...input.styleHints,
            applicationNote: `Ritme ${input.styleHints.rhythmPattern ?? 'cepat'} dan hook ${input.styleHints.hookVisual ?? 'pembuka'} diterapkan.`,
          };
        }
        return makeResult('scriptwriter', script);
      }
      const fixture = FIXTURES[req.agentId as keyof typeof FIXTURES];
      return makeResult(
        req.agentId,
        req.agentId === 'compliance'
          ? buildMockComplianceForInput(req.input as Record<string, unknown>)
          : req.agentId === 'orchestrator'
            ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
            : fixture
      );
    },
  };
}

test('Prioritas 4: riset pipeline sampai utuh ke input Penulis (sudut/bukti/pilar/seri)', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const run = await runPipeline(
    { topic: IDEA_TITLE, targetPlatform: 'youtube_shorts', includeResearch: true },
    makeCtx(captured)
  );
  assert.equal(run.status, 'completed');
  const scriptInput = captured.get('scriptwriter')!;
  assert.deepEqual(scriptInput.researchResult, research);
  const brief = scriptInput.researchBrief as ReturnType<typeof buildResearchBrief>;
  assert.equal(brief.status, 'available');
  assert.equal(brief.selectedIdea?.title, IDEA_TITLE);
  assert.match(brief.selectedIdea?.originalAngle ?? '', /23\.47/);
  assert.match(brief.selectedIdea?.evidence ?? '', /chat tengah malam/);
  assert.deepEqual(
    brief.contentPillars?.map((p) => p.name),
    ['Chat Terakhir', 'Gengsi vs Perasaan', 'Uang Pas-pasan']
  );
  assert.deepEqual(
    brief.series?.map((s) => s.name),
    ['Chat Terakhir', 'Cuma Teman?']
  );
  // Skema input server menerima brief + hasil utuh tanpa membuang field.
  const parsed = scriptwriterIn.parse(scriptInput);
  assert.equal(parsed.researchBrief?.selectedIdea?.originalAngle, brief.selectedIdea?.originalAngle);
  assert.deepEqual(parsed.researchResult, research as ResearcherOutput);
  // Kepatuhan ikut melihat sudut/bukti/seri, bukan cuma judul ide.
  const compInput = captured.get('compliance')!;
  assert.match(String(compInput.researchSummary), /23\.47/);
  assert.match(String(compInput.researchSummary), /Cuma Teman\?/);
});

test('Prioritas 4: riset halaman Ide dibawa RunInput utuh ke Penulis tanpa mengulang Periset', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const input = RunInputSchema.parse({
    topic: IDEA_TITLE,
    targetPlatform: 'youtube_shorts',
    includeResearch: false,
    researchContext: buildResearchContext(research, IDEA_TITLE, 'ideas'),
  });
  const run = await runPipeline(input, makeCtx(captured));
  assert.equal(run.status, 'completed');
  assert.equal(captured.has('researcher'), false);
  const scriptInput = captured.get('scriptwriter')!;
  assert.deepEqual(scriptInput.researchResult, research);
  const brief = scriptInput.researchBrief as ReturnType<typeof buildResearchBrief>;
  assert.equal(brief.status, 'available');
  assert.equal(brief.selectedIdea?.title, IDEA_TITLE);
  const orchInput = captured.get('orchestrator')!;
  assert.deepEqual(orchInput.researchOutput, research);
});

test('Prioritas 4: tanpa riset Penulis tetap jalan dengan catatan jujur, bukti tidak dikarang', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const run = await runPipeline(
    { topic: 'Chat terakhir dari mantan', targetPlatform: 'youtube_shorts', includeResearch: false },
    makeCtx(captured)
  );
  assert.equal(run.status, 'completed');
  const scriptInput = captured.get('scriptwriter')!;
  assert.equal(scriptInput.researchResult, undefined);
  const brief = scriptInput.researchBrief as ReturnType<typeof buildResearchBrief>;
  assert.equal(brief.status, 'skipped');
  assert.match(brief.note, /jangan mengarang bukti/i);
  assert.equal(brief.selectedIdea, undefined);
});

test('Prioritas 4: bukti/sudut hilang dan topik berganti dinyatakan jujur di brief', () => {
  const noEvidence: ResearchResult = {
    ...research,
    ideas: research.ideas.map((idea, i) =>
      i === 0 ? { title: idea.title, reason: idea.reason, score: idea.score } : idea
    ),
  };
  const brief = buildResearchBrief({ result: noEvidence, topic: IDEA_TITLE });
  assert.equal(brief.status, 'available');
  assert.match(brief.note, /bukti \(evidence\) ide terpilih belum tersedia/);
  assert.match(brief.note, /jangan mengarang penggantinya/);
  assert.equal(brief.selectedIdea?.evidence, undefined);

  // Topik diganti dari ide terpilih: ide lama tidak ditandai terpilih.
  const changed = buildResearchBrief({
    result: research,
    selectedIdeaTitle: IDEA_TITLE,
    topic: 'Topik percintaan yang sama sekali lain',
  });
  assert.equal(changed.selectedIdea, undefined);
  assert.match(changed.note, /tidak ada ide riset yang cocok persis/);
  assert.equal(changed.contentPillars?.length, 3);
});

test('Prioritas 4: draft judul/thumbnail memakai konteks riset/profil/gaya, bukan pola edukasi generik', () => {
  const draft = generateDraftTitleThumbnailOptions({
    topic: IDEA_TITLE,
    platform: 'youtube_shorts',
    profile: romanceProfile,
    styleProfile,
    researchResult: research,
    selectedResearchIdeaTitle: IDEA_TITLE,
  });
  const allText = JSON.stringify(draft.options);
  assert.match(allText, /23\.47/); // sudut orisinal riset
  assert.match(allText, /Chat Terakhir/); // pilar/seri riset
  assert.match(allText, /gelembung chat besar/); // pola thumbnail profil gaya
  assert.match(allText, /#FFD166/); // warna profil gaya
  assert.match(allText, /9:16/);
  assert.doesNotMatch(allText, /MITOS VS FAKTA|Fakta Penting|KENAPA BISA|60 DETIK PAHAM|BEDAH DATA/);
  assert.match(draft.contextSummary ?? '', /Drama percintaan relate/);
  assert.match(draft.contextSummary ?? '', /riset ide terpilih/);
  const brief = toDraftTitleThumbnailBrief(draft);
  assert.equal(brief.topic, IDEA_TITLE);
  assert.equal(brief.contextFingerprint, draft.contextFingerprint);

  // Tanpa riset/gaya: dinyatakan jujur, tidak dikarang.
  const bare = generateDraftTitleThumbnailOptions({
    topic: IDEA_TITLE,
    platform: 'youtube_shorts',
    profile: romanceProfile,
  });
  assert.match(bare.contextSummary ?? '', /tanpa hasil riset/);
  assert.match(bare.contextSummary ?? '', /Drama vertikal dua aktor/);
});

test('Prioritas 4: draft basi saat topik/platform/profil/gaya/riset berubah', () => {
  const params = {
    topic: IDEA_TITLE,
    platform: 'youtube_shorts' as const,
    profile: romanceProfile,
    styleProfile,
    researchResult: research,
    selectedResearchIdeaTitle: IDEA_TITLE,
  };
  const draft = generateDraftTitleThumbnailOptions(params);
  assert.equal(isDraftTitleThumbnailStale(draft, params), false);
  assert.equal(
    isDraftTitleThumbnailStale(draft, { ...params, topic: 'Topik lain sama sekali' }),
    true
  );
  assert.equal(
    isDraftTitleThumbnailStale(draft, { ...params, platform: 'tiktok' }),
    true
  );
  assert.equal(
    isDraftTitleThumbnailStale(draft, {
      ...params,
      profile: { ...romanceProfile, customNiche: 'Komedi keluarga' },
    }),
    true
  );
  assert.equal(
    isDraftTitleThumbnailStale(draft, { ...params, styleProfile: undefined }),
    true
  );
  const changedResearch: ResearchResult = {
    ...research,
    ideas: research.ideas.map((idea, i) =>
      i === 0 ? { ...idea, originalAngle: 'Sudut yang sudah diganti total.' } : idea
    ),
  };
  assert.equal(
    isDraftTitleThumbnailStale(draft, { ...params, researchResult: changedResearch }),
    true
  );
});

test('Prioritas 4: mock Penulis mencerminkan brief riset dan tetap berlabel simulasi', async () => {
  const config = {
    ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'scriptwriter')!,
    providerId: 'mock' as const,
    model: 'mock-sim-v1',
  };
  const withResearch = await runAgent({
    agentId: 'scriptwriter',
    mode: 'default',
    input: {
      topic: IDEA_TITLE,
      targetPlatform: 'youtube_shorts',
      researchResult: research,
      researchBrief: buildResearchBrief({ result: research, topic: IDEA_TITLE }),
    },
    profile: romanceProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config,
  });
  const out = withResearch.output as ScriptwriterOutput;
  assert.equal(withResearch.isMock, true);
  assert.equal(out.factualClaims?.[0].basis, 'research');
  assert.match(out.factualClaims?.[0].evidenceRef ?? '', /23\.47/);
  assert.match(out.cta, /chat tengah malam/);
  assert.match(out.cta, /Pilar\/seri riset: Chat Terakhir/);

  const withoutResearch = await runAgent({
    agentId: 'scriptwriter',
    mode: 'default',
    input: {
      topic: IDEA_TITLE,
      targetPlatform: 'youtube_shorts',
      researchBrief: buildResearchBrief({ skippedReason: 'Periset dilewati.' }),
    },
    profile: romanceProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config,
  });
  const bareOut = withoutResearch.output as ScriptwriterOutput;
  assert.match(bareOut.cta, /\[SIMULASI MOCK\] Catatan: riset tidak tersedia/);
});
