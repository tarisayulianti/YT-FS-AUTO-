import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMockDramaPackaging,
  buildMockDramaResearch,
  FIXTURES,
} from '../server/providers/mockFixtures';
import { runAgent } from '../server/agentRunner';
import { validateOutput } from '../server/validation';
import { AGENTS } from './agentRegistry';
import {
  packagingDramaViolation,
  packagingOut,
  researcherOut,
  type PackagingOutput,
  type ResearcherOutput,
} from './agentSchemas';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import {
  isDramaContext,
  ResearchResultSchema,
  researchDramaViolation,
  type ResearchResult,
} from './researchContext';
import type { ChannelProfile } from './schemas';
import { runPipeline, type PipelineContext } from '../src/agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import {
  buildMockDramaScript,
  buildMockProductionPlan,
  summarizeActorsForScriptwriter,
  type ActorProfile,
} from './production';

const ACTORS: ActorProfile[] = [
  {
    id: 'raka',
    characterName: 'Raka',
    appearance: 'Pria Indonesia dewasa, rambut hitam pendek',
    wardrobe: 'Kaos hitam dan jaket denim',
    referencePhotos: [{ assetId: 'actor-raka-primary', role: 'primary' }],
    consentConfirmed: true,
  },
  {
    id: 'sinta',
    characterName: 'Sinta',
    appearance: 'Wanita Indonesia dewasa, rambut panjang',
    wardrobe: 'Blus krem dan celana cokelat',
    referencePhotos: [{ assetId: 'actor-sinta-primary', role: 'primary' }],
    consentConfirmed: true,
  },
];

const romanceProfile: ChannelProfile = {
  ...SAMPLE_PROFILE_FOR_TEST,
  contentMode: 'drama_percintaan',
  niche: 'Lainnya',
  customNiche: 'Drama percintaan relate',
  tone: 'Santai dan emosional',
  audience: { ageRange: '18-24', interests: ['Percintaan', 'Drama'], level: 'Pemula' },
  visualStyle: { mode: 'template', template: 'Drama vertikal dua aktor' },
};

const facelessResearch = FIXTURES.researcher as ResearchResult;
const dramaResearch = buildMockDramaResearch(['Raka', 'Sinta']) as ResearchResult;
const facelessPackaging = FIXTURES.packaging as PackagingOutput;
const dramaPackaging = buildMockDramaPackaging({
  actorNames: ['Raka', 'Sinta'],
  seriesLabel: 'Chat Terakhir',
}) as PackagingOutput;

test('P4 skema Periset ketat: tepat 10 ide, bukti/sudut/scoreBreakdown wajib', () => {
  assert.equal(facelessResearch.ideas.length, 10);
  assert.equal(researcherOut.safeParse(facelessResearch).success, true);
  assert.equal(researcherOut.safeParse(dramaResearch).success, true);

  // Ide <10 ditolak skema output baru.
  assert.equal(
    researcherOut.safeParse({
      ...facelessResearch,
      ideas: facelessResearch.ideas.slice(0, 9),
    }).success,
    false
  );
  // Tanpa bukti ditolak.
  const noEvidence = {
    ...facelessResearch,
    ideas: facelessResearch.ideas.map((idea, i) =>
      i === 0 ? { ...idea, evidence: undefined } : idea
    ),
  };
  assert.equal(researcherOut.safeParse(noEvidence).success, false);
  const emptyEvidence = {
    ...facelessResearch,
    ideas: facelessResearch.ideas.map((idea, i) =>
      i === 0 ? { ...idea, evidence: '  ' } : idea
    ),
  };
  assert.equal(researcherOut.safeParse(emptyEvidence).success, false);
  // Tanpa sudut orisinal / scoreBreakdown ditolak.
  assert.equal(
    researcherOut.safeParse({
      ...facelessResearch,
      ideas: facelessResearch.ideas.map((idea, i) =>
        i === 0 ? { ...idea, originalAngle: undefined } : idea
      ),
    }).success,
    false
  );
  assert.equal(
    researcherOut.safeParse({
      ...facelessResearch,
      ideas: facelessResearch.ideas.map((idea, i) =>
        i === 0 ? { ...idea, scoreBreakdown: undefined } : idea
      ),
    }).success,
    false
  );
  // contentMode wajib eksplisit.
  const { contentMode: _mode, ...noMode } = facelessResearch;
  assert.equal(researcherOut.safeParse(noMode).success, false);
});

