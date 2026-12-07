import test from 'node:test';
import assert from 'node:assert';
import { mapPipelineToWorkflowV2, isWorkflowBlocked } from './workflowV2';
import type { ChannelProfile } from './schemas';

test('Workflow v2 mapping and blocking logic', () => {
  const profile: ChannelProfile = {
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

  const steps = mapPipelineToWorkflowV2(null, profile, false, false, null);
  assert.equal(steps.length, 14);
  assert.equal(steps[0].status, 'pass'); // setup_channel
  assert.equal(steps[1].status, 'not-configured'); // niche_validation (since thresholds are null by default)

  const blocked = isWorkflowBlocked(steps);
  assert.equal(blocked, true); // because downstream steps are not-configured / pending / etc.
});
