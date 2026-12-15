import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_INPUTS } from '../shared/agentInputs';
import { schemaIdFor } from '../shared/agentRegistry';
import { AGENT_IDS } from '../shared/constants';
import { validateInput } from './validation';

// Fixture "Tes Agent Ini" (POST /api/agent/test) memakai SAMPLE_INPUTS.
// Fixture wajib lolos validasi input yang sama dengan produksi untuk
// semua agent, supaya kegagalan tes adalah soal model, bukan fixture basi.
for (const agentId of AGENT_IDS) {
  test(`fixture tes ${agentId} lolos validasi input`, () => {
    const schemaId = schemaIdFor(agentId, 'default');
    const sample = (SAMPLE_INPUTS as Record<string, unknown>)[schemaId];
    assert.ok(sample, `SAMPLE_INPUTS.${schemaId} harus ada`);
    assert.doesNotThrow(() => validateInput(agentId, 'default', sample));
  });
}

test('fixture tes compliance mode audit lolos validasi input', () => {
  assert.doesNotThrow(() => validateInput('compliance', 'audit', SAMPLE_INPUTS.audit));
});
