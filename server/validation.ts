import { ZodError } from 'zod';
import {
  MAX_FALLBACKS,
  MAX_PASTE_CHARS,
  TIMEOUT_LIMIT_MS,
} from '../shared/constants';
import { INPUT_SCHEMAS } from '../shared/agentInputs';
import {
  analystGateViolation,
  auditGateViolation,
  complianceGateViolation,
  orchestratorGateViolation,
  OUTPUT_SCHEMAS,
  normalizeStyleAnalystConfidence,
  normalizeStyleAnalystTemplates,
  packagingAuditViolation,
  scriptDramaViolation,
  styleAnalystGateViolation,
  visualAuditViolation,
  type ScriptwriterGateFacts,
  type ComplianceGateFacts,
  type AnalystGateFacts,
  type AnalystOutput,
  type AuditGateFacts,
  type AuditOutput,
  type ComplianceOutput,
  type OrchestratorGateFacts,
  type OrchestratorOutput,
  type PackagingGateFacts,
  type PackagingOutput,
  type SchemaId,
  type ScriptwriterOutput,
  type StyleAnalystGateFacts,
  type StyleAnalystOutput,
  type VisualGateFacts,
  type VisualOutput,
} from '../shared/agentSchemas';
import {
  researchDramaViolation,
  researchEvidenceViolation,
  type DramaContextFacts,
  type ResearchEvidenceFacts,
  type ResearchResult,
} from '../shared/researchContext';
import { schemaIdFor } from '../shared/agentRegistry';
import type { ContentMode } from '../shared/contentMode';
import { isModelIdCompatibleWithProvider } from '../shared/modelPolicy';
import {
  AgentModelConfigSchema,
  type AgentId,
  type AgentModelConfig,
} from '../shared/schemas';
import type { ApiErrorCode } from '../shared/api';
import {
  getEnv,
  resolveCustomProviderBaseUrl,
  isModelAllowedByServer,
  PROVIDER_ALLOWLIST,
} from './config';
import type { LLMMediaItem, LLMProvider } from './providers/types';
import {
  validateProductionPlanDialogue,
  validateProductionPlanForActors,
  validateProductionPlanPacing,
  type ActorProfile,
  type ActorReferencePhotoPayload,
  type ProductionScriptSource,
} from '../shared/production';

export class AppApiError extends Error {
  readonly code: ApiErrorCode;
  readonly httpStatus: number;

