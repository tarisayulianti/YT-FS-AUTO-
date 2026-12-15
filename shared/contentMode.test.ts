import test from 'node:test';
import assert from 'node:assert/strict';
import {
  migrateContentMode,
  resolveContentMode,
} from './contentMode';
import { ChannelProfileSchema, type ChannelProfile } from './schemas';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import {
  isDramaContext,
  researchDramaViolation,
  ResearchResultSchema,
  type ResearchResult,
} from './researchContext';
import {
  packagingDramaViolation,
  scriptDramaViolation,
  type PackagingOutput,
  type ScriptwriterOutput,
} from './agentSchemas';
import { AGENTS } from './agentRegistry';
import {
  buildMockActorScript,
  buildMockDramaNarrationScript,
  buildMockProductionPlan,
  StrictProductionPlanSchema,
  validateProductionPlanPacing,
  type ActorProfile,
} from './production';
import {
  buildMockActorResearch,
  buildMockDramaResearch,
  FIXTURES,
} from '../server/providers/mockFixtures';
import { runAgent } from '../server/agentRunner';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';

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
const BRIEFS = ACTORS.map((actor) => ({
  actorId: actor.id,
  characterName: actor.characterName,
  appearance: actor.appearance,
  wardrobe: actor.wardrobe,
}));

function profileWith(patch: Partial<ChannelProfile>): ChannelProfile {
  return { ...SAMPLE_PROFILE_FOR_TEST, ...patch };
}

test('migrasi profil lama: niche drama -> drama, selain itu faceless, beraktor hanya pilihan user', () => {
  assert.equal(migrateContentMode({ niche: 'Drama percintaan' }), 'drama_percintaan');
  assert.equal(
    migrateContentMode({ niche: 'Lainnya', customNiche: 'Drama percintaan relate' }),
    'drama_percintaan'
  );
  assert.equal(migrateContentMode({ niche: 'Sains dan fakta unik' }), 'faceless');
  assert.equal(migrateContentMode({ niche: 'Drama keluarga' }), 'faceless');
  // Pilihan eksplisit user tidak ditimpa migrasi.
  assert.equal(
    migrateContentMode({ contentMode: 'beraktor_umum', niche: 'Drama percintaan' }),
    'beraktor_umum'
  );
  assert.equal(
    migrateContentMode({ contentMode: 'faceless', niche: 'Drama percintaan' }),
    'faceless'
  );
  // Skema profil lama tanpa contentMode terparse dengan mode hasil migrasi.
  const { contentMode: _drop, ...legacyDrama } = profileWith({
    niche: 'Drama percintaan',
  });
  assert.equal(ChannelProfileSchema.parse(legacyDrama).contentMode, 'drama_percintaan');
  const { contentMode: _drop2, ...legacyFaceless } = profileWith({
    niche: 'Teknologi dan AI',
  });
  assert.equal(ChannelProfileSchema.parse(legacyFaceless).contentMode, 'faceless');
  // Hasil riset lama contentMode "drama" dinormalisasi.
  const legacyResearch = {
    ...(FIXTURES.researcher as ResearchResult),
    contentMode: 'drama',
  };
  assert.equal(
    ResearchResultSchema.parse(legacyResearch).contentMode,
    'drama_percintaan'
  );
});

test('mode eksplisit menang atas aktor dan kata kunci drama', () => {
  assert.equal(
    isDramaContext({
      contentMode: 'faceless',
      actorNames: ['Raka', 'Sinta'],
      texts: ['chat mantan cemburu percintaan'],
    }),
    false
  );
  assert.equal(
    isDramaContext({ contentMode: 'beraktor_umum', actorNames: ['Raka'] }),
    false
  );
  // Drama tanpa aktor tetap drama.
  assert.equal(isDramaContext({ contentMode: 'drama_percintaan', actorNames: [] }), true);
  assert.equal(
    resolveContentMode({
      explicit: 'beraktor_umum',
      profile: { niche: 'Drama percintaan' },
    }),
    'beraktor_umum'
  );
});