test('P4 skema Periset drama: konflik/hook/cliffhanger/kelayakan aktor wajib per ide', () => {
  for (const field of ['conflict', 'hook', 'cliffhanger', 'actorFeasibility'] as const) {
    const missing = {
      ...dramaResearch,
      ideas: dramaResearch.ideas.map((idea, i) =>
        i === 0 ? { ...idea, [field]: undefined } : idea
      ),
    };
    assert.equal(
      researcherOut.safeParse(missing).success,
      false,
      `drama tanpa ${field} harus ditolak`
    );
  }
  // Faceless lama: field drama kosong tetap lolos skema ketat.
  assert.equal(facelessResearch.contentMode, 'faceless');
  assert.equal(
    facelessResearch.ideas.every((idea) => !idea.conflict && !idea.cliffhanger),
    true
  );
  // Data riset lama (5 ide, tanpa bukti) tetap terbaca skema simpan.
  const legacy: ResearchResult = {
    nicheMap: 'Peta lama',
    contentPillars: facelessResearch.contentPillars,
    series: facelessResearch.series,
    ideas: facelessResearch.ideas
      .slice(0, 5)
      .map(({ title, reason, score }) => ({ title, reason, score })),
    calendar: facelessResearch.calendar,
  };
  assert.equal(ResearchResultSchema.safeParse(legacy).success, true);
  assert.equal(researcherOut.safeParse(legacy).success, false);
});

test('P4 gerbang drama Periset: konteks drama tidak bisa dilabeli faceless', () => {
  assert.equal(isDramaContext({ texts: ['Drama percintaan relate'] }), true);
  assert.equal(isDramaContext({ texts: ['Chat terakhir dari mantan'] }), true);
  assert.equal(isDramaContext({ actorNames: ['Raka'] }), true);
  assert.equal(isDramaContext({ texts: ['Sains dan fakta unik', 'Cara kerja jam atom'] }), false);

  // Mode eksplisit user yang menggerbang; aktor/kata kunci saja tidak menebak.
  const dramaFacts = {
    contentMode: 'drama_percintaan' as const,
    texts: ['Drama percintaan relate'],
    actorNames: ['Raka', 'Sinta'],
  };
  assert.match(
    researchDramaViolation(facelessResearch, dramaFacts) ?? '',
    /contentMode "drama_percintaan"/
  );
  assert.equal(researchDramaViolation(dramaResearch, dramaFacts), null);
  // Di luar konteks drama, faceless lama tidak digerbang.
  assert.equal(
    researchDramaViolation(facelessResearch, { texts: ['Sains dan fakta unik'] }),
    null
  );
  // Kelayakan aktor tanpa nama aktor terdaftar/lokasi sederhana ditolak gerbang.
  const vagueFeasibility: ResearchResult = {
    ...dramaResearch,
    ideas: dramaResearch.ideas.map((idea, i) =>
      i === 0
        ? { ...idea, actorFeasibility: 'Bisa diproduksi dengan mudah dan murah sekali.' }
        : idea
    ),
  };
  assert.match(
    researchDramaViolation(vagueFeasibility, dramaFacts) ?? '',
    /aktor terdaftar/
  );

  // Jalur server validateOutput memakai gerbang yang sama.
  assert.equal(
    validateOutput(
      'researcher',
      { json: facelessResearch },
      { researcherDramaFacts: dramaFacts }
    ).ok,
    false
  );
  assert.equal(
    validateOutput(
      'researcher',
      { json: dramaResearch },
      { researcherDramaFacts: dramaFacts }
    ).ok,
    true
  );
  assert.equal(validateOutput('researcher', { json: facelessResearch }).ok, true);
});

