import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  buildMockComplianceForInput,
  buildMockOrchestrator,
  FIXTURES,
} from '../server/providers/mockFixtures';
import { validateOutput } from '../server/validation';
import { SummaryView } from '../src/ui/renderers/SummaryView';
import { AGENTS } from './agentRegistry';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  orchestratorGateViolation,
  orchestratorOut,
  orchestratorReadinessBlockers,
  type ComplianceOutput,
  type OrchestratorGateFacts,
  type OrchestratorOutput,
  type PackagingOutput,
  type ScriptwriterOutput,
  type VisualOutput,
} from './agentSchemas';

const SCRIPT = FIXTURES.scriptwriter as ScriptwriterOutput;
const VISUAL = FIXTURES.visual as VisualOutput;
const PACKAGING = FIXTURES.packaging as PackagingOutput;
const COMPLIANCE = buildMockComplianceForInput({
  topic: 'Cara kerja jam atom',
  script: SCRIPT,
  visual: VISUAL,
  packaging: PACKAGING,
  aiDisclosure: { plannedText: AI_DISCLOSURE_PLANNED_TEXT },
}) as ComplianceOutput;

function facts(overrides: Partial<OrchestratorGateFacts> = {}): OrchestratorGateFacts {
  return {
    topic: 'Cara kerja jam atom',
    skippedSteps: [],
    isMockSimulation: false,
    stepStatuses: {
      researcher: 'skipped',
      scriptwriter: 'done',
      visual: 'done',
      packaging: 'done',
      compliance: 'done',
      orchestrator: 'running',
    },
    complianceSkipped: false,
    complianceOutput: COMPLIANCE,
    scriptOutput: SCRIPT,
    visualOutput: VISUAL,
    packagingOutput: PACKAGING,
    actors: [],
    contentMode: 'faceless',
    targetPlatform: 'youtube_shorts',
    aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
    ...overrides,
  };
}

function validOutput(overrides: Partial<OrchestratorGateFacts> = {}): OrchestratorOutput {
  return buildMockOrchestrator(facts(overrides)) as OrchestratorOutput;
}

test('Orkestrator audit 1: ringkasan wajib topik, hook, judul, langkah berikutnya', () => {
  assert.deepEqual(orchestratorReadinessBlockers(facts()), []);
  const valid = validOutput();
  assert.equal(valid.decision, 'ready');
  assert.equal(orchestratorGateViolation(valid, facts()), null);
  assert.equal(
    validateOutput('orchestrator', { json: valid }, { orchestratorFacts: facts() }).ok,
    true
  );

  assert.match(
    orchestratorGateViolation({ ...valid, finalSummary: 'Paket sudah lengkap dan siap.' }, facts()) ?? '',
    /bermakna|generik/
  );
  assert.match(
    orchestratorGateViolation(
      { ...valid, finalSummary: valid.finalSummary.replace(SCRIPT.hooks[0], 'hook pembuka') },
      facts()
    ) ?? '',
    /mengutip hook/
  );
  assert.match(
    orchestratorGateViolation(
      { ...valid, finalSummary: valid.finalSummary.replace(PACKAGING.titles[0], 'judul utama') },
      facts()
    ) ?? '',
    /mengutip judul/
  );
  assert.match(
    orchestratorGateViolation(
      {
        ...valid,
        finalSummary: valid.finalSummary.replace(
          'Langkah berikutnya render di Rakit Video, lalu upload manual setelah render dan QC selesai.',
          'Paket ini selesai dinilai.'
        ),
      },
      facts()
    ) ?? '',
    /langkah berikutnya/
  );
});

test('Orkestrator audit 2: catatan wajib menyentuh naskah, visual, packaging nyata', () => {
  const valid = validOutput();
  assert.match(
    orchestratorGateViolation({ ...valid, consistencyNotes: [] }, facts()) ?? '',
    /minimal 3 catatan/
  );
  assert.match(
    orchestratorGateViolation(
      { ...valid, consistencyNotes: [valid.consistencyNotes[0], valid.consistencyNotes[0], valid.consistencyNotes[2]] },
      facts()
    ) ?? '',
    /duplikat/
  );
  assert.match(
    orchestratorGateViolation(
      {
        ...valid,
        consistencyNotes: [
          valid.consistencyNotes[0],
          'Visual terlihat bagus dan sesuai untuk video ini secara umum.',
          valid.consistencyNotes[2],
        ],
      },
      facts()
    ) ?? '',
    /visual nyata|bermakna/
  );
});