test('gerbang Periset mengikuti mode eksplisit', () => {
  const faceless = FIXTURES.researcher as ResearchResult;
  // Faceless + aktor + topik drama: output faceless lolos.
  assert.equal(
    researchDramaViolation(faceless, {
      contentMode: 'faceless',
      actorNames: ['Raka', 'Sinta'],
      texts: ['mantan cemburu chat terakhir'],
    }),
    null
  );
  // Beraktor umum: kelayakan aktor wajib, formula percintaan tidak.
  const actorResearch = buildMockActorResearch(['Raka', 'Sinta']) as ResearchResult;
  assert.equal(actorResearch.contentMode, 'beraktor_umum');
  assert.ok(actorResearch.ideas.every((idea) => !idea.conflict && !idea.cliffhanger));
  assert.equal(
    researchDramaViolation(actorResearch, {
      contentMode: 'beraktor_umum',
      actorNames: ['Raka', 'Sinta'],
    }),
    null
  );
  // Drama tanpa aktor: formula drama tetap wajib.
  const drama = buildMockDramaResearch([]) as ResearchResult;
  assert.equal(
    researchDramaViolation(drama, { contentMode: 'drama_percintaan', actorNames: [] }),
    null
  );
  assert.match(
    researchDramaViolation(faceless, {
      contentMode: 'drama_percintaan',
      actorNames: [],
    }) ?? '',
    /drama_percintaan/
  );
});

const actorScript = buildMockActorScript(BRIEFS, 'jam atom') as ScriptwriterOutput;

test('gerbang Penulis: aktor non-drama tidak kena formula percintaan', () => {
  // Beraktor umum: dialog tanpa beat/cliffhanger lolos.
  assert.equal(
    scriptDramaViolation(actorScript, ['raka', 'sinta'], {
      contentMode: 'beraktor_umum',
      targetPlatform: 'youtube_shorts',
    }),
    null
  );
  // Faceless + aktor terpilih: narasi satu suara lolos (mode menang).
  const narration = FIXTURES.scriptwriter as ScriptwriterOutput;
  assert.equal(
    scriptDramaViolation(narration, ['raka', 'sinta'], {
      contentMode: 'faceless',
      targetPlatform: 'youtube_shorts',
    }),
    null
  );
});

test('gerbang Penulis: drama tanpa aktor tetap drama; pacing Shorts hanya target Shorts', () => {
  const dramaNarration = buildMockDramaNarrationScript() as ScriptwriterOutput;
  dramaNarration.script[0].durationSec = 10;
  dramaNarration.estimatedDurationSec += 6;
  // Long-form: hook 10 detik lolos; Shorts: ditolak pacing.
  assert.equal(
    scriptDramaViolation(dramaNarration, [], {
      contentMode: 'drama_percintaan',
      targetPlatform: 'youtube_long',
    }),
    null
  );
  assert.match(
    scriptDramaViolation(dramaNarration, [], {
      contentMode: 'drama_percintaan',
      targetPlatform: 'youtube_shorts',
    }) ?? '',
    /5 detik/
  );
  // Tanpa beat = bukan drama, walau tanpa aktor.
  const noBeat: ScriptwriterOutput = {
    ...dramaNarration,
    script: dramaNarration.script.map(({ beat: _beat, ...section }) => section),
  };
  assert.match(
    scriptDramaViolation(noBeat, [], {
      contentMode: 'drama_percintaan',
      targetPlatform: 'youtube_long',
    }) ?? '',
    /Beat|cliffhanger/
  );
});

test('gerbang Packaging: beraktor umum wajah aktor tanpa label episode; faceless generik lolos', () => {
  const base = FIXTURES.packaging as PackagingOutput;
  const actorPackaging: PackagingOutput = {
    ...base,
    thumbnailConcepts: base.thumbnailConcepts.map((concept) => ({
      ...concept,
      visualElements: `Wajah Raka subjek dominan, ${concept.visualElements}`,
      actorFace: 'Wajah Raka, ekspresi penasaran',
    })),
  };
  assert.equal(
    packagingDramaViolation(actorPackaging, {
      contentMode: 'beraktor_umum',
      actorNames: ['Raka', 'Sinta'],
    }),
    null
  );
  assert.equal(
    packagingDramaViolation(base, {
      contentMode: 'faceless',
      actorNames: ['Raka'],
      texts: ['mantan cemburu'],
    }),
    null
  );
});

