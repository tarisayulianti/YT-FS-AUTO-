import type { JsonMode, ProviderId } from '../../shared/schemas';
import type {
  ActorProfile,
  ProductionScriptSource,
  ScriptwriterActorBrief,
} from '../../shared/production';
import type {
  AnalystGateFacts,
  ComplianceActorFact,
  ComplianceGateFacts,
  OrchestratorGateFacts,
  PackagingGateFacts,
  SchemaId,
  ScriptwriterEpisodeMemoryFacts,
  ScriptwriterRevisionFacts,
  ScriptwriterStyleFacts,
  StyleAnalystGateFacts,
  VisualGateFacts,
} from '../../shared/agentSchemas';
import type { ResearchBrief } from '../../shared/researchContext';
import type { ContentMode } from '../../shared/contentMode';
import type { ApiErrorCode, ProviderCapabilities } from '../../shared/api';

export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LLMMediaItem {
  type: 'youtube_url' | 'image';
  ref: string;
  mime?: string;
}

export interface LLMRequest {
  system: string;
  messages: LLMMessage[];
  schemaId: SchemaId;
  jsonSchema?: Record<string, unknown>;
  jsonMode: JsonMode;
  temperature: number | null;
  maxTokens: number;
  useSearch: boolean;
  timeoutMs: number;
  media?: LLMMediaItem[];
  /**
   * Aktor terpilih pada run visual (metadata saja, tanpa foto). Hanya dipakai
   * provider Mock untuk menyusun productionPlan simulasi berlabel; provider
   * nyata menerima aktor lewat prompt + foto lewat `media` bila mendukung.
   */
  visualActorProfiles?: ActorProfile[];
  /** Naskah input visual; hanya dipakai provider Mock menyusun rencana dari naskah. */
  visualScript?: ProductionScriptSource;
  /** Gaya/revisi Sutradara; hanya provider Mock yang memakainya terstruktur. */
  visualStyleSummary?: VisualGateFacts['styleSummary'];
  visualRevisionFeedback?: VisualGateFacts['revisionFeedback'];
  /** Brief riset input Penulis; hanya dipakai provider Mock agar simulasi mencerminkan konteks riset. Provider nyata menerimanya lewat prompt. */
  scriptwriterResearchBrief?: ResearchBrief;
  /** Ringkasan aktor input Penulis; hanya dipakai provider Mock menyusun naskah drama simulasi. Provider nyata menerimanya lewat prompt. */
  scriptwriterActors?: ScriptwriterActorBrief[];
  /** Gaya/memori/revisi Penulis; hanya provider Mock yang memakainya terstruktur. */
  scriptwriterStyleHints?: ScriptwriterStyleFacts;
  scriptwriterEpisodeMemory?: ScriptwriterEpisodeMemoryFacts;
  scriptwriterRevisionFeedback?: ScriptwriterRevisionFacts;
  /** Fakta konsen aktor input Kepatuhan; hanya dipakai provider Mock agar checks simulasi menyebut aktornya. Provider nyata menerimanya lewat prompt. */
  complianceActors?: ComplianceActorFact[];
  /** Fakta paket Kepatuhan; hanya provider Mock yang memakainya terstruktur. */
  complianceContext?: ComplianceGateFacts;
  /** Video input mode audit; hanya provider Mock yang memakainya terstruktur. */
  auditVideos?: Array<{ title: string; summary?: string }>;
  /** Fakta audit Packaging; hanya provider Mock yang memakainya terstruktur. */
  packagingContext?: PackagingGateFacts;
  /** Fakta checklist Orkestrator; hanya provider Mock yang memakainya terstruktur. */
  orchestratorContext?: OrchestratorGateFacts;
  /** Fakta data tempelan Analis; hanya dipakai provider Mock yang memakainya terstruktur. */
  analystContext?: AnalystGateFacts;
  /** Fakta bukti referensi Analis Gaya; hanya dipakai provider Mock. */
  styleAnalystContext?: StyleAnalystGateFacts;
  /**
   * Konteks drama Periset/Packaging (nama aktor + label seri); hanya
   * dipakai provider Mock menyusun simulasi drama berlabel. Provider
   * nyata menerimanya lewat prompt input.
   */
  dramaContext?: {
    contentMode: ContentMode;
    actorNames: string[];
    seriesLabel?: string;
    topic?: string;
  };
  /** Mode konten eksplisit user; hanya dipakai provider Mock memilih simulasi. */
  contentMode?: ContentMode;
  /** Platform target; hanya dipakai provider Mock (rasio/pacing rencana). */
  targetPlatform?: string;
  signal?: AbortSignal;
  /** Base URL Provider Kustom pilihan user; provider memvalidasinya ke allowlist server. */
  customBaseUrl?: string;
  promptNonce?: string;
  searchQuery?: string;
}

