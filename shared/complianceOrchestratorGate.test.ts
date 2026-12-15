import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMockComplianceForInput,
  buildMockOrchestrator,
  buildMockOrchestratorForInput,
  buildMockPackaging,
  FIXTURES,
} from '../server/providers/mockFixtures';
import { SAMPLE_PROFILE_FOR_TEST } from './agentInputs';
import { AGENTS } from './agentRegistry';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  complianceGateViolation,
  complianceOut,
  orchestratorGateViolation,
  orchestratorOut,
  orchestratorReadinessBlockers,
  type ComplianceOutput,
  type ScriptwriterOutput,
  type VisualOutput,
} from './agentSchemas';
import {
  buildMockDramaScript,
  buildMockProductionPlan,
  summarizeActorsForScriptwriter,
  type ActorProfile,
} from './production';
import type { AgentResult, HistoryEntry, PipelineRun } from './schemas';
import { validateOutput } from '../server/validation';
import { DEFAULT_KNOWLEDGE } from '../src/knowledge/blocks';
import { DEFAULT_MODEL_CONFIGS } from '../src/state/defaults';
import {
  resumeRun,
  runPipeline,
  type PipelineContext,
} from '../src/agents/pipeline';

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

const SCRIPT = buildMockDramaScript(
  summarizeActorsForScriptwriter(ACTORS)
) as unknown as ScriptwriterOutput;

const VISUAL: VisualOutput = {
  shotList: SCRIPT.script.map((section, index) => ({
    no: index + 1,
    visual: `[SIMULASI MOCK] Adegan ${section.section} aktor di kafe kecil menatap ponsel dengan ekspresi berubah ${index + 1}`,
    assetSource: `Gambar kunci shot ${index + 1} dari foto referensi aktor, belum dibuat`,
    durationSec: section.durationSec,
  })),
  voiceDirection: '[SIMULASI MOCK] Dialog natural mengikuti emosi adegan.',
  editingGuide: ['[SIMULASI MOCK] Cut bersih mengikuti giliran dialog aktor.'],
  variationNotes: ['[SIMULASI MOCK] Variasikan lokasi antar episode.'],
  productionPlan: buildMockProductionPlan(ACTORS, { script: SCRIPT }),
};

const PASS_COMPLIANCE: ComplianceOutput = {
  verdict: 'pass',
  issues: [],
  checks: {
    actorConsent: {
      status: 'pass',
      evidence:
        'Konsen aktor Raka dan Sinta diperiksa: consentConfirmed keduanya true pada input Kepatuhan.',
    },
    aiDisclosure: {
      status: 'pass',
      evidence: AI_DISCLOSURE_PLANNED_TEXT,
    },
    musicLicense: {
      status: 'pass',
      evidence:
        'Lisensi musik ElevenLabs hasil generate dicatat ID+tanggal sebagai bukti lisensi saat audio dibuat.',
    },
  },
  reviewedParts: {
    script: 'Naskah hook katanya cuma teman chat dibalas tengah malam diperiksa dialognya.',
    visual: 'Visual adegan kafe kecil menatap ponsel dan rencana produksi shot diperiksa.',
    packaging: 'Packaging judul chat terakhir cuma teman cara kerja sistem dan thumbnail diperiksa.',
  },
  sensitiveNicheCheck: {
    status: 'not_applicable',
    framing: 'not_applicable',
    evidence: 'Niche drama percintaan ini bukan niche sensitif dan tanpa saran personal.',
  },
  claimReviews: [
    {
      claim: '[SIMULASI MOCK] Katanya cuma teman, tapi chat dia dibalas tengah malam?',
      basis: 'fiction',
      status: 'fiction',
      evidence: 'Dialog fiksi adegan drama percintaan, bukan klaim faktual.',
    },
  ],
  openingSimilarity: {
    status: 'not_applicable',
    comparedTitles: [],
    evidence: 'Tidak ada video terakhir pada fakta tes ini untuk dibandingkan pembukanya.',
  },
  notes:
    'Naskah cuma teman chat tengah malam, visual adegan kafe ponsel, dan packaging judul cara kerja diperiksa; konsen, label AI, lisensi musik beres.',
};

const COMPLIANCE_FACTS = {
  actors: ACTORS.map((actor) => ({
    actorId: actor.id,
    characterName: actor.characterName,
    consentConfirmed: true,
  })),
  aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
  visual: VISUAL,
  script: SCRIPT,
  packaging: FIXTURES.packaging as never,
};