test('productionPlan long-form: 16:9 dan durasi panjang lolos, pacing Shorts tetap digerbang', () => {
  const plan = buildMockProductionPlan(
    ACTORS,
    {
      script: {
        hooks: ['Pembuka long-form'],
        estimatedDurationSec: 300,
        script: [
          {
            section: 'Pembuka',
            durationSec: 30,
            narration: 'Kita mulai pembahasan panjang ini dari dasar yang paling sederhana dulu.',
          },
          {
            section: 'Isi',
            durationSec: 240,
            narration:
              'Lalu kita masuk ke penjelasan inti yang lebih dalam, lengkap dengan contoh, perbandingan, dan alasan kenapa proses ini bekerja seperti itu dalam praktik sehari-hari.',
          },
          {
            section: 'Penutup',
            durationSec: 30,
            narration: 'Terakhir kita rangkum semua poin penting yang sudah dibahas tadi.',
          },
        ],
      },
    },
    { targetPlatform: 'youtube_long' }
  );
  assert.equal(plan.aspectRatio, '16:9');
  assert.equal(plan.targetDurationSec, 300);
  assert.equal(StrictProductionPlanSchema.safeParse(plan).success, true);
  assert.equal(
    validateProductionPlanPacing({ productionPlan: plan }, 'youtube_long').ok,
    true
  );
  assert.equal(
    validateProductionPlanPacing({ productionPlan: plan }, 'youtube_shorts').ok,
    false
  );
});

test('prompt agent menyebut mode eksplisit dan beraktor umum tanpa formula percintaan', () => {
  for (const agentId of ['researcher', 'scriptwriter', 'visual', 'packaging'] as const) {
    const text = JSON.stringify(AGENTS[agentId]);
    assert.match(text, /beraktor_umum|BERAKTOR UMUM/);
    assert.match(text, /contentMode/);
  }
  assert.match(JSON.stringify(AGENTS.scriptwriter), /DRAMA PERCINTAAN TANPA AKTOR/);
});

function mockConfig(agentId: 'researcher' | 'scriptwriter') {
  return {
    ...DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === agentId)!,
    providerId: 'mock' as const,
    model: 'mock-sim-v1',
  };
}

test('mock mengikuti mode eksplisit, bukan aktor/kata kunci', async () => {
  // Beraktor umum + topik sains: riset beraktor, naskah dialog netral.
  const actorProfile = profileWith({
    contentMode: 'beraktor_umum',
    niche: 'Sains dan fakta unik',
  });
  const researchRun = await runAgent({
    agentId: 'researcher',
    mode: 'default',
    input: {
      contentMode: 'beraktor_umum',
      targetPlatform: 'youtube_long',
      topic: 'Cara kerja jam atom',
      profile: actorProfile,
      actors: BRIEFS,
    },
    profile: actorProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('researcher'),
  });
  assert.equal(
    (researchRun.output as ResearchResult).contentMode,
    'beraktor_umum'
  );

  const scriptRun = await runAgent({
    agentId: 'scriptwriter',
    mode: 'default',
    input: {
      contentMode: 'beraktor_umum',
      topic: 'Cara kerja jam atom',
      targetPlatform: 'youtube_long',
      actors: BRIEFS,
    },
    profile: actorProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('scriptwriter'),
  });
  const scriptOut = scriptRun.output as ScriptwriterOutput;
  assert.ok(scriptOut.script.every((section) => section.dialogue && !section.beat));
  assert.doesNotMatch(JSON.stringify(scriptOut), /mantan|cemburu|cliffhanger/i);

  // Faceless + aktor + topik drama: naskah narasi faceless, bukan drama.
  const facelessProfile = profileWith({ contentMode: 'faceless' });
  const facelessRun = await runAgent({
    agentId: 'scriptwriter',
    mode: 'default',
    input: {
      contentMode: 'faceless',
      topic: 'Chat mantan dibalas tengah malam',
      targetPlatform: 'youtube_shorts',
      actors: BRIEFS,
    },
    profile: facelessProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('scriptwriter'),
  });
  const facelessOut = facelessRun.output as ScriptwriterOutput;
  assert.ok(facelessOut.script.every((section) => !section.dialogue && !section.beat));

  // Drama tanpa aktor: tetap ber-beat cliffhanger.
  const dramaProfile = profileWith({ contentMode: 'drama_percintaan' });
  const dramaRun = await runAgent({
    agentId: 'scriptwriter',
    mode: 'default',
    input: {
      contentMode: 'drama_percintaan',
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
    },
    profile: dramaProfile,
    knowledge: DEFAULT_KNOWLEDGE,
    config: mockConfig('scriptwriter'),
  });
  const dramaOut = dramaRun.output as ScriptwriterOutput;
  assert.equal(dramaOut.script[dramaOut.script.length - 1].beat, 'cliffhanger');
});