export interface LLMResponse {
  json?: unknown;
  text?: string;
  sources?: Array<{ title: string; url: string }>;
  searchNotes?: string;
  tokens?: number;
  truncated?: boolean;
  compatDegraded?: string[];
}

export interface LLMProvider {
  id: ProviderId;
  name: string;
  capabilities: ProviderCapabilities;
  isAvailable: () => boolean;
  isTested: () => boolean;
  statusNote: () => string;
  generate: (req: LLMRequest, model: string) => Promise<LLMResponse>;
  testConnection: (
    model: string,
    options?: { customBaseUrl?: string }
  ) => Promise<{ latencyMs: number; message: string }>;
}

export type ProviderErrorKind =
  | 'invalid_request'
  | 'authentication_error'
  | 'insufficient_balance'
  | 'permission_error'
  | 'not_found'
  | 'rate_limit'
  | 'upstream_internal_error'
  | 'upstream_bad_gateway'
  | 'upstream_unavailable'
  | 'upstream_timeout'
  | 'network_error'
  | 'local_timeout'
  | 'provider_error';

export interface ProviderErrorMeta {
  errorKind?: ProviderErrorKind;
  upstreamStatus?: number;
  upstreamCode?: string | number;
  upstreamStatusText?: string;
  errorName?: string;
  sanitizedMessage?: string;
  retryAfterMs?: number;
}

export function parseRetryAfterMs(headerVal: string | null | undefined): number | undefined {
  if (!headerVal) return undefined;
  const trimmed = headerVal.trim();
  if (!trimmed) return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? diff : 0;
  }
  return undefined;
}

export function combineAbortSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; isCallerAborted: () => boolean } {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const signal = callerSignal
    ? AbortSignal.any([timeoutController.signal, callerSignal])
    : timeoutController.signal;

  return {
    signal,
    cleanup: () => clearTimeout(timer),
    isCallerAborted: () => Boolean(callerSignal?.aborted),
  };
}

export function sanitizeErrorMessage(raw: unknown, maxLen = 280): string {
  const str = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : String(raw ?? '');
  const redacted = str
    .replace(/([?&](?:key|api_key|token|access_token|secret)=)[^&\s"'`]+/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(
      /((?:x-goog-api-key|xi-api-key|authorization|api[-_]?key|secret)\s*[:=]\s*["']?)[^\s"',;}\]]+/gi,
      '$1[REDACTED]'
    )
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, '[REDACTED_KEY]')
    .replace(/\bsk-(?:or-v1-|nous-|apx-)?[0-9A-Za-z_-]{10,}\b/g, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim();

  if (redacted.length <= maxLen) return redacted;
  return `${redacted.slice(0, maxLen - 3)}...`;
}

const MAX_SANITIZED_SOURCES = 20;
const MAX_SOURCE_URL_LEN = 2000;
const MAX_SOURCE_TITLE_LEN = 200;

function cleanSourceTitle(rawTitle: unknown, fallbackUrl: string): string {
  const base =
    typeof rawTitle === 'string'
      ? rawTitle.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
  const chosen = base || fallbackUrl;
  return chosen.slice(0, MAX_SOURCE_TITLE_LEN);
}

export function sanitizeSources(
  rawSources: Array<{ title?: unknown; url?: unknown }> | undefined
): Array<{ title: string; url: string }> {
  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    return [];
  }

  const out: Array<{ title: string; url: string }> = [];
  const seenUrls = new Set<string>();

  for (const item of rawSources) {
    if (!item || typeof item.url !== 'string') continue;
    const rawUrl = item.url.trim();
    if (!rawUrl || rawUrl.length > MAX_SOURCE_URL_LEN) continue;

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      continue;
    }

    const normalizedUrl = parsed.toString();
    if (normalizedUrl.length > MAX_SOURCE_URL_LEN) continue;
    if (seenUrls.has(normalizedUrl)) continue;

    seenUrls.add(normalizedUrl);
    out.push({
      title: cleanSourceTitle(item.title, normalizedUrl),
      url: normalizedUrl,
    });

    if (out.length >= MAX_SANITIZED_SOURCES) {
      break;
    }
  }

  return out;
}

export class ProviderCallError extends Error {
  readonly code: ApiErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly meta?: ProviderErrorMeta;

  constructor(
    code: ApiErrorCode,
    httpStatus: number,
    message: string,
    retryable = false,
    meta?: ProviderErrorMeta
  ) {
    super(message);
    this.name = 'ProviderCallError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
    this.meta = meta;
  }
}