test('Orkestrator audit 3: langkah dilewati dan Kepatuhan bukan pass wajib disebut', () => {
  const skippedFacts = facts({
    skippedSteps: ['compliance'],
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
  const skipped = validOutput({
    skippedSteps: ['compliance'],
    complianceSkipped: true,
    complianceOutput: undefined,
    stepStatuses: skippedFacts.stepStatuses,
  });
  assert.equal(skipped.decision, 'blocked');
  assert.equal(orchestratorGateViolation(skipped, skippedFacts), null);
  assert.match(
    orchestratorGateViolation(
      {
        ...skipped,
        finalSummary: `${skipped.finalSummary.replace(
          /[^.]*Kepatuhan[^.]*\./g,
          'Pemeriksaan selesai.'
        )} Langkah berikutnya perbaiki penghambat dan tinjau manual.`, 
      },
      skippedFacts
    ) ?? '',
    /Kepatuhan dilewati|langkah Kepatuhan/
  );

  const reviseFacts = facts({
    complianceOutput: { ...COMPLIANCE, verdict: 'revise' },
  });
  const revise = buildMockOrchestrator(reviseFacts) as OrchestratorOutput;
  assert.equal(orchestratorGateViolation(revise, reviseFacts), null);
  assert.match(
    orchestratorGateViolation(
      {
        ...revise,
        finalSummary: `${revise.finalSummary.replace(
          /[^.]*Kepatuhan[^.]*\./g,
          'Pemeriksaan selesai.'
        )} Langkah berikutnya perbaiki penghambat dan tinjau manual.`, 
      },
      reviseFacts
    ) ?? '',
    /Kepatuhan revise|bukan pass/
  );
});

test('Orkestrator audit 4-5: blockers asli saja dan semua beres wajib ready', () => {
  const valid = validOutput();
  assert.match(
    orchestratorGateViolation(
      {
        ...valid,
        decision: 'blocked',
        blockers: ['Judul kurang menarik menurut selera.'],
        userChecklist: {
          readyToRender: false,
          readyForManualUpload: false,
          reason: 'Belum siap karena judul kurang menarik menurut selera.',
        },
      },
      facts()
    ) ?? '',
    /semua beres.*wajib decision ready/
  );

  const blockedFacts = facts({
    isMockSimulation: true,
    skippedSteps: ['compliance'],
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
  const blocked = buildMockOrchestrator(blockedFacts) as OrchestratorOutput;
  assert.equal(orchestratorGateViolation(blocked, blockedFacts), null);
  assert.match(
    orchestratorGateViolation(
      { ...blocked, blockers: [...(blocked.blockers ?? []), 'Thumbnail warnanya kurang cerah.'] },
      blockedFacts
    ) ?? '',
    /tidak cocok penghambat asli/
  );
  assert.match(
    orchestratorGateViolation(
      { ...blocked, blockers: ['[SIMULASI MOCK] Hasil simulasi; wajib ditinjau manual sebelum publikasi.'] },
      blockedFacts
    ) ?? '',
    /semua penghambat asli/
  );
  assert.match(
    orchestratorGateViolation({ ...blocked, decision: 'ready', blockers: [] }, blockedFacts) ?? '',
    /ready ditolak/
  );
});

test('Orkestrator audit 6: ringkasan dilarang perintah mengatur ulang pipeline', () => {
  const valid = validOutput();
  assert.match(
    orchestratorGateViolation(
      {
        ...valid,
        finalSummary: `${valid.finalSummary} Jalankan ulang langkah packaging setelah ini.`,
      },
      facts()
    ) ?? '',
    /mengatur ulang pipeline/
  );
});

test('Orkestrator audit 7: checklist user konsisten dan tampil di UI', () => {
  const valid = validOutput();
  assert.deepEqual(
    {
      readyToRender: valid.userChecklist?.readyToRender,
      readyForManualUpload: valid.userChecklist?.readyForManualUpload,
    },
    { readyToRender: true, readyForManualUpload: false }
  );
  const { userChecklist: _checklist, ...withoutChecklist } = valid;
  assert.match(
    orchestratorGateViolation(withoutChecklist, facts()) ?? '',
    /userChecklist/
  );
  assert.equal(
    orchestratorOut.safeParse({
      ...valid,
      userChecklist: {
        readyToRender: true,
        readyForManualUpload: true,
        reason: 'Siap render dan upload manual sekarang juga tanpa menunggu apa pun.',
      },
    }).success,
    false
  );
  const html = renderToString(React.createElement(SummaryView, { data: valid }));
  assert.match(html, /Daftar Cek/);
  assert.match(html, /Siap render: (?:<!-- -->)?ya/);
  assert.match(html, /Siap upload manual: (?:<!-- -->)?belum/);
});

test('Orkestrator prompt: checklist, clickbait ringan, dan larangan atur pipeline jelas', () => {
  const prompt = [...AGENTS.orchestrator.tasks, ...(AGENTS.orchestrator.examples ?? [])].join('\n');
  assert.match(prompt, /userChecklist/);
  assert.match(prompt, /Clickbait ringan/);
  assert.match(prompt, /mengutip hook/);
  assert.match(prompt, /mengutip judul utama/);
  assert.match(prompt, /blocked tanpa penghambat asli ditolak/);
});
