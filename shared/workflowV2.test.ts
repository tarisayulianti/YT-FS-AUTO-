import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_V2_STEPS_DEFINITION,
  mapPipelineToWorkflowV2,
  isWorkflowBlocked,
} from './workflowV2';
import type { ChannelProfile, PipelineRun } from './schemas';

const baseProfile: ChannelProfile = {
  niche: 'Technology',
  sensitiveNiche: false,
  audience: { ageRange: '18-35', interests: ['tech'], level: 'general' },
  language: 'id',
  tone: 'energetic',
  platform: 'youtube_shorts',
  postingFrequency: 'daily',
  targetDuration: '60s',
  voiceType: 'alloy',
  visualStyle: { mode: 'template', template: 'cinematic' },
};

function makeDoneRun(status: PipelineRun['status'] = 'completed'): PipelineRun {
  return {
    id: 'run_wf_1',
    input: {
      topic: 'Jam atom',
      targetPlatform: 'youtube_shorts',
      includeResearch: true,
      draftTitleThumbnail: {
        selectedTitle: 'Kenapa Jam Atom Super Akurat?',
        thumbnailConcept: {
          mainText: 'JAM ATOM',
          visualElements: 'Close-up atom & jam',
          colors: 'Biru gelap & putih',
        },
        optionCount: 4,
        selectedIndex: 0,
      },
    },
    steps: {
      researcher: { status: 'done' },
      scriptwriter: { status: 'done' },
      visual: { status: 'done' },
      packaging: { status: 'done' },
      compliance: { status: 'done' },
      orchestrator: { status: 'done' },
    },
    round: 0,
    complianceRounds: [{ verdict: 'pass', issues: [], notes: 'Aman' }],
    status,
  };
}

test('Workflow v2 registers all steps including Stage 3 (draft/final title, metadata, shorts QA, analytics loop)', () => {
  const ids = WORKFLOW_V2_STEPS_DEFINITION.map((s) => s.id);
  assert.ok(ids.includes('title_thumbnail_draft'));
  assert.ok(ids.includes('title_thumbnail_final'));
  assert.ok(ids.includes('upload_metadata'));
  assert.ok(ids.includes('shorts_qa'));
  assert.ok(ids.includes('analytics_loop'));

  const steps = mapPipelineToWorkflowV2(null, baseProfile, false, false, null);
  assert.equal(steps.length, WORKFLOW_V2_STEPS_DEFINITION.length);
  assert.equal(steps[0].status, 'pass'); // setup_channel
  assert.equal(steps[1].status, 'pass'); // niche_validation (Shorts 30/60/90)
  assert.ok(steps[1].detail?.includes('Shorts'));
  assert.ok(steps[1].detail?.includes('30'));
  assert.ok(steps[1].detail?.includes('60'));
  assert.ok(steps[1].detail?.includes('90'));
  assert.equal(isWorkflowBlocked(steps), false);

  const unconfiguredSteps = mapPipelineToWorkflowV2(null, baseProfile, false, false, null, {
    nicheThresholds: {
      minApvPct: 30,
      minRetentionEarlyPct: null,
      maxCompetitionScore: 90,
    },
  });
  assert.equal(unconfiguredSteps[1].status, 'not-configured');
  assert.equal(unconfiguredSteps[1].detail, 'Belum dikonfigurasi (TODO)');
  assert.equal(isWorkflowBlocked(unconfiguredSteps), true);
});

test('Workflow v2 marks QC REJECT as fail and blocks upload_metadata, shorts_qa, export_center, publish_ready', () => {
  const run = makeDoneRun('completed');
  const steps = mapPipelineToWorkflowV2(run, baseProfile, true, true, 'REJECT', {
    hasFinalTitle: true,
    hasMetadata: true,
    shortsQaStatus: 'pass',
    analyticsCount: 2,
  });

  const byId = new Map(steps.map((s) => [s.id, s]));
  assert.equal(byId.get('title_thumbnail_draft')?.status, 'pass');
  assert.equal(byId.get('title_thumbnail_final')?.status, 'pass');
  assert.equal(byId.get('analytics_loop')?.status, 'pass');
  assert.equal(byId.get('render_qc')?.status, 'fail');
  assert.equal(byId.get('upload_metadata')?.status, 'blocked');
  assert.equal(byId.get('shorts_qa')?.status, 'blocked');
  assert.equal(byId.get('export_center')?.status, 'blocked');
  assert.equal(byId.get('publish_ready')?.status, 'blocked');
  assert.equal(isWorkflowBlocked(steps), true);
});