test('P4 Packaging drama lolos, generik ditolak di konteks drama, faceless lama tetap', () => {
  assert.equal(packagingOut.safeParse(dramaPackaging).success, true);
  assert.equal(packagingOut.safeParse(facelessPackaging).success, true);

  const dramaFacts = {
    texts: ['Drama percintaan relate'],
    actorNames: ['Raka', 'Sinta'],
    seriesLabel: 'Chat Terakhir',
  };
  assert.equal(packagingDramaViolation(dramaPackaging, dramaFacts), null);
  assert.match(
    packagingDramaViolation(facelessPackaging, dramaFacts) ?? '',
    /episodeLabel/
  );
  assert.equal(
    packagingDramaViolation(facelessPackaging, { texts: ['Sains dan fakta unik'] }),
    null
  );

  // Thumbnail drama tanpa wajah aktor ditolak gerbang.
  const noFace: PackagingOutput = {
    ...dramaPackaging,
    thumbnailConcepts: dramaPackaging.thumbnailConcepts.map((concept) => ({
      ...concept,
      visualElements: 'Ilustrasi hati merah besar di latar gelap',
      actorFace: 'Ilustrasi hati merah besar',
    })),
  };
  assert.match(packagingDramaViolation(noFace, dramaFacts) ?? '', /actorFace|wajah aktor/);

  // Packaging berbentuk drama setengah (label ada, actorFace hilang) ditolak skema.
  const halfDrama: PackagingOutput = {
    ...dramaPackaging,
    thumbnailConcepts: dramaPackaging.thumbnailConcepts.map(
      ({ actorFace: _face, ...concept }) => concept
    ),
  };
  assert.equal(packagingOut.safeParse(halfDrama).success, false);

  // Batas existing tetap: judul >70 dan mainText >24 ditolak walau drama.
  assert.equal(
    packagingOut.safeParse({
      ...dramaPackaging,
      titles: ['x'.repeat(71), ...dramaPackaging.titles.slice(1)],
    }).success,
    false
  );
  assert.equal(
    packagingOut.safeParse({
      ...dramaPackaging,
      thumbnailConcepts: dramaPackaging.thumbnailConcepts.map((concept, i) =>
        i === 0 ? { ...concept, mainText: 'x'.repeat(25) } : concept
      ),
    }).success,
    false
  );

  assert.equal(
    validateOutput(
      'packaging',
      { json: facelessPackaging },
      { packagingFacts: dramaFacts }
    ).ok,
    false
  );
  assert.equal(
    validateOutput(
      'packaging',
      { json: dramaPackaging },
      { packagingFacts: dramaFacts }
    ).ok,
    true
  );
});

test('P4 prompt Periset+Packaging: formula drama + contoh bagus/buruk percintaan', () => {
  const researcherText = JSON.stringify(AGENTS.researcher);
  assert.match(researcherText, /tepat 10 ide/);
  assert.match(researcherText, /contentMode wajib \\"drama_percintaan\\"/);
  assert.match(researcherText, /conflict: konflik percintaan yang relate/);
  assert.match(researcherText, /hook: kalimat pembuka.*3-5 detik/);
  assert.match(researcherText, /cliffhanger: akhir episode/);
  assert.match(researcherText, /actorFeasibility: ide bisa dimainkan aktor terdaftar/);
  assert.match(researcherText, /BAGUS \(drama percintaan\)/);
  assert.match(researcherText, /BURUK \(drama percintaan\)/);
  assert.match(researcherText, /MODE FACELESS/);

  const packagingText = JSON.stringify(AGENTS.packaging);
  assert.match(packagingText, /judul wajib formula konflik\/cliffhanger/);
  assert.match(packagingText, /episodeLabel sebagai label episode\/seri/);
  assert.match(packagingText, /wajah aktor sebagai subjek dominan/);
  assert.match(packagingText, /actorFace diisi nama aktor/);
  assert.match(packagingText, /BAGUS \(drama percintaan\)/);
  assert.match(packagingText, /BURUK \(drama percintaan\)/);
  assert.match(packagingText, /MODE FACELESS/);
});

function mockConfig(agentId: 'researcher' | 'packaging') {
  return {
    ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === agentId)!,
    providerId: 'mock' as const,
    model: 'mock-sim-v1',
  };
}

