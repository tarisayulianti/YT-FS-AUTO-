import crypto from 'node:crypto';
import type {
  StyleAnalyzeJobStartResponse,
  StyleAnalyzeJobStatusResponse,
  StyleAnalyzeRequest,
  StyleAnalyzeResponse,
} from '../shared/api';
import { analyzeReference } from './styleAnalyzer';
import { AppApiError } from './validation';
import { DailyCapError } from './auth';
import { ProviderCallError, sanitizeErrorMessage } from './providers/types';

/**
 * Job analisis gaya async: POST memulai job dan langsung membalas id,
 * UI polling GET status. Request HTTP tetap pendek sehingga analisis
 * panjang (Gemini video) tidak kena batas tunnel (504).
 * Job disimpan di memory server dengan batas umur sesudah selesai.
 */

export const STYLE_JOB_TTL_MS = 30 * 60 * 1000;
const MAX_JOBS = 50;

interface StyleJob {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  finishedAt?: string;
  finishedAtMs?: number;
  result?: StyleAnalyzeResponse;
  error?: StyleAnalyzeJobStatusResponse['error'];
  controller: AbortController;
}

const jobs = new Map<string, StyleJob>();

function pruneJobs(now = Date.now()): void {
  for (const [id, job] of jobs) {
    if (
      job.finishedAtMs != null &&
      now - job.finishedAtMs > STYLE_JOB_TTL_MS
    ) {
      jobs.delete(id);
    }
  }
  if (jobs.size > MAX_JOBS) {
    const finished = [...jobs.values()]
      .filter((j) => j.finishedAtMs != null)
      .sort((a, b) => (a.finishedAtMs ?? 0) - (b.finishedAtMs ?? 0));
    for (const job of finished) {
      if (jobs.size <= MAX_JOBS) break;
      jobs.delete(job.jobId);
    }
  }
}

function toJobError(err: unknown): NonNullable<StyleAnalyzeJobStatusResponse['error']> {
  if (err instanceof AppApiError) {
    return { code: err.code, message: err.message, status: err.httpStatus };
  }
  if (err instanceof ProviderCallError) {
    return { code: err.code, message: err.message, status: err.httpStatus };
  }
  if (err instanceof DailyCapError) {
    return { code: 'daily_cap', message: err.message, status: 429 };
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      code: 'provider_error',
      message: 'Analisis gaya dibatalkan oleh pengguna.',
      status: 499,
    };
  }
  return {
    code: 'provider_error',
    message: sanitizeErrorMessage(err),
    status: 502,
  };
}

export type StyleAnalyzeRunner = (
  req: StyleAnalyzeRequest,
  options: { signal?: AbortSignal }
) => Promise<StyleAnalyzeResponse>;

export function startStyleAnalyzeJob(
  req: StyleAnalyzeRequest,
  runner: StyleAnalyzeRunner = analyzeReference
): StyleAnalyzeJobStartResponse {
  pruneJobs();
  const jobId = crypto.randomUUID();
  const controller = new AbortController();
  const job: StyleJob = {
    jobId,
    status: 'running',
    startedAt: new Date().toISOString(),
    controller,
  };
  jobs.set(jobId, job);
  void (async () => {
    try {
      job.result = await runner(req, { signal: controller.signal });
      job.status = 'completed';
    } catch (err) {
      job.error = toJobError(err);
      job.status = 'failed';
    } finally {
      job.finishedAt = new Date().toISOString();
      job.finishedAtMs = Date.now();
      pruneJobs();
    }
  })();
  return { jobId, status: 'running', startedAt: job.startedAt };
}

export function getStyleAnalyzeJob(
  jobId: string
): StyleAnalyzeJobStatusResponse | null {
  pruneJobs();
  const job = jobs.get(jobId);
  if (!job) return null;
  return {
    jobId: job.jobId,
    status: job.status,
    startedAt: job.startedAt,
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
}

export function cancelStyleAnalyzeJob(jobId: string): boolean {
  const job = jobs.get(jobId);
  if (!job || job.status !== 'running') return false;
  job.controller.abort();
  return true;
}

/** Hanya untuk tes: kosongkan registry job. */
export function clearStyleAnalyzeJobsForTest(): void {
  jobs.clear();
}
