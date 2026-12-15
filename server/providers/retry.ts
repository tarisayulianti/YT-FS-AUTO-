import { MAX_FALLBACKS } from '../../shared/constants';
import { isModelIdCompatibleWithProvider } from '../../shared/modelPolicy';
import { getEnv, isModelAllowedByServer } from '../config';
import { ProviderCallError, type LLMProvider, type LLMRequest, type LLMResponse } from './types';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
        errorKind: 'local_timeout',
        errorName: 'AbortError',
      })
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
          errorKind: 'local_timeout',
          errorName: 'AbortError',
        })
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface RetryAttemptResult {
  response: LLMResponse;
  modelUsed: string;
}

/**
 * Aturan retry dan fallback (BP 9.4 / NFR-02):
 * 1. Error 429 atau 5xx (retryable): retry dengan jeda + jitter maks 2x per model.
 * 2. Jika masih gagal, pindah ke model cadangan (fallbackModels) pada provider yang sama (maks 3).
 * 3. Error 402 (insufficient_balance): jika AUTO_FREE_FALLBACK aktif DAN user mengisi autoFreeFallbackModel
 *    di tab Pengaturan Model, coba model pilihan user itu sekali lalu hentikan jika tetap 402.
 *    Kosong = tidak ada penggantian model diam-diam. Hasil fallback dilaporkan via fallbackUsed/requestedModel.
 * 4. Jawaban kosong/terpotong (sering: token habis buat reasoning): coba ulang SEKALI
 *    model yang sama dengan Max Tokens lebih besar, baru error final.
 * 5. Auth/permission error, invalid_request, not_found, capability_missing, atau abort: TIDAK di-retry maupun pindah fallback.
 * 6. Setiap panggilan model aktual memanggil beforeModelCall() (consumeModelCall).
 */
export interface RetryOptions {
  /** Ulangi sekali model utama bila batas lokal habis (analisis video). */
  retryLocalTimeoutOnce?: boolean;
  /** Batas percobaan ulang timeout; kosong = sama dengan percobaan pertama. */
  localTimeoutRetryTimeoutMs?: number;
  /** Batas kegagalan retryable (503/429/timeout upstream); bawaan 3. */
  maxRetryableFailures?: number;
}