  constructor(code: ApiErrorCode, httpStatus: number, message: string) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function validateConfig(
  rawConfig: unknown,
  provider: LLMProvider | undefined,
  media?: LLMMediaItem[]
): AgentModelConfig {
  const parsed = AgentModelConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Konfigurasi model tidak valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`
    );
  }

  const parsedConfig = parsed.data;
  // Cadangan peninggalan provider lama (mis. ID OpenRouter sesudah agent
  // diganti ke Gemini) dibuang di sini: tidak dicoba, tidak menimpa error
  // provider utama. Model utama tidak diubah.
  const config: AgentModelConfig = {
    ...parsedConfig,
    fallbackModels: parsedConfig.fallbackModels.filter((m) =>
      isModelIdCompatibleWithProvider(parsedConfig.providerId, m)
    ),
    autoFreeFallbackModel:
      parsedConfig.autoFreeFallbackModel &&
      isModelIdCompatibleWithProvider(
        parsedConfig.providerId,
        parsedConfig.autoFreeFallbackModel
      )
        ? parsedConfig.autoFreeFallbackModel
        : '',
  };

  if (!PROVIDER_ALLOWLIST.includes(config.providerId)) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Provider "${config.providerId}" sudah dihapus. Ganti provider tugas ini ke Gemini, Claude (login), atau Mock di Pengaturan Model.`
    );
  }

  const env = getEnv();
  // autoFreeFallbackModel tidak memblokir run utama: bila allowlist eksplisit tidak
  // memuatnya, retry 402 cukup tidak memakainya (dicek lagi di retry.ts).
  const modelsToCheck = [config.model, ...config.fallbackModels];
  for (const m of modelsToCheck) {
    const check = isModelAllowedByServer(config.providerId, m, env);
    if (!check.allowed) {
      throw new AppApiError(
        'invalid_request',
        400,
        `Model "${m}" untuk provider "${config.providerId}" tidak termasuk dalam allowlist model server (${check.allowlist.join(', ')}).`
      );
    }
  }

  if (config.providerId === 'custom') {
    if (!config.customBaseUrl) {
      throw new AppApiError(
        'capability_missing',
        400,
        'Provider Kustom belum diatur: isi Base URL per agent di Pengaturan Model.'
      );
    }
    if (!resolveCustomProviderBaseUrl(config.customBaseUrl, env)) {
      throw new AppApiError(
        'capability_missing',
        400,
        'Base URL Provider Kustom ditolak: URL harus persis sama dengan salah satu URL pada CUSTOM_BASE_URL_ALLOWLIST di environment server (fail-closed, kunci tidak dikirim ke URL asing).'
      );
    }
  }

  if (!provider || !provider.isAvailable()) {
    throw new AppApiError(
      'capability_missing',
      400,
      config.providerId === 'claude-login'
        ? (provider?.statusNote() ??
          'Claude (login) belum aktif: bridge mati atau belum login di VM.')
        : `Provider "${config.providerId}" belum aktif atau kunci API server belum tersedia.`
    );
  }

  if (config.temperature !== null && (config.temperature < 0 || config.temperature > 2)) {
    throw new AppApiError('invalid_request', 400, 'Temperature harus berada di antara 0 dan 2.');
  }

  const { serverMaxTokensCap } = getEnv();
  if (config.maxTokens > serverMaxTokensCap) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Max tokens (${config.maxTokens}) melebihi plafon server (${serverMaxTokensCap}).`
    );
  }

  if (config.timeoutMs > TIMEOUT_LIMIT_MS) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Timeout melebihi batas maksimum (${TIMEOUT_LIMIT_MS} ms).`
    );
  }

  if (config.fallbackModels.length > MAX_FALLBACKS) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Jumlah model cadangan maksimal ${MAX_FALLBACKS} model pada provider yang sama.`
    );
  }

  if (media && media.length > 0) {
    const needsVideo = media.some((m) => m.type === 'youtube_url');
    const needsImage = media.some((m) => m.type === 'image');

    if (needsVideo && !provider.capabilities.video) {
      throw new AppApiError(
        'capability_missing',
        400,
        `Provider "${provider.name}" tidak mendukung analisis video URL YouTube. Gunakan provider Gemini atau unggah video/screenshot untuk ekstraksi lokal.`
      );
    }

    if (needsImage && !provider.capabilities.image) {
      throw new AppApiError(
        'capability_missing',
        400,
        `Provider "${provider.name}" tidak mendukung input gambar (key frame / screenshot). Gunakan provider dengan dukungan gambar.`
      );
    }
  }

  return config;
}

function checkTextLengths(val: unknown): void {
  if (typeof val === 'string') {
    if (val.length > MAX_PASTE_CHARS) {
      throw new AppApiError(
        'invalid_request',
        400,
        `Teks masukan melebihi batas ${MAX_PASTE_CHARS} karakter.`
      );
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      checkTextLengths(item);
    }
    return;
  }
  if (val && typeof val === 'object') {
    for (const v of Object.values(val as Record<string, unknown>)) {
      checkTextLengths(v);
    }
  }
}

/**
 * Periksa tanda tangan berkas (magic bytes) foto aktor hasil decode base64.
 * Menolak payload yang mimeType-nya tidak cocok dengan isi sebenarnya.
 * Tidak pernah menyertakan isi foto ke pesan error/log.
 */
export function assertActorPhotoMagicBytes(photo: ActorReferencePhotoPayload): void {
  const bytes = Buffer.from(photo.data, 'base64');
  const ok =
    photo.mimeType === 'image/jpeg'
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : photo.mimeType === 'image/png'
        ? bytes.length >= 8 &&
          bytes[0] === 0x89 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x4e &&
          bytes[3] === 0x47 &&
          bytes[4] === 0x0d &&
          bytes[5] === 0x0a &&
          bytes[6] === 0x1a &&
          bytes[7] === 0x0a
        : bytes.length >= 12 &&
          bytes.toString('ascii', 0, 4) === 'RIFF' &&
          bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!ok || bytes.length !== photo.sizeBytes) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Foto referensi aktor ${photo.assetId} tidak valid: isi berkas tidak cocok dengan format ${photo.mimeType}. Unggah ulang foto JPG/PNG/WebP di menu Aktor.`
    );
  }
}