function readinessFacts(overrides: Record<string, unknown> = {}) {
  return {
    topic: 'Chat terakhir',
    skippedSteps: [],
    contentMode: 'drama_percintaan' as const,
    stepStatuses: {
      researcher: 'skipped',
      scriptwriter: 'done',
      visual: 'done',
      packaging: 'done',
      compliance: 'done',
      orchestrator: 'running',
    },
    complianceSkipped: false,
    complianceOutput: PASS_COMPLIANCE,
    scriptOutput: SCRIPT,
    visualOutput: VISUAL,
    packagingOutput: FIXTURES.packaging as never,
    actors: ACTORS,
    targetPlatform: 'youtube_shorts',
    scriptwriterFacts: { contentMode: 'drama_percintaan' as const },
    aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
    ...overrides,
  };
}

test('Prioritas 3 Kepatuhan: pass drama dengan checks konsen/label/musik spesifik lolos', () => {
  assert.equal(complianceOut.safeParse(PASS_COMPLIANCE).success, true);
  assert.equal(complianceGateViolation(PASS_COMPLIANCE, COMPLIANCE_FACTS), null);
  // Prompt Kepatuhan+Orkestrator memerintahkan cek dan contoh drama ada.
  const compliancePrompt = [
    ...AGENTS.compliance.tasks,
    ...(AGENTS.compliance.examples ?? []),
  ].join('\n');
  assert.match(compliancePrompt, /consentConfirmed/);
  assert.match(compliancePrompt, /label AI\/disclosure/i);
  assert.match(compliancePrompt, /lisensi musik/i);
  assert.match(compliancePrompt, /drama percintaan/i);
  const orchestratorPrompt = [
    ...AGENTS.orchestrator.tasks,
    ...(AGENTS.orchestrator.examples ?? []),
  ].join('\n');
  assert.match(orchestratorPrompt, /checklist kelayakan/i);
  assert.match(orchestratorPrompt, /drama percintaan/i);
});

test('Prioritas 3 Kepatuhan: pass tanpa checks atau bukti generik ditolak', () => {
  const { checks: _checks, ...withoutChecks } = PASS_COMPLIANCE;
  assert.match(
    complianceGateViolation(withoutChecks, COMPLIANCE_FACTS) ?? '',
    /checks konsen aktor/
  );
  const generic: ComplianceOutput = {
    ...PASS_COMPLIANCE,
    checks: {
      actorConsent: { status: 'pass', evidence: 'Sudah diperiksa, aman.' },
      aiDisclosure: { status: 'pass', evidence: 'Sudah diperiksa, aman.' },
      musicLicense: { status: 'pass', evidence: 'Sudah diperiksa, aman.' },
    },
  };
  assert.equal(complianceOut.safeParse(generic).success, false);
  assert.match(complianceGateViolation(generic, COMPLIANCE_FACTS) ?? '', /spesifik/);
  const failedCheck: ComplianceOutput = {
    ...PASS_COMPLIANCE,
    checks: {
      ...PASS_COMPLIANCE.checks!,
      musicLicense: {
        status: 'fail',
        evidence: 'Lisensi musik belum tercatat sumbernya pada rencana visual.',
      },
    },
  };
  assert.equal(complianceOut.safeParse(failedCheck).success, false);
});

test('Prioritas 3 Kepatuhan: konsen/label/musik belum beres tidak pass', () => {
  const unconsented = {
    ...COMPLIANCE_FACTS,
    actors: [
      COMPLIANCE_FACTS.actors[0],
      { actorId: 'sinta', characterName: 'Sinta', consentConfirmed: false },
    ],
  };
  assert.match(
    complianceGateViolation(PASS_COMPLIANCE, unconsented) ?? '',
    /konsen aktor Sinta belum terkonfirmasi/
  );
  assert.match(
    complianceGateViolation(PASS_COMPLIANCE, {
      ...COMPLIANCE_FACTS,
      aiDisclosurePlannedText: undefined,
    }) ?? '',
    /label AI\/disclosure belum beres/
  );
  const unlicensedMusic: VisualOutput = {
    ...VISUAL,
    productionPlan: undefined,
    shotList: [
      {
        no: 1,
        visual: 'Adegan kafe dengan lagu latar romantis',
        assetSource: 'Lagu dari internet',
        durationSec: 5,
      },
    ],
  };
  assert.match(
    complianceGateViolation(PASS_COMPLIANCE, {
      ...COMPLIANCE_FACTS,
      visual: unlicensedMusic,
    }) ?? '',
    /lisensi musik belum beres/
  );
});