test('P4 mock drama berlabel simulasi; mock faceless tetap generik jujur', async () => {
  const dramaResearchRun = await runAgent({
    agentId: 'researcher',
    mode: 'default',
    input: {
      targetPlatform: 'youtube_shorts',
      topic: 'Chat terakhir dari mantan',
      profile: romanceProfile,
      actors: ACTORS.map((actor) => ({
        actorId: actor.id,
        characterName: actor.characterName,
        appearance: actor.appearance,
        wardrobe: actor.wardrobe,
      })),
    },
    profile: romanceProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('researcher'),
  });
  const researchOut = dramaResearchRun.output as ResearcherOutput;
  assert.equal(dramaResearchRun.isMock, true);
  assert.equal(researchOut.contentMode, 'drama_percintaan');
  assert.equal(researchOut.ideas.length, 10);
  for (const idea of researchOut.ideas) {
    assert.match(idea.title, /\[SIMULASI MOCK\]/);
    assert.match(idea.evidence ?? '', /\[SIMULASI MOCK\] Bukti belum cukup: simulasi, bukan data tren nyata/);
    assert.ok(idea.conflict && idea.hook && idea.cliffhanger && idea.actorFeasibility);
    assert.match(idea.actorFeasibility ?? '', /Raka|Sinta/);
  }

  const dramaPackagingRun = await runAgent({
    agentId: 'packaging',
    mode: 'default',
    input: {
      topic: 'Dia bilang cuma teman',
      scriptSummary: 'Dialog drama soal chat tengah malam.',
      hooks: ['Katanya cuma teman, tapi chat dia dibalas tengah malam?'],
      targetPlatform: 'youtube_shorts',
      actors: ACTORS.map((actor) => ({
        actorId: actor.id,
        characterName: actor.characterName,
        appearance: actor.appearance,
        wardrobe: actor.wardrobe,
      })),
      seriesLabel: 'Chat Terakhir',
    },
    profile: romanceProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('packaging'),
  });
  const packagingOutRun = dramaPackagingRun.output as PackagingOutput;
  assert.match(packagingOutRun.episodeLabel ?? '', /\[SIMULASI MOCK\] Chat Terakhir/);
  for (const concept of packagingOutRun.thumbnailConcepts) {
    assert.match(concept.actorFace ?? '', /\[SIMULASI MOCK\] Wajah (Raka|Sinta)/);
    assert.match(concept.visualElements, /Wajah (Raka|Sinta)/);
  }
  assert.ok(packagingOutRun.titles.every((title) => title.length <= 70));

  // Faceless lama: mock tetap generik berlabel, tanpa label episode/wajah aktor.
  const facelessRun = await runAgent({
    agentId: 'packaging',
    mode: 'default',
    input: {
      topic: 'Cara kerja jam atom',
      scriptSummary: 'Penjelasan jam atom sesium.',
      hooks: ['Mengapa jam atom sangat presisi?'],
      targetPlatform: 'youtube_shorts',
    },
    profile: SAMPLE_PROFILE_FOR_TEST,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('packaging'),
  });
  const facelessOut = facelessRun.output as PackagingOutput;
  assert.equal(facelessOut.episodeLabel, undefined);
  assert.equal(
    facelessOut.thumbnailConcepts.every((concept) => !concept.actorFace),
    true
  );
});

test('P4 pipeline meneruskan aktor ke Periset+Packaging dan label seri ke Packaging', async () => {
  const captured = new Map<string, Record<string, unknown>>();
  const ctx: PipelineContext = {
    profile: romanceProfile,
    styleProfiles: [],
    modelConfigs: DEFAULT_MODEL_CONFIGS,
    knowledge: DEFAULT_KNOWLEDGE,
    history: [],
    onRunUpdate: () => {},
    onHistorySave: () => {},
    loadActorPhotosFn: async () => [],
    runAgentFn: async (req) => {
      captured.set(req.agentId, req.input as Record<string, unknown>);
      const dramaScript = buildMockDramaScript(
        summarizeActorsForScriptwriter(ACTORS)
      );
      const output =
        req.agentId === 'researcher'
          ? dramaResearch
          : req.agentId === 'scriptwriter'
            ? dramaScript
            : req.agentId === 'visual'
              ? {
                  ...(FIXTURES.visual as object),
                  productionPlan: buildMockProductionPlan(ACTORS, {
                    script: dramaScript,
                  }),
                }
              : req.agentId === 'packaging'
                ? dramaPackaging
                : FIXTURES[req.agentId as keyof typeof FIXTURES];
      return {
        agentId: req.agentId,
        output,
        model: 'mock-sim-v1',
        providerId: 'mock',
        isMock: true,
        latencyMs: 5,
      };
    },
  };
  await runPipeline(
    {
      topic: 'Dia bilang cuma teman',
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
      actors: ACTORS,
    },
    ctx
  );
  const researcherInput = captured.get('researcher')!;
  assert.deepEqual(
    (researcherInput.actors as Array<{ characterName: string }>).map(
      (actor) => actor.characterName
    ),
    ['Raka', 'Sinta']
  );
  assert.ok(!JSON.stringify(researcherInput).includes('actor-raka-primary'));
  const packagingInput = captured.get('packaging')!;
  assert.deepEqual(
    (packagingInput.actors as Array<{ characterName: string }>).map(
      (actor) => actor.characterName
    ),
    ['Raka', 'Sinta']
  );
  assert.match(String(packagingInput.seriesLabel), /Chat Terakhir/);
});