export function validateInput(agentId: AgentId, mode: string | undefined, rawInput: unknown): unknown {
  const schemaId = schemaIdFor(agentId, mode);
  const schema = INPUT_SCHEMAS[schemaId];
  const parsed = schema.safeParse(rawInput);

  if (!parsed.success) {
    throw new AppApiError(
      'invalid_request',
      400,
      `Input untuk ${agentId} (${schemaId}) tidak valid: ${parsed.error.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ')}`
    );
  }

  // Validasi isi foto aktor di server: magic bytes harus cocok dengan mimeType
  // yang diklaim (skema hanya memeriksa base64 + ukuran). Foto tidak dilog.
  if (schemaId === 'visual') {
    const visualData = parsed.data as { actorReferencePhotos?: ActorReferencePhotoPayload[] };
    for (const photo of visualData.actorReferencePhotos ?? []) {
      assertActorPhotoMagicBytes(photo);
    }
  }

  // Periksa batas karakter pada field teks pengguna (kecuali base64 media)
  if (schemaId === 'visual') {
    const { actorReferencePhotos: _photos, ...rest } = parsed.data as Record<string, unknown>;
    checkTextLengths(rest);
  } else if (schemaId !== 'styleAnalyst') {
    checkTextLengths(parsed.data);
  } else {
    const refData = parsed.data as { descriptionText?: string };
    if (refData.descriptionText && refData.descriptionText.length > MAX_PASTE_CHARS) {
      throw new AppApiError(
        'invalid_request',
        400,
        `Deskripsi referensi melebihi batas ${MAX_PASTE_CHARS} karakter.`
      );
    }
  }

  return parsed.data;
}

export function extractJsonFromText(
  text: string,
  accept?: (parsed: unknown) => boolean
): unknown {
  const trimmed = text.trim();
  let firstValid: unknown = undefined;
  let hasFirstValid = false;

  const tryAccept = (candidate: unknown): { matched: boolean; value?: unknown } => {
    if (!accept || accept(candidate)) {
      return { matched: true, value: candidate };
    }
    if (!hasFirstValid) {
      firstValid = candidate;
      hasFirstValid = true;
    }
    return { matched: false };
  };

  try {
    const direct = JSON.parse(trimmed);
    const res = tryAccept(direct);
    if (res.matched) return res.value;
  } catch {
    // Lanjut ke ekstraksi toleran di bawah
  }

  // Coba semua blok fence ```json ... ``` atau ``` ... ``` secara berurutan
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const inner = fenceMatch[1]?.trim();
    if (!inner) continue;
    try {
      const parsed = JSON.parse(inner);
      const res = tryAccept(parsed);
      if (res.matched) return res.value;
    } catch {
      // Lanjutkan ke blok fence berikutnya
    }
  }

  // Pindai potongan kurung kurawal seimbang {...} dengan batas aman terhadap input patologis (W-08)
  const MAX_BRACE_FALLBACK_CHARS = 300_000;
  const MAX_BRACE_ATTEMPTS = 500;
  const MAX_BRACE_SCAN_OPS = 2_000_000;
  if (trimmed.length <= MAX_BRACE_FALLBACK_CHARS) {
    const lastCloseIdx = trimmed.lastIndexOf('}');
    let cursor = 0;
    let attempts = 0;
    let totalOps = 0;
    while (
      cursor < trimmed.length &&
      attempts < MAX_BRACE_ATTEMPTS &&
      totalOps < MAX_BRACE_SCAN_OPS
    ) {
      const openIdx = trimmed.indexOf('{', cursor);
      if (openIdx === -1 || lastCloseIdx === -1 || openIdx > lastCloseIdx) break;
      attempts += 1;

      let depth = 0;
      let inString = false;
      let escaped = false;
      let closedAt = -1;

      for (let i = openIdx; i <= lastCloseIdx; i += 1) {
        totalOps += 1;
        const ch = trimmed[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }

        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            closedAt = i;
            break;
          }
        }
      }

      if (closedAt !== -1) {
        const slice = trimmed.slice(openIdx, closedAt + 1);
        try {
          const parsed = JSON.parse(slice);
          const res = tryAccept(parsed);
          if (res.matched) return res.value;
        } catch {
          // Lewati pembuka di dalam segmen seimbang gagal hingga penutup seimbang terakhir
        }
        cursor = closedAt + 1;
        continue;
      }

      cursor = openIdx + 1;
    }
  }

  if (hasFirstValid) {
    return firstValid;
  }

  throw new Error('Respons teks bukan JSON yang valid.');
}