test('Prioritas 3 Orkestrator: ready hanya bila checklist kelayakan lengkap', () => {
  assert.deepEqual(orchestratorReadinessBlockers(readinessFacts()), []);
  assert.equal(
    orchestratorGateViolation(
      buildMockOrchestrator(readinessFacts()) as never,
      readinessFacts()
    ),
    null
  );
  // Kepatuhan dilewati = blocked, ready ditolak.
  const skipped = readinessFacts({
    complianceSkipped: true,
    complianceOutput: undefined,
    stepStatuses: {
      researcher: 'skipped',
      scriptwriter: 'done',
      visual: 'done',
      packaging: 'done',
      compliance: 'skipped',
      orchestrator: 'running',
    },
  });
  assert.ok(
    orchestratorReadinessBlockers(skipped).some((b) => /Kepatuhan dilewati/.test(b))
  );
  assert.match(
    orchestratorGateViolation(
      buildMockOrchestrator(readinessFacts()) as never,
      skipped
    ) ?? '',
    /Kepatuhan dilewati|ready ditolak/
  );
  // Decision kosong ditolak; ready+blockers kontradiksi tetap ditolak skema.
  assert.match(
    orchestratorGateViolation(
      { finalSummary: 'Ringkasan.', consistencyNotes: [] },
      readinessFacts()
    ) ?? '',
    /decision eksplisit/
  );
  assert.equal(
    orchestratorOut.safeParse({
      finalSummary: 'Siap.',
      consistencyNotes: [],
      decision: 'ready',
      blockers: ['Kepatuhan belum pass'],
    }).success,
    false
  );
  // Rencana produksi hilang padahal beraktor = belum layak.
  const noPlan = readinessFacts({
    visualOutput: { ...VISUAL, productionPlan: undefined },
  });
  assert.ok(
    orchestratorReadinessBlockers(noPlan).some((b) => /productionPlan/.test(b))
  );
  // Pacing shot >7 detik = belum layak.
  const badPacingPlan = structuredClone(VISUAL.productionPlan!);
  badPacingPlan.shots[1].durationSec = 15;
  const badPacing = readinessFacts({
    visualOutput: { ...VISUAL, productionPlan: badPacingPlan },
  });
  assert.ok(
    orchestratorReadinessBlockers(badPacing).some((b) => /[Pp]acing/.test(b))
  );
});

test('Prioritas 3 server: validateOutput menegakkan gerbang Kepatuhan+Orkestrator dari fakta input', () => {
  assert.equal(
    validateOutput(
      'compliance',
      { json: PASS_COMPLIANCE },
      { complianceFacts: COMPLIANCE_FACTS }
    ).ok,
    true
  );
  const { checks: _checks, ...genericPass } = PASS_COMPLIANCE;
  const rejected = validateOutput(
    'compliance',
    { json: genericPass },
    { complianceFacts: COMPLIANCE_FACTS }
  );
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.reason, /checks konsen aktor/);
  // Input Kepatuhan tanpa disclosure terencana: pass model asli ditolak.
  assert.equal(
    validateOutput(
      'compliance',
      { json: PASS_COMPLIANCE },
      { complianceFacts: { ...COMPLIANCE_FACTS, aiDisclosurePlannedText: undefined } }
    ).ok,
    false
  );
  const readySkipped = validateOutput(
    'orchestrator',
    {
      json: buildMockOrchestrator(readinessFacts()),
    },
    {
      orchestratorFacts: readinessFacts({
        complianceSkipped: true,
        complianceOutput: undefined,
      }),
    }
  );
  assert.equal(readySkipped.ok, false);
  if (!readySkipped.ok) assert.match(readySkipped.reason, /Kepatuhan dilewati/);
});

function makeResult(agentId: AgentResult['agentId'], output: unknown): AgentResult {
  return {
    agentId,
    output,
    model: 'mock-sim-v1',
    providerId: 'mock',
    isMock: true,
    searchUsed: false,
    groundedSourceCount: 0,
    fallbackUsed: false,
    latencyMs: 5,
    tokens: 100,
  };
}

function makeCtx(
  runAgentFn: PipelineContext['runAgentFn']
): { ctx: PipelineContext; saved: HistoryEntry[] } {
  const saved: HistoryEntry[] = [];
  return {
    saved,
    ctx: {
      profile: SAMPLE_PROFILE_FOR_TEST,
      styleProfiles: [],
      modelConfigs: DEFAULT_MODEL_CONFIGS,
      knowledge: DEFAULT_KNOWLEDGE,
      history: saved,
      onRunUpdate: () => {},
      onHistorySave: (entry) => saved.unshift(entry),
      loadActorPhotosFn: async () => [],
      runAgentFn,
    },
  };
}