export async function withRetryAndFallback(
  provider: LLMProvider,
  req: LLMRequest,
  primaryModel: string,
  fallbackModels: string[],
  beforeModelCall: () => void,
  autoFreeFallbackModel?: string,
  options: RetryOptions = {}
): Promise<RetryAttemptResult> {
  const compatibleFallbacks = fallbackModels.filter((m) =>
    isModelIdCompatibleWithProvider(provider.id as never, m)
  );
  const modelsToTry = [primaryModel, ...compatibleFallbacks.slice(0, MAX_FALLBACKS)].filter(
    (m, idx, arr) => m.trim().length > 0 && arr.indexOf(m) === idx
  );

  let lastError: unknown;
  let primaryError: unknown;

  for (const model of modelsToTry) {
    let reqForModel = req;
    let emptyOrTruncatedRetryUsed = false;
    let localTimeoutRetryUsed = false;
    let skipNextDelay = false;
    let retryableFailures = 0;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (req.signal?.aborted) {
        throw new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
          errorKind: 'local_timeout',
          errorName: 'AbortError',
        });
      }

      if (attempt > 0 && !skipNextDelay) {
        const lastKind =
          lastError instanceof ProviderCallError ? lastError.meta?.errorKind : undefined;
        const congested =
          lastKind === 'upstream_unavailable' ||
          lastKind === 'rate_limit' ||
          lastKind === 'upstream_timeout' ||
          lastKind === 'local_timeout';
        const baseDelay = congested
          ? ([3000, 8000, 20000, 40000][attempt - 1] ?? 40000)
          : attempt === 1
            ? 450
            : 1100;
        const jitterMs = Math.floor(Math.random() * 250);
        const retryAfterMs =
          lastError instanceof ProviderCallError &&
          typeof lastError.meta?.retryAfterMs === 'number' &&
          Number.isFinite(lastError.meta.retryAfterMs)
            ? Math.min(10_000, Math.max(0, lastError.meta.retryAfterMs))
            : 0;
        const delayMs = Math.max(baseDelay + jitterMs, retryAfterMs);
        await sleep(delayMs, req.signal);
      }
      skipNextDelay = false;

      try {
        beforeModelCall();
        const response = await provider.generate(reqForModel, model);
        const emptyAnswer =
          response.json === undefined && !(response.text ?? '').trim();
        if (response.truncated || emptyAnswer) {
          const { serverMaxTokensCap } = getEnv();
          // Sekali coba ulang model yang sama dengan ruang token lebih besar:
          // model reasoning sering menghabiskan token buat mikir sebelum jawab.
          if (!emptyOrTruncatedRetryUsed && reqForModel.maxTokens < serverMaxTokensCap) {
            emptyOrTruncatedRetryUsed = true;
            skipNextDelay = true;
            reqForModel = {
              ...reqForModel,
              maxTokens: Math.min(
                serverMaxTokensCap,
                Math.max(reqForModel.maxTokens * 2, reqForModel.maxTokens + 1024)
              ),
            };
            continue;
          }
          const message =
            reqForModel.maxTokens >= serverMaxTokensCap
              ? `Output terpotong dan Max Tokens sudah mencapai batas server (SERVER_MAX_TOKENS_CAP=${serverMaxTokensCap}). Persingkat input atau naikkan batas di environment server.`
              : `Output model (${model}) ${emptyAnswer && !response.truncated ? 'kosong' : 'terpotong sebelum selesai'} walau sudah dicoba ulang dengan Max Tokens lebih besar. Naikkan nilai Max Tokens pada Pengaturan Model lalu ulangi langkah.`;
          throw new ProviderCallError('output_truncated', 502, message, false);
        }
        return { response, modelUsed: model };
      } catch (err) {
        lastError = err;
        if (model === primaryModel && primaryError === undefined) {
          primaryError = err;
        }
        if (req.signal?.aborted) {
          if (err instanceof ProviderCallError) throw err;
          throw new ProviderCallError('timeout', 499, 'Permintaan dibatalkan.', false, {
            errorKind: 'local_timeout',
            errorName: 'AbortError',
          });
        }
        if (err instanceof ProviderCallError) {
          if (err.meta?.errorKind === 'insufficient_balance') {
            const { autoFreeFallback } = getEnv();
            const freeFallback =
              autoFreeFallback &&
              autoFreeFallbackModel?.trim() &&
              isModelIdCompatibleWithProvider(provider.id as never, autoFreeFallbackModel)
                ? autoFreeFallbackModel.trim()
                : undefined;
            if (
              freeFallback &&
              freeFallback !== model &&
              !modelsToTry.includes(freeFallback) &&
              isModelAllowedByServer(provider.id as never, freeFallback).allowed
            ) {
              modelsToTry.push(freeFallback);
              console.warn(
                JSON.stringify({
                  timestamp: new Date().toISOString(),
                  level: 'warn',
                  scope: 'auto_free_fallback',
                  providerId: provider.id,
                  requestedModel: model,
                  fallbackModel: freeFallback,
                  upstreamStatus: err.meta?.upstreamStatus ?? 402,
                })
              );
            }
            break;
          }
          // Hentikan langsung pada error yang tidak dapat diselesaikan dengan fallback model
          if (
            err.code === 'output_truncated' ||
            err.code === 'capability_missing' ||
            err.code === 'invalid_request' ||
            err.meta?.errorKind === 'authentication_error' ||
            err.meta?.errorKind === 'permission_error' ||
            err.meta?.errorKind === 'invalid_request' ||
            err.meta?.errorKind === 'not_found'
          ) {
            throw err;
          }
          if (
            options.retryLocalTimeoutOnce &&
            model === primaryModel &&
            !localTimeoutRetryUsed &&
            err.meta?.errorKind === 'local_timeout'
          ) {
            localTimeoutRetryUsed = true;
            if (options.localTimeoutRetryTimeoutMs) {
              reqForModel = {
                ...reqForModel,
                timeoutMs: options.localTimeoutRetryTimeoutMs,
              };
            }
            continue;
          }
          if (!err.retryable) {
            break;
          }
          retryableFailures += 1;
          if (retryableFailures >= (options.maxRetryableFailures ?? 3)) {
            break;
          }
        } else {
          // Error non-ProviderCallError (misal DailyCapError atau kesalahan tak terduga)
          const errObj = err as { code?: string };
          if (errObj?.code === 'daily_cap') {
            throw err;
          }
          break;
        }
      }
    }
  }

  // Error yang ditampilkan = sebab provider/model utama, bukan error
  // cadangan terakhir yang menimpanya.
  const finalError = primaryError ?? lastError;
  if (finalError instanceof ProviderCallError) {
    throw finalError;
  }

  throw new ProviderCallError(
    'provider_error',
    502,
    finalError instanceof Error
      ? `Gagal memanggil provider ${provider.name}: ${finalError.message}`
      : `Gagal memanggil provider ${provider.name} setelah mencoba semua model cadangan.`,
    false
  );
}