export function validateOutput<T = unknown>(
  schemaId: SchemaId,
  rawJsonOrText: { json?: unknown; text?: string },
  context?: {
    actors?: readonly ActorProfile[];
    script?: ProductionScriptSource;
    targetPlatform?: string;
    /** actorId aktor input Penulis. */
    scriptwriterActorIds?: readonly string[];
    /** Mode konten eksplisit user; menang atas aktor/kata kunci. */
    contentMode?: ContentMode;
    /** Fakta input Kepatuhan untuk gerbang konsen/label AI/lisensi musik. */
    complianceFacts?: ComplianceGateFacts;
    auditFacts?: AuditGateFacts;
    /** Fakta run untuk checklist kelayakan Orkestrator. */
    orchestratorFacts?: OrchestratorGateFacts;
    /** Konteks drama Periset (profil/topik/aktor) untuk formula drama. */
    researcherDramaFacts?: DramaContextFacts;
    /** Fakta pencarian/sumber grounding untuk gerbang bukti Periset. */
    researcherEvidenceFacts?: ResearchEvidenceFacts;
    /** Konteks drama Packaging (profil/topik/aktor/seri). */
    packagingFacts?: PackagingGateFacts;
    /** Fakta audit Penulis: target profil, riset, gaya, revisi, memori. */
    scriptwriterFacts?: ScriptwriterGateFacts;
    /** Fakta audit Sutradara: naskah, aktor, gaya, revisi. */
    visualFacts?: VisualGateFacts;
    /** Fakta audit Analis: data tempelan, platform, periode, ambang rumah. */
    analystFacts?: AnalystGateFacts;
    /** Fakta audit Analis Gaya: bukti referensi yang benar-benar diberikan. */
    styleAnalystFacts?: StyleAnalystGateFacts;
    targetDuration?: string;
  }
): { ok: true; data: T } | { ok: false; reason: string } {
  const schema = OUTPUT_SCHEMAS[schemaId];
  let candidate: unknown = rawJsonOrText.json;

  if (candidate === undefined && typeof rawJsonOrText.text === 'string') {
    try {
      candidate = extractJsonFromText(
        rawJsonOrText.text,
        (parsed) => schema.safeParse(parsed).success
      );
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : 'Gagal mengurai JSON dari respons model.',
      };
    }
  }

  if (candidate === undefined) {
    return {
      ok: false,
      reason: 'Model tidak mengembalikan data JSON maupun teks.',
    };
  }

  const result = schema.safeParse(candidate);
  if (!result.success) {
    const zErr = result.error as ZodError;
    return {
      ok: false,
      reason: zErr.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; '),
    };
  }

  // Audit Penulis: satu gerbang kontekstual untuk durasi, hook, teks
  // layar/dialog/emosi, mode, cliffhanger/memori, klaim, gaya, dan revisi.
  // Gagal di sini memicu repair, lalu gagal jujur.
  if (schemaId === 'scriptwriter') {
    const scriptViolation = scriptDramaViolation(
      result.data as ScriptwriterOutput,
      context?.scriptwriterActorIds,
      {
        ...context?.scriptwriterFacts,
        contentMode: context?.contentMode ?? context?.scriptwriterFacts?.contentMode,
        targetPlatform: context?.targetPlatform ?? context?.scriptwriterFacts?.targetPlatform,
        targetDuration: context?.targetDuration ?? context?.scriptwriterFacts?.targetDuration,
      }
    );
    if (scriptViolation) {
      return { ok: false, reason: scriptViolation };
    }
  }

  // Audit Sutradara: shot list selaras naskah, visual/sumber spesifik
  // tidak duplikat/statis, arahan bermakna, prompt cocok konteks, gaya
  // tercermin, revisi menyentuh issue. Gagal memicu repair.
  if (schemaId === 'visual') {
    const visualViolation = visualAuditViolation(result.data as VisualOutput, {
      ...context?.visualFacts,
      script: context?.script ?? context?.visualFacts?.script,
      actors: context?.actors ?? context?.visualFacts?.actors,
      targetPlatform: context?.targetPlatform ?? context?.visualFacts?.targetPlatform,
    });
    if (visualViolation) {
      return { ok: false, reason: visualViolation };
    }
  }

  // Tahap 2: output visual dengan aktor wajib membawa productionPlan aktor
  // yang sama. Gagal di sini memicu repair pass di agentRunner, lalu gagal
  // jujur — tidak pernah completed tanpa plan.
  if (schemaId === 'visual' && context?.actors && context.actors.length > 0) {
    const planCheck = validateProductionPlanForActors(
      context.actors,
      result.data as { productionPlan?: never }
    );
    if (!planCheck.ok) {
      return { ok: false, reason: planCheck.reason };
    }
    // Rancangan revisi: dialog rencana wajib ada di narasi naskah.
    const dialogueCheck = validateProductionPlanDialogue(
      context.script,
      result.data as { productionPlan?: never }
    );
    if (!dialogueCheck.ok) {
      return { ok: false, reason: dialogueCheck.reason };
    }
    const pacingCheck = validateProductionPlanPacing(
      result.data as { productionPlan?: never },
      context.targetPlatform
    );
    if (!pacingCheck.ok) {
      return { ok: false, reason: pacingCheck.reason };
    }
  }

  // Prioritas 4: Periset pada konteks drama wajib mode drama dengan
  // konflik/hook/cliffhanger/kelayakan aktor per ide (skema ketat sudah
  // mewajibkan tepat 10 ide + bukti); label faceless tidak bisa dipakai
  // menghindari formula drama. Gagal memicu repair, lalu gagal jujur.
  if (schemaId === 'researcher' && context?.researcherDramaFacts) {
    const violation = researchDramaViolation(
      result.data as ResearchResult,
      context.researcherDramaFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Tugas 6 Periset: bukti ide terikat sumber grounding nyata; pencarian
  // kosong/tidak dilakukan = evidence wajib menyatakan bukti belum cukup.
  if (schemaId === 'researcher' && context?.researcherEvidenceFacts) {
    const violation = researchEvidenceViolation(
      result.data as ResearchResult,
      context.researcherEvidenceFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Audit Packaging: judul nyambung konteks, clickbait ringan boleh janji palsu ditolak, thumbnail/
  // caption/keyword/hashtag bermakna, mode drama/beraktor/faceless,
  // draft+analitik digemakan, revisi menyentuh issue.
  if (schemaId === 'packaging' && context?.packagingFacts) {
    const violation = packagingAuditViolation(
      result.data as PackagingOutput,
      context.packagingFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Prioritas 3: Kepatuhan wajib checks konsen aktor + label AI/disclosure
  // + lisensi musik beres menurut fakta input; pass generik ditolak
  // (memicu repair, lalu gagal jujur).
  // agentRunner selalu meneruskan complianceFacts untuk agent Kepatuhan;
  // tanpa konteks fakta, gerbang kontekstual tidak bisa menilai.
  if (schemaId === 'compliance' && context?.complianceFacts) {
    const violation = complianceGateViolation(
      result.data as ComplianceOutput,
      context.complianceFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Mode audit Kepatuhan: tepat video input dinilai, alasan terkait isinya.
  if (schemaId === 'audit' && context?.auditFacts) {
    const violation = auditGateViolation(result.data as AuditOutput, context.auditFacts);
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Prioritas 3: Orkestrator decision wajib eksplisit; ready hanya bila
  // checklist kelayakan lengkap (Kepatuhan pass, rencana produksi beraktor
  // lengkap, pacing/dialog lolos). Ready prematur ditolak -> repair.
  // Audit Analis Performa: bukti angka data tempelan, urutan hierarki,
  // ambang rumah, rekomendasi terikat angka gagal, data sedikit,
  // perbandingan sejenis, testPlan lengkap, anti angka karangan,
  // kesimpulan akhir konsisten. Gagal memicu repair, lalu gagal jujur.
  if (schemaId === 'analyst' && context?.analystFacts) {
    const violation = analystGateViolation(
      result.data as AnalystOutput,
      context.analystFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  // Audit Analis Gaya Visual: atribut spesifik, penanda bukti cocok
  // bukti referensi, template placeholder + larangan, link tanpa bukti
  // wajib belum teramati, ringkasan satu baris konsisten. Atribut belum
  // teramati/tebakan yang confidence-nya bukan low dinormalisasi
  // server-side jadi low (ditandai di profil), bukan menolak profil.
  // Frasa baku template (kontinuitas/placeholder/larangan) yang lupa
  // ditulis model juga ditambahkan server-side sebagai kalimat penutup;
  // template kosong/generik dan faceless berwajah tetap tetap ditolak.
  let validatedData: unknown = result.data;
  if (schemaId === 'styleAnalyst') {
    validatedData = normalizeStyleAnalystTemplates(
      normalizeStyleAnalystConfidence(result.data as StyleAnalystOutput),
      context?.styleAnalystFacts ?? { referenceType: 'description' }
    );
    if (context?.styleAnalystFacts) {
      const violation = styleAnalystGateViolation(
        validatedData as StyleAnalystOutput,
        context.styleAnalystFacts
      );
      if (violation) {
        return { ok: false, reason: violation };
      }
    }
  }

  if (schemaId === 'orchestrator' && context?.orchestratorFacts) {
    const violation = orchestratorGateViolation(
      result.data as OrchestratorOutput,
      context.orchestratorFacts
    );
    if (violation) {
      return { ok: false, reason: violation };
    }
  }

  return { ok: true, data: validatedData as T };
}
