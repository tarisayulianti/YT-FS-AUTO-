import { MODEL_ID_REGEX } from './constants';
import type { AgentModelConfig, ProviderId } from './schemas';

export interface ModelPolicyConfig {
  restricted: boolean;
  explicit: boolean;
  allowlist: string[];
  allowFreeModels: boolean;
}

export interface ModelPolicyEvaluation {
  allowed: boolean;
  allowlist: string[];
  reason?: string;
}

export function isPatternFreeModel(providerId: ProviderId, model: string): boolean {
  const lower = model.trim().toLowerCase();
  if (!lower) return false;
  if (providerId === 'openrouter' || providerId === 'nous') {
    return lower.endsWith(':free');
  }
  return false;
}

/**
 * ID model cadangan dari provider lama tidak boleh ikut dicoba di provider
 * baru (mis. cadangan OpenRouter `google/gemma-...:free` sesudah Analis
 * diganti ke Gemini): bentuk ID-nya beda keluarga. Gemini/Mock memakai ID
 * tanpa garis miring; OpenRouter/Nous memakai `vendor/model`.
 */
export function isModelIdCompatibleWithProvider(
  providerId: ProviderId,
  model: string
): boolean {
  const trimmed = model.trim();
  if (!trimmed) return false;
  if (providerId === 'gemini' || providerId === 'mock' || providerId === 'claude-login') {
    return !trimmed.includes('/') && !trimmed.toLowerCase().endsWith(':free');
  }
  if (providerId === 'openrouter' || providerId === 'nous') {
    return trimmed.includes('/');
  }
  return true;
}

/**
 * Fungsi murni penentu izin model bersama antara server (server/config.ts) dan klien.
 * Mekanisme (Tahap 1):
 * - mock selalu diizinkan.
 * - Format ID model selalu divalidasi (MODEL_ID_REGEX, maks 120 karakter).
 * - Allowlist env EKSPLisit (*_MODEL_ALLOWLIST diisi operator server) tetap mengikat:
 *   hanya model di daftar itu yang diizinkan.
 * - Allowlist env KOSONG — termasuk mode publik/non-loopback — TIDAK menolak model
 *   berbayar pilihan user di tab Pengaturan Model. Perlindungan biaya bukan lagi
 *   allowlist implisit, melainkan plafon yang tetap berlaku di server: maxTokens per
 *   panggilan (SERVER_MAX_TOKENS_CAP), batas panggilan & token harian, rate limit,
 *   dan provider harus dikenal + kuncinya tersedia.
 */
export function evaluateModelPolicy(
  policy: ModelPolicyConfig | undefined,
  providerId: ProviderId,
  model: string,
  catalogFree?: readonly string[]
): ModelPolicyEvaluation {
  void catalogFree; // daftar gratis katalog tidak lagi menentukan izin
  const trimmed = model.trim();

  if (providerId === 'mock') {
    return { allowed: true, allowlist: [] };
  }

  if (!trimmed || trimmed.length > 120 || !MODEL_ID_REGEX.test(trimmed)) {
    return {
      allowed: false,
      allowlist: policy?.allowlist ?? [],
      reason: `ID model "${trimmed}" untuk provider "${providerId}" tidak valid (format/karakter).`,
    };
  }

  if (!policy || !policy.restricted || !policy.explicit) {
    return { allowed: true, allowlist: policy?.allowlist ?? [] };
  }

  const allowed = policy.allowlist.includes(trimmed);
  return {
    allowed,
    allowlist: policy.allowlist,
    reason: allowed
      ? undefined
      : `Model "${trimmed}" untuk provider "${providerId}" tidak termasuk dalam allowlist model server (${policy.allowlist.join(', ')}).`,
  };
}

export function validateAgentConfigAgainstPolicy(
  config: Pick<AgentModelConfig, 'agentId' | 'providerId' | 'model' | 'fallbackModels' | 'autoFreeFallbackModel'>,
  policy: ModelPolicyConfig | undefined,
  catalogFree?: readonly string[]
): { ok: true } | { ok: false; model: string; allowlist: string[]; message: string } {
  // autoFreeFallbackModel sengaja tidak memblokir: retry 402 mengeceknya lagi.
  void config.autoFreeFallbackModel;
  const modelsToCheck = [config.model, ...config.fallbackModels];
  for (const m of modelsToCheck) {
    const res = evaluateModelPolicy(policy, config.providerId, m, catalogFree);
    if (!res.allowed) {
      return {
        ok: false,
        model: m,
        allowlist: res.allowlist,
        message:
          res.reason ??
          `Model "${m}" untuk provider "${config.providerId}" tidak termasuk dalam allowlist model server (${res.allowlist.join(', ')}).`,
      };
    }
  }
  return { ok: true };
}