test('Prioritas 3 pipeline: drama checklist lengkap completed, pass generik Kepatuhan blocked', async () => {
  const seenComplianceInputs: Array<Record<string, unknown>> = [];
  const makeDramaCtx = (complianceOutput: unknown) =>
    makeCtx(async (req) => {
      if (req.agentId === 'compliance') {
        seenComplianceInputs.push(req.input as Record<string, unknown>);
      }
      const output =
        req.agentId === 'scriptwriter'
          ? SCRIPT
          : req.agentId === 'visual'
            ? VISUAL
            : req.agentId === 'compliance'
              ? complianceOutput
              : req.agentId === 'orchestrator'
                ? buildMockOrchestratorForInput(req.input as Record<string, unknown>)
                : req.agentId === 'packaging'
                  ? buildMockPackaging({
          ...(req.input as Record<string, unknown>),
          actorNames: ((req.input as { actors?: Array<{ characterName: string }> }).actors ?? []).map(
            (actor) => actor.characterName
          ),
          revisionFeedback: req.revisionFeedback,
        } as never)
                  : FIXTURES[req.agentId as keyof typeof FIXTURES];
      return makeResult(req.agentId, output);
    }).ctx;

  const completed = await runPipeline(
    {
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      contentMode: 'drama_percintaan',
      actors: ACTORS,
    },
    makeDramaCtx(PASS_COMPLIANCE)
  );
  assert.equal(completed.status, 'completed');
  // Input Kepatuhan membawa fakta konsen aktor + disclosure terencana.
  assert.deepEqual(seenComplianceInputs[0].actors, COMPLIANCE_FACTS.actors);
  assert.deepEqual(seenComplianceInputs[0].aiDisclosure, {
    plannedText: AI_DISCLOSURE_PLANNED_TEXT,
  });

  const { checks: _checks, ...genericPass } = PASS_COMPLIANCE;
  const blocked = await runPipeline(
    {
      topic: 'Chat terakhir',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
      contentMode: 'drama_percintaan',
      actors: ACTORS,
    },
    makeDramaCtx(genericPass)
  );
  // Gerbang klien menolak pass generik di langkah Kepatuhan: run berhenti
  // (paused, tidak completed) dan tidak bisa ready.
  assert.equal(blocked.status, 'paused');
  assert.match(blocked.steps.compliance.error ?? '', /checks/);
});

test('Prioritas 3 pipeline: skip Kepatuhan (run lama) blocked dan mock run tetap blocked', async () => {
  const doneStep = (agentId: AgentResult['agentId'], output: unknown) => ({
    status: 'done' as const,
    result: makeResult(agentId, output),
  });
  const legacyRun: PipelineRun = {
    id: 'run_legacy_skip_compliance',
    input: {
      topic: 'Cara kerja jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: false,
    },
    steps: {
      researcher: { status: 'skipped' },
      scriptwriter: doneStep('scriptwriter', FIXTURES.scriptwriter),
      visual: doneStep('visual', FIXTURES.visual),
      packaging: doneStep('packaging', FIXTURES.packaging),
      compliance: { status: 'skipped' },
      orchestrator: { status: 'idle' },
    },
    round: 0,
    complianceRounds: [],
    status: 'paused',
  };
  const { ctx } = makeCtx(async (req) =>
    makeResult(
      req.agentId,
      buildMockOrchestratorForInput(req.input as Record<string, unknown>)
    )
  );
  const resumed = await resumeRun(legacyRun, ctx);
  assert.equal(resumed.status, 'blocked');

  // Mock jujur berlabel simulasi dan run mock tetap blocked (Orkestrator mock).
  const mockCompliance = FIXTURES.compliance as ComplianceOutput;
  assert.match(mockCompliance.checks!.actorConsent.evidence, /SIMULASI MOCK/);
  assert.match(mockCompliance.checks!.aiDisclosure.evidence, /SIMULASI MOCK/);
  assert.match(mockCompliance.checks!.musicLicense.evidence, /SIMULASI MOCK/);
  const { ctx: mockCtx } = makeCtx(async (req) =>
    makeResult(
      req.agentId,
      req.agentId === 'compliance'
        ? buildMockComplianceForInput(req.input as Record<string, unknown>)
        : req.agentId === 'orchestrator'
          ? buildMockOrchestratorForInput(req.input as Record<string, unknown>, true)
          : FIXTURES[req.agentId as keyof typeof FIXTURES]
    )
  );
  mockCtx.modelConfigs = DEFAULT_MODEL_CONFIGS.map((config) => ({
    ...config,
    providerId: 'mock' as const,
  }));
  const mockRun = await runPipeline(
    { topic: 'Cara kerja jam atom', targetPlatform: 'youtube_shorts', includeResearch: false },
    mockCtx
  );
  assert.equal(mockRun.status, 'blocked');
});
