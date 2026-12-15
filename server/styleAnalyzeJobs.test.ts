import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStyleAnalyzeJobsForTest,
  getStyleAnalyzeJob,
  startStyleAnalyzeJob,
} from './styleAnalyzeJobs';
import { AppApiError } from './validation';
import type { StyleAnalyzeRequest, StyleAnalyzeResponse } from '../shared/api';

const req = {} as StyleAnalyzeRequest;
const fakeResult = { profile: { name: 'X' }, result: {} } as unknown as StyleAnalyzeResponse;

async function waitStatus(jobId: string, status: string) {
  for (let i = 0; i < 100; i++) {
    const job = getStyleAnalyzeJob(jobId);
    if (job?.status === status) return job;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`job tidak mencapai ${status}`);
}

test('Job analisis gaya: POST langsung balas id, polling selesai', async () => {
  clearStyleAnalyzeJobsForTest();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const startedAt = Date.now();
  const started = startStyleAnalyzeJob(req, async () => {
    await gate;
    return fakeResult;
  });
  assert.ok(Date.now() - startedAt < 100, 'POST job harus langsung balas');
  assert.equal(started.status, 'running');
  assert.ok(started.jobId);
  assert.equal(getStyleAnalyzeJob(started.jobId)?.status, 'running');
  release();
  const done = await waitStatus(started.jobId, 'completed');
  assert.equal(done.result, fakeResult);
  assert.ok(done.finishedAt);
});

test('Job analisis gaya: error skema diteruskan sama seperti respons lama', async () => {
  clearStyleAnalyzeJobsForTest();
  const started = startStyleAnalyzeJob(req, async () => {
    throw new AppApiError(
      'output_invalid',
      502,
      'Output model tidak sesuai skema setelah 1 kali percobaan ulang: contoh'
    );
  });
  const failed = await waitStatus(started.jobId, 'failed');
  assert.equal(failed.error?.code, 'output_invalid');
  assert.equal(failed.error?.status, 502);
  assert.match(failed.error?.message ?? '', /tidak sesuai skema/);
  assert.equal(getStyleAnalyzeJob('tidak-ada'), null);
});
