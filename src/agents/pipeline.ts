import { MAX_RECENT_VIDEOS, MAX_REVISION_ROUNDS } from '../../shared/constants';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  complianceGateViolation,
  orchestratorGateViolation,
  orchestratorReadinessBlockers,
  packagingAuditViolation,
  scriptDramaViolation,
  visualAuditViolation,
  type ComplianceOutput,
  type OrchestratorOutput,
  type PackagingOutput,
  type ResearcherOutput,
  type ScriptwriterGateFacts,
  type ScriptwriterOutput,
  type VisualOutput,
} from '../../shared/agentSchemas';
import { buildEpisodeMemory, type RecentVideo } from '../../shared/agentInputs';
import {
  formatAnalyticsSummaryForPrompt,
  type AnalyticsLoopSummary,
} from '../../shared/analyticsLoop';
import {
  normalizeComplianceVerdict,
  type AgentId,
  type AgentModelConfig,
  type AgentResult,
  type ChannelProfile,
  type ComplianceVerdict,
  type HistoryEntry,
  type KnowledgeBlock,
  type PendingRevision,
  type PipelineRun,
  type PipelineStepId,
  type RevisableAgentId,
  type RevisionFeedback,
  type RunInput,
  type StepState,
  type StyleProfile,
} from '../../shared/schemas';
import { runAgent } from '../api/client';
import { getDownstream } from './dependencies';
import { loadActorReferencePhotoPayloads } from '../state/actorReferencePhotos';
import type { ActorProfile, ActorReferencePhotoPayload } from '../../shared/production';
import { buildResearchBrief, formatNicheMap } from '../../shared/researchContext';
import { resolveContentMode } from '../../shared/contentMode';
import { resolveRunTargetDuration } from '../../shared/contentPackages';
import {
  filterByActiveProfile,
  matchesActiveProfile,
  type ProfileLabel,
} from '../../shared/profileLabel';
import {
  summarizeActorsForScriptwriter,
  validateProductionPlanDialogue,
  validateProductionPlanForActors,
  validateProductionPlanPacing,
  validateProductionPlanPrompts,
} from '../../shared/production';

export interface PipelineContext {
  profile: ChannelProfile;
  /** Label profil aktif pemilik run baru; run lama mempertahankan labelnya. */
  profileLabel?: ProfileLabel;
  firstProfileId?: string;
  styleProfiles: StyleProfile[];
  modelConfigs: AgentModelConfig[];
  knowledge: KnowledgeBlock[];
  history: HistoryEntry[];
  analyticsSummary?: AnalyticsLoopSummary | string | null;
  signal?: AbortSignal;
  onRunUpdate: (run: PipelineRun) => void;
  onHistorySave: (entry: HistoryEntry) => void;
  runAgentFn?: typeof runAgent;
  /** Pembaca foto aktor dari IndexedDB (dapat diganti di tes). */
  loadActorPhotosFn?: (
    actors: readonly ActorProfile[]
  ) => Promise<ActorReferencePhotoPayload[]>;
}

let activePipelineLock = false;

export function isPipelineLocked(): boolean {
  return activePipelineLock;
}

/**
 * Profil efektif sebuah run: target durasi paket konten aktif (bila run
 * membawa contentPackageId yang dikenal) menang atas durasi profil.
 * Profil tersimpan TIDAK diubah — override hanya hidup di payload request
 * run ini, karena server membaca targetDuration dari profil request untuk
 * prompt + gerbang tiap agen.
 */
function effectiveRunProfile(run: PipelineRun, ctx: PipelineContext): ChannelProfile {
  return {
    ...ctx.profile,
    targetDuration: resolveRunTargetDuration(
      run.input.contentPackageId,
      ctx.profile.targetDuration
    ),
  };
}

function makeIdleStep(): StepState {
  return { status: 'idle' };
}

export function createInitialRun(input: RunInput): PipelineRun {
  return {
    id: `run_${Date.now()}`,
    input,
    steps: {
      researcher: input.includeResearch ? makeIdleStep() : { status: 'skipped' },
      scriptwriter: makeIdleStep(),
      visual: makeIdleStep(),
      packaging: makeIdleStep(),
      compliance: makeIdleStep(),
      orchestrator: makeIdleStep(),
    },
    round: 0,
    complianceRounds: [],
    status: 'running',
  };
}

function getConfigFor(configs: AgentModelConfig[], agentId: AgentId): AgentModelConfig {
  const found = configs.find((c) => c.agentId === agentId);
  if (!found) {
    throw new Error(`Konfigurasi model untuk agent ${agentId} tidak ditemukan.`);
  }
  return found;
}

function resolveActiveStyleProfile(
  input: RunInput,
  profile: ChannelProfile,
  styleProfiles: StyleProfile[],
  ctx?: PipelineContext
): StyleProfile | undefined {
  const targetId = input.styleProfileId ?? profile.visualStyle.defaultStyleProfileId;
  if (!targetId) return undefined;
  const found = styleProfiles.find((s) => s.id === targetId);
  if (!found) return undefined;
  // Cache gaya milik profil lain tidak dipakai diam-diam.
  const ownerLabel = input.profileLabel ?? ctx?.profileLabel;
  if (
    ownerLabel &&
    !matchesActiveProfile(found.profileLabel, ownerLabel.profileId, ctx?.firstProfileId)
  ) {
    return undefined;
  }
  return found;
}

/** Riwayat yang boleh jadi konteks run ini (tidak mencampur niche). */
function scopedHistory(run: PipelineRun, ctx: PipelineContext): HistoryEntry[] {
  const ownerLabel = run.input.profileLabel ?? ctx.profileLabel;
  if (!ownerLabel) return ctx.history;
  return filterByActiveProfile(
    ctx.history,
    (entry) => entry.profileLabel ?? entry.input.profileLabel,
    ownerLabel.profileId,
    ctx.firstProfileId
  );
}

function buildRecentVideos(history: HistoryEntry[]): RecentVideo[] {
  return history.slice(0, MAX_RECENT_VIDEOS).map((entry) => {
    const pkg = entry.run.steps.packaging.result?.output as PackagingOutput | undefined;
    const scr = entry.run.steps.scriptwriter.result?.output as ScriptwriterOutput | undefined;
    const title =
      pkg?.titles?.[entry.selection.titleIndex] ??
      pkg?.titles?.[0] ??
      entry.input.topic;
    const hook =
      scr?.hooks?.[entry.selection.hookIndex] ??
      scr?.hooks?.[0] ??
      '';
    const openingPattern = scr?.script?.[0]?.section ?? 'Pembuka standar';
    return { title, hook, openingPattern };
  });
}

function summarizeStyleForScript(styleProfile?: StyleProfile) {
  if (!styleProfile) return undefined;
  const ignored = new Set(styleProfile.ignoredAttributes ?? []);
  return {
    rhythmPattern: ignored.has('rhythm')
      ? undefined
      : styleProfile.attributes.rhythm.value.pattern,
    avgShotSec: ignored.has('rhythm')
      ? undefined
      : styleProfile.attributes.rhythm.value.avgShotSec,
    cutsPerMin: ignored.has('rhythm')
      ? undefined
      : styleProfile.attributes.rhythm.value.cutsPerMin,
    hookVisual: ignored.has('hookVisual')
      ? undefined
      : styleProfile.attributes.hookVisual.value,
  };
}

function scriptwriterGateFacts(
  run: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined
): ScriptwriterGateFacts {
  const researchResult =
    (run.steps.researcher.result?.output as ResearcherOutput | undefined) ??
    run.input.researchContext?.result;
  const contentMode = resolveContentMode({
    explicit: run.input.contentMode,
    profile: ctx.profile,
  });
  const researchBrief = buildResearchBrief({
    result: researchResult,
    selectedIdeaTitle: run.input.researchContext?.selectedIdeaTitle,
    topic: run.input.topic,
    skippedReason: researchResult
      ? undefined
      : run.steps.researcher.status === 'skipped'
        ? run.input.includeResearch
          ? 'Langkah Periset dilewati pada run ini, jadi hasil riset tidak tersedia.'
          : 'Periset tidak disertakan pada run ini, jadi hasil riset tidak tersedia.'
        : undefined,
  });
  const evidenceText = [
    researchBrief.selectedIdea?.title,
    researchBrief.selectedIdea?.originalAngle,
    researchBrief.selectedIdea?.evidence,
    ...(researchBrief.contentPillars ?? []).map((pillar) => `${pillar.name} ${pillar.description}`),
    ...(researchBrief.series ?? []).map((series) => `${series.name} ${series.format}`),
    ...(researchResult?.ideas ?? []).flatMap((idea) => [
      idea.title,
      idea.originalAngle,
      idea.evidence,
    ]),
  ]
    .filter(Boolean)
    .join(' ');
  const episodeMemory =
    contentMode === 'drama_percintaan' && run.input.actors?.length
      ? buildEpisodeMemory(
          scopedHistory(run, ctx),
          run.input.actors.map((actor) => actor.id),
          run.id
        )
      : undefined;
  return {
    contentMode,
    targetPlatform: run.input.targetPlatform,
    // Durasi paket konten aktif menang atas durasi profil (item audit C3).
    targetDuration: resolveRunTargetDuration(
      run.input.contentPackageId,
      ctx.profile.targetDuration
    ),
    researchBrief: { ...researchBrief, evidenceText },
    styleHints: summarizeStyleForScript(activeStyle),
    ...(episodeMemory ? { episodeMemory } : {}),
    ...(run.pendingRevision
      ? {
          revisionFeedback: {
            issues: run.pendingRevision.issues,
            previousOutput: run.pendingRevision.previousOutputs.scriptwriter,
          },
        }
      : {}),
  };
}

function summarizeStyleForVisual(styleProfile?: StyleProfile) {
  if (!styleProfile) return undefined;
  const ignored = new Set(styleProfile.ignoredAttributes ?? []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(styleProfile.attributes)) {
    if (!ignored.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

function summarizeResearchForCompliance(research?: ResearcherOutput): string | undefined {
  if (!research) return undefined;
  const parts: string[] = [];
  if (research.nicheMap) {
    parts.push(`Peta Niche: ${formatNicheMap(research.nicheMap)}`);
  }
  if (research.contentPillars?.length) {
    parts.push(
      `Pilar: ${research.contentPillars.map((p) => `${p.name} (${p.description})`).join('; ')}`
    );
  }
  if (research.series?.length) {
    parts.push(
      `Seri: ${research.series.map((s) => `${s.name} (${s.format})`).join('; ')}`
    );
  }
  if (research.ideas?.length) {
    parts.push(
      `Ide: ${research.ideas
        .map(
          (i) =>
            `${i.title}${i.originalAngle ? ` | sudut: ${i.originalAngle}` : ''}${
              i.evidence ? ` | bukti: ${i.evidence}` : ''
            }${i.conflict ? ` | konflik: ${i.conflict}` : ''}${
              i.cliffhanger ? ` | cliffhanger: ${i.cliffhanger}` : ''
            }`
        )
        .join('; ')}`
    );
  }
  const combined = parts.join('\n').trim();
  return combined ? combined.slice(0, 6000) : undefined;
}

export function compactPreviousOutputForRevision(val: unknown): unknown {
  if (val === undefined) return undefined;
  try {
    const serialized = JSON.stringify(val);
    if (typeof serialized === 'string' && serialized.length <= 58_000) {
      return val;
    }
    return {
      truncated: true,
      preview: (serialized ?? '').slice(0, 56_000),
    };
  } catch {
    return undefined;
  }
}

export function buildRevisionFeedbackForAgent(
  pending: PendingRevision | undefined,
  agentId: RevisableAgentId
): RevisionFeedback | undefined {
  if (!pending) return undefined;
  const relevantIssues = pending.issues
    .filter((i) => i.relatedAgent === agentId)
    .slice(0, 20)
    .map((i) => ({
      severity: i.severity,
      relatedAgent: i.relatedAgent,
      problem: i.problem.slice(0, 4000),
      fix: i.fix.slice(0, 4000),
    }));
  if (relevantIssues.length === 0) return undefined;
  return {
    round: pending.round,
    issues: relevantIssues,
    previousOutput: compactPreviousOutputForRevision(pending.previousOutputs[agentId]),
  };
}

function toNormalizedComplianceVerdict(compOut: ComplianceOutput): ComplianceVerdict {
  return normalizeComplianceVerdict({
    verdict: compOut.verdict,
    issues: compOut.issues,
    checks: compOut.checks,
    reviewedParts: compOut.reviewedParts,
    sensitiveNicheCheck: compOut.sensitiveNicheCheck,
    claimReviews: compOut.claimReviews,
    openingSimilarity: compOut.openingSimilarity,
    similarityRisks: compOut.similarityRisks,
    notes: compOut.notes,
  });
}

function buildStepInput(
  stepId: PipelineStepId,
  run: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined
): unknown {
  // Hasil riset utuh: dari langkah Periset pipeline, atau konteks riset
  // yang dibawa RunInput (mis. halaman Ide) bila Periset tidak diulang.
  const researchResult =
    (run.steps.researcher.result?.output as ResearcherOutput | undefined) ??
    run.input.researchContext?.result;
  const scriptOutput = run.steps.scriptwriter.result?.output as ScriptwriterOutput | undefined;
  const visualOutput = run.steps.visual.result?.output as VisualOutput | undefined;
  const packagingOutput = run.steps.packaging.result?.output as PackagingOutput | undefined;
  const complianceOutput = run.steps.compliance.result?.output as ComplianceOutput | undefined;
  const recentVideos = buildRecentVideos(scopedHistory(run, ctx));

  const contentMode = resolveContentMode({
    explicit: run.input.contentMode,
    profile: ctx.profile,
  });
  const formattedAnalyticsSummary =
    typeof ctx.analyticsSummary === 'string'
      ? ctx.analyticsSummary.trim() || undefined
      : formatAnalyticsSummaryForPrompt(ctx.analyticsSummary);

  switch (stepId) {
    case 'researcher':
      return {
        contentMode,
        targetPlatform: run.input.targetPlatform,
        topic: run.input.topic,
        profile: effectiveRunProfile(run, ctx),
        ...(formattedAnalyticsSummary ? { analyticsSummary: formattedAnalyticsSummary } : {}),
        // Konteks drama + nama aktor terdaftar untuk kelayakan aktor ide.
        ...(run.input.actors?.length
          ? { actors: summarizeActorsForScriptwriter(run.input.actors) }
          : {}),
      };

    case 'scriptwriter':
      return {
        contentMode,
        topic: run.input.topic,
        targetPlatform: run.input.targetPlatform,
        researchResult,
        // Brief eksplisit: ide terpilih (sudut/bukti) + pilar/seri, atau
        // catatan jujur bila riset dilewati/tidak ada.
        researchBrief: buildResearchBrief({
          result: researchResult,
          selectedIdeaTitle: run.input.researchContext?.selectedIdeaTitle,
          topic: run.input.topic,
          skippedReason: researchResult
            ? undefined
            : run.steps.researcher.status === 'skipped'
              ? run.input.includeResearch
                ? 'Langkah Periset dilewati pada run ini, jadi hasil riset tidak tersedia.'
                : 'Periset tidak disertakan pada run ini, jadi hasil riset tidak tersedia.'
              : undefined,
        }),
        styleHints: summarizeStyleForScript(activeStyle),
        ...(run.input.draftTitleThumbnail
          ? { draftTitleThumbnail: run.input.draftTitleThumbnail }
          : {}),
        ...(formattedAnalyticsSummary ? { analyticsSummary: formattedAnalyticsSummary } : {}),
        // Prioritas 2: Penulis hanya menerima ringkasan aktor (tanpa foto).
        ...(run.input.actors?.length
          ? { actors: summarizeActorsForScriptwriter(run.input.actors) }
          : {}),
        // Memori episode hanya drama percintaan berseri.
        ...(contentMode === 'drama_percintaan' && run.input.actors?.length
          ? (() => {
              const episodeMemory = buildEpisodeMemory(
                scopedHistory(run, ctx),
                run.input.actors.map((actor) => actor.id),
                run.id
              );
              return episodeMemory ? { episodeMemory } : {};
            })()
          : {}),
      };

    case 'visual':
      if (!scriptOutput) {
        throw new Error('Output naskah belum tersedia untuk Sutradara & Editor AI.');
      }
      return {
        contentMode,
        script: scriptOutput,
        targetPlatform: run.input.targetPlatform,
        styleSummary: summarizeStyleForVisual(activeStyle),
        ...(run.input.actors?.length ? { actors: run.input.actors } : {}),
      };

    case 'packaging': {
      const summaryText = scriptOutput
        ? scriptOutput.script.map((s) => `${s.section}: ${s.narration}`).join(' ').slice(0, 3000)
        : run.input.topic;
      const hooks =
        scriptOutput && scriptOutput.hooks.length > 0
          ? scriptOutput.hooks
          : [run.input.topic];
      const ignored = new Set(activeStyle?.ignoredAttributes ?? []);
      return {
        contentMode,
        topic: run.input.topic,
        scriptSummary: summaryText,
        hooks,
        targetPlatform: run.input.targetPlatform,
        thumbnailStylePattern:
          activeStyle && !ignored.has('thumbnail')
            ? activeStyle.attributes.thumbnail.value
            : undefined,
        // Draft judul+thumbnail terpilih user ikut sebagai konteks
        // Packaging (input yang sama, tanpa panggilan tambahan).
        ...(run.input.draftTitleThumbnail
          ? { draftTitleThumbnail: run.input.draftTitleThumbnail }
          : {}),
        // Analitik profil aktif benar-benar sampai Packaging (input yang
        // sama dengan Periset/Penulis, tanpa panggilan API tambahan).
        ...(formattedAnalyticsSummary ? { analyticsSummary: formattedAnalyticsSummary } : {}),
        // Drama beraktor: wajah aktor + label seri dari riset masuk
        // Packaging; tanpa aktor/seri field ini tidak dikirim.
        ...(run.input.actors?.length
          ? { actors: summarizeActorsForScriptwriter(run.input.actors) }
          : {}),
        ...(researchResult?.series?.[0]?.name
          ? { seriesLabel: researchResult.series[0].name }
          : {}),
      };
    }

    case 'compliance':
      if (!scriptOutput || !visualOutput || !packagingOutput) {
        throw new Error(
          'Naskah, arahan visual, dan packaging wajib tersedia sebelum pemeriksaan Kepatuhan.'
        );
      }
      return {
        topic: run.input.topic,
        targetPlatform: run.input.targetPlatform,
        script: scriptOutput,
        visual: visualOutput,
        packaging: packagingOutput,
        // Fakta cek wajib Kepatuhan: konsen aktor (tanpa foto/voiceId) dan
        // teks label AI/disclosure terencana yang sama dengan metadata upload.
        ...(run.input.actors?.length
          ? {
              actors: run.input.actors.map((actor) => ({
                actorId: actor.id,
                characterName: actor.characterName,
                consentConfirmed: actor.consentConfirmed === true,
              })),
            }
          : {}),
        aiDisclosure: { plannedText: AI_DISCLOSURE_PLANNED_TEXT },
        activeStyleReferenceIds: activeStyle?.referenceIds,
        styleSummary: summarizeStyleForVisual(activeStyle),
        researchSummary: summarizeResearchForCompliance(researchResult),
        recentVideos,
      };

    case 'orchestrator': {
      const stepStatuses: Record<string, string> = {};
      for (const [k, v] of Object.entries(run.steps)) {
        stepStatuses[k] = v.status;
      }
      return {
        runInput: run.input,
        profile: effectiveRunProfile(run, ctx),
        stepStatuses,
        researchOutput: researchResult,
        scriptOutput,
        visualOutput,
        packagingOutput,
        complianceOutput,
        complianceSkipped: run.steps.compliance.status === 'skipped',
        skippedSteps: Object.entries(run.steps)
          .filter(([, v]) => v.status === 'skipped')
          .map(([k]) => k),
        recentVideos,
        ...(activeStyle ? { styleProfile: activeStyle } : {}),
      };
    }
  }
}

async function executeSingleStep(
  stepId: PipelineStepId,
  run: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined,
  revisionFeedback?: RevisionFeedback
): Promise<{ ok: true; run: PipelineRun; result: AgentResult } | { ok: false; run: PipelineRun }> {
  if (ctx.signal?.aborted) {
    const abortedRun: PipelineRun = {
      ...run,
      status: 'interrupted',
    };
    ctx.onRunUpdate(abortedRun);
    return { ok: false, run: abortedRun };
  }

  let working: PipelineRun = {
    ...run,
    status: 'running',
    steps: {
      ...run.steps,
      [stepId]: {
        ...run.steps[stepId],
        status: 'running',
        error: undefined,
      },
    },
  };
  ctx.onRunUpdate(working);

  try {
    let inputPayload = buildStepInput(stepId, working, ctx, activeStyle);
    // Tahap 2: foto referensi aktor dibaca dari IndexedDB tepat saat langkah
    // visual berjalan dan hanya hidup di payload request ini (tidak masuk
    // run/riwayat/localStorage).
    if (stepId === 'visual' && working.input.actors && working.input.actors.length > 0) {
      const loadPhotos = ctx.loadActorPhotosFn ?? loadActorReferencePhotoPayloads;
      const actorReferencePhotos = await loadPhotos(working.input.actors);
      inputPayload = {
        ...(inputPayload as Record<string, unknown>),
        actorReferencePhotos,
      };
    }
    const runner = ctx.runAgentFn ?? runAgent;
    const result = await runner(
      {
        agentId: stepId,
        mode: 'default',
        input: inputPayload,
        revisionFeedback,
        profile: effectiveRunProfile(working, ctx),
        styleProfile: activeStyle,
        knowledge: ctx.knowledge,
        config: getConfigFor(ctx.modelConfigs, stepId),
      },
      ctx.signal
    );

    // Lapis kedua di klien: gerbang audit Sutradara yang sama dengan
    // server (shot list, sumber, arahan, prompt, gaya, revisi).
    if (stepId === 'visual') {
      const visualInput = inputPayload as {
        script?: never;
        styleSummary?: Record<string, unknown>;
        revisionFeedback?: never;
      };
      const visualViolation = visualAuditViolation(result.output as VisualOutput, {
        script: visualInput.script,
        actors: working.input.actors,
        targetPlatform: working.input.targetPlatform,
        styleSummary: visualInput.styleSummary,
        revisionFeedback: revisionFeedback ?? visualInput.revisionFeedback,
      });
      if (visualViolation) {
        throw new Error(
          `Sutradara & Editor AI gagal: ${visualViolation} Jalankan ulang langkah visual.`
        );
      }
    }
    // Lapis kedua di klien: gerbang audit Packaging yang sama dengan
    // server (judul konteks, mode, draft/analitik, revisi).
    if (stepId === 'packaging') {
      const packagingInput = inputPayload as {
        contentMode?: never;
        topic?: string;
        scriptSummary?: string;
        hooks?: string[];
        draftTitleThumbnail?: never;
        analyticsSummary?: string;
        revisionFeedback?: never;
        seriesLabel?: string;
      };
      const packagingViolation = packagingAuditViolation(
        result.output as PackagingOutput,
        {
          contentMode: packagingInput.contentMode,
          topic: packagingInput.topic,
          scriptSummary: packagingInput.scriptSummary,
          hooks: packagingInput.hooks,
          draftTitleThumbnail: packagingInput.draftTitleThumbnail,
          analyticsSummary: packagingInput.analyticsSummary,
          revisionFeedback: revisionFeedback ?? packagingInput.revisionFeedback,
          actorNames: (working.input.actors ?? []).map(
            (actor) => actor.characterName
          ),
          seriesLabel: packagingInput.seriesLabel,
        }
      );
      if (packagingViolation) {
        throw new Error(
          `Packaging & SEO gagal: ${packagingViolation} Jalankan ulang langkah packaging.`
        );
      }
    }
    // Lapis kedua di klien: gerbang audit Kepatuhan yang sama dengan
    // server (bukti tiga bagian, label persis, rute musik, klaim, sensitif,
    // kemiripan gaya/pembuka). Clickbait ringan boleh, janji palsu ditolak.
    if (stepId === 'compliance') {
      const complianceInput = inputPayload as {
        topic?: string;
        script?: ScriptwriterOutput;
        visual?: VisualOutput;
        packaging?: PackagingOutput;
        actors?: Array<{
          actorId: string;
          characterName?: string;
          consentConfirmed: boolean;
        }>;
        aiDisclosure?: { plannedText: string };
        activeStyleReferenceIds?: string[];
        styleSummary?: Record<string, unknown>;
        researchSummary?: string;
        recentVideos?: Array<{ title: string; hook?: string; openingPattern?: string }>;
      };
      const complianceViolation = complianceGateViolation(
        result.output as ComplianceOutput,
        {
          actors: complianceInput.actors,
          aiDisclosurePlannedText: complianceInput.aiDisclosure?.plannedText,
          visual: complianceInput.visual,
          script: complianceInput.script,
          packaging: complianceInput.packaging,
          topic: complianceInput.topic,
          researchSummary: complianceInput.researchSummary,
          recentVideos: complianceInput.recentVideos,
          activeStyleReferenceIds: complianceInput.activeStyleReferenceIds,
          styleActive: Boolean(
            activeStyle ||
              (complianceInput.activeStyleReferenceIds?.length ?? 0) > 0 ||
              (complianceInput.styleSummary &&
                Object.keys(complianceInput.styleSummary).length > 0)
          ),
          sensitiveNiche: ctx.profile.sensitiveNiche,
        }
      );
      if (complianceViolation) {
        throw new Error(
          `Pemeriksa Kepatuhan gagal: ${complianceViolation} Jalankan ulang langkah compliance.`
        );
      }
    }
    // Lapis kedua di klien: gerbang audit Orkestrator yang sama dengan
    // server (ringkasan/catatan menyentuh paket nyata, blockers penghambat
    // asli, semua beres wajib ready, checklist user konsisten).
    if (stepId === 'orchestrator') {
      const orchestratorInput = inputPayload as {
        stepStatuses?: Record<string, string>;
        skippedSteps?: string[];
        scriptOutput?: ScriptwriterOutput;
        visualOutput?: VisualOutput;
        packagingOutput?: PackagingOutput;
        complianceOutput?: ComplianceOutput;
        complianceSkipped?: boolean;
        recentVideos?: Array<{ title: string; hook?: string; openingPattern?: string }>;
      };
      const orchestratorViolation = orchestratorGateViolation(
        result.output as OrchestratorOutput,
        {
          topic: working.input.topic,
          skippedSteps: orchestratorInput.skippedSteps,
          isMockSimulation:
            getConfigFor(ctx.modelConfigs, 'orchestrator').providerId === 'mock',
          stepStatuses: orchestratorInput.stepStatuses,
          complianceSkipped: orchestratorInput.complianceSkipped,
          complianceOutput: orchestratorInput.complianceOutput,
          scriptOutput: orchestratorInput.scriptOutput,
          visualOutput: orchestratorInput.visualOutput,
          packagingOutput: orchestratorInput.packagingOutput,
          actors: working.input.actors,
          contentMode: resolveContentMode({
            explicit: working.input.contentMode,
            profile: ctx.profile,
          }),
          targetPlatform: working.input.targetPlatform,
          targetDuration: resolveRunTargetDuration(
            working.input.contentPackageId,
            ctx.profile.targetDuration
          ),
          scriptwriterFacts: scriptwriterGateFacts(working, ctx, activeStyle),
          aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
          researchSummary: summarizeResearchForCompliance(
            (working.steps.researcher.result?.output as ResearcherOutput | undefined) ??
              working.input.researchContext?.result
          ),
          recentVideos: orchestratorInput.recentVideos,
          activeStyleReferenceIds: activeStyle?.referenceIds,
          styleActive: Boolean(activeStyle),
          sensitiveNiche: ctx.profile.sensitiveNiche,
        }
      );
      if (orchestratorViolation) {
        throw new Error(
          `Orkestrator gagal: ${orchestratorViolation} Jalankan ulang langkah orchestrator.`
        );
      }
    }
    // Output visual beraktor tanpa productionPlan aktor yang sama =
    // langkah gagal, bukan done/completed.
    if (stepId === 'visual' && working.input.actors && working.input.actors.length > 0) {
      const planCheck = validateProductionPlanForActors(
        working.input.actors,
        result.output as { productionPlan?: never }
      );
      if (!planCheck.ok) {
        throw new Error(
          `Sutradara & Editor AI gagal: ${planCheck.reason} Jalankan ulang langkah visual.`
        );
      }
      const pacingCheck = validateProductionPlanPacing(
        result.output as { productionPlan?: never },
        working.input.targetPlatform
      );
      if (!pacingCheck.ok) {
        throw new Error(
          `Sutradara & Editor AI gagal: ${pacingCheck.reason} Jalankan ulang langkah visual.`
        );
      }
      const scriptForPlan = (inputPayload as { script?: never }).script;
      const dialogueCheck = validateProductionPlanDialogue(
        scriptForPlan,
        result.output as { productionPlan?: never }
      );
      if (!dialogueCheck.ok) {
        throw new Error(
          `Sutradara & Editor AI gagal: ${dialogueCheck.reason} Jalankan ulang langkah visual.`
        );
      }
      const promptCheck = validateProductionPlanPrompts(
        result.output as { productionPlan?: never }
      );
      if (!promptCheck.ok) {
        throw new Error(
          `Sutradara & Editor AI gagal: ${promptCheck.reason} Jalankan ulang langkah visual.`
        );
      }
    }

    working = {
      ...working,
      steps: {
        ...working.steps,
        [stepId]: {
          status: 'done',
          result,
        },
      },
    };
    ctx.onRunUpdate(working);
    return { ok: true, run: working, result };
  } catch (err) {
    const isAborted =
      Boolean(ctx.signal?.aborted) ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err instanceof DOMException && err.name === 'AbortError');
    if (isAborted) {
      working = {
        ...working,
        status: 'interrupted',
        steps: {
          ...working.steps,
          [stepId]: {
            ...working.steps[stepId],
            status: 'idle',
            error: undefined,
          },
        },
      };
      ctx.onRunUpdate(working);
      return { ok: false, run: working };
    }

    const errorMsg =
      err instanceof Error ? err.message : 'Langkah gagal dijalankan karena error tak terduga.';
    working = {
      ...working,
      status: 'paused',
      steps: {
        ...working.steps,
        [stepId]: {
          ...working.steps[stepId],
          status: 'failed',
          error: errorMsg,
        },
      },
    };
    ctx.onRunUpdate(working);
    return { ok: false, run: working };
  }
}

async function runScriptQaCheck(
  run: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined
): Promise<{ ok: boolean; run: PipelineRun }> {
  const scriptOutput = run.steps.scriptwriter.result?.output as ScriptwriterOutput | undefined;
  if (!scriptOutput) return { ok: true, run };

  try {
    const hookViolation = scriptDramaViolation(
      scriptOutput,
      run.input.actors?.map((actor) => actor.id),
      scriptwriterGateFacts(run, ctx, activeStyle)
    );
    if (hookViolation) {
      const blockedRun: PipelineRun = {
        ...run,
        status: 'blocked',
        steps: {
          ...run.steps,
          compliance: {
            status: 'failed',
            error: `Gerbang QA Naskah menolak: ${hookViolation}`,
          },
        },
      };
      ctx.onRunUpdate(blockedRun);
      return { ok: false, run: blockedRun };
    }

    if (!scriptOutput.script || scriptOutput.script.length === 0) {
      throw new Error('Naskah kosong atau struktur section faktual tidak valid.');
    }

    return { ok: true, run };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Error pada pemeriksaan QA Naskah.';
    const blockedRun: PipelineRun = {
      ...run,
      status: 'blocked',
      steps: {
        ...run.steps,
        compliance: { status: 'failed', error: errorMsg },
      },
    };
    ctx.onRunUpdate(blockedRun);
    return { ok: false, run: blockedRun };
  }
}

function finalizeRun(
  run: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined
): PipelineRun {
  const orchestratorOutput = run.steps.orchestrator.result?.output as
    | OrchestratorOutput
    | undefined;
  // Prioritas 3: completed hanya bila Orkestrator decision ready DAN
  // checklist kelayakan lengkap. Kepatuhan dilewati, decision kosong/
  // blocked, verdict bukan pass, rencana produksi beraktor belum lengkap,
  // atau pacing/dialog belum lolos = blocked, bukan completed.
  const stepStatuses: Record<string, string> = {};
  for (const [k, v] of Object.entries(run.steps)) {
    stepStatuses[k] = v.status;
  }
  const readinessBlockers = orchestratorReadinessBlockers({
    topic: run.input.topic,
    skippedSteps: Object.entries(run.steps)
      .filter(([, v]) => v.status === 'skipped')
      .map(([k]) => k),
    isMockSimulation:
      getConfigFor(ctx.modelConfigs, 'orchestrator').providerId === 'mock',
    stepStatuses,
    complianceSkipped: run.steps.compliance.status === 'skipped',
    complianceOutput: run.steps.compliance.result?.output as
      | ComplianceOutput
      | undefined,
    scriptOutput: run.steps.scriptwriter.result?.output as
      | ScriptwriterOutput
      | undefined,
    visualOutput: run.steps.visual.result?.output as VisualOutput | undefined,
    packagingOutput: run.steps.packaging.result?.output as
      | PackagingOutput
      | undefined,
    actors: run.input.actors,
    contentMode: resolveContentMode({
      explicit: run.input.contentMode,
      profile: ctx.profile,
    }),
    targetPlatform: run.input.targetPlatform,
    targetDuration: resolveRunTargetDuration(
      run.input.contentPackageId,
      ctx.profile.targetDuration
    ),
    scriptwriterFacts: scriptwriterGateFacts(run, ctx, activeStyle),
    aiDisclosurePlannedText: AI_DISCLOSURE_PLANNED_TEXT,
    researchSummary: summarizeResearchForCompliance(
      (run.steps.researcher.result?.output as ResearcherOutput | undefined) ??
        run.input.researchContext?.result
    ),
    recentVideos: buildRecentVideos(scopedHistory(run, ctx)),
    activeStyleReferenceIds: activeStyle?.referenceIds,
    styleActive: Boolean(activeStyle),
    sensitiveNiche: ctx.profile.sensitiveNiche,
  });
  const finalStatus: PipelineRun['status'] =
    orchestratorOutput?.decision === 'ready' && readinessBlockers.length === 0
      ? 'completed'
      : 'blocked';

  const completedRun: PipelineRun = {
    ...run,
    pendingRevision: undefined,
    status: finalStatus,
  };
  ctx.onRunUpdate(completedRun);

  const existingEntry = ctx.history.find((h) => h.id === completedRun.id);
  const entry: HistoryEntry = {
    id: completedRun.id,
    createdAt: existingEntry?.createdAt ?? new Date().toISOString(),
    input: completedRun.input,
    run: completedRun,
    selection: existingEntry?.selection
      ? { ...existingEntry.selection }
      : {
          titleIndex: 0,
          hookIndex: 0,
        },
    profileSnapshot: structuredClone(ctx.profile),
    ...(completedRun.input.profileLabel
      ? { profileLabel: completedRun.input.profileLabel }
      : existingEntry?.profileLabel
        ? { profileLabel: existingEntry.profileLabel }
        : {}),
    styleProfileSnapshot: activeStyle ? structuredClone(activeStyle) : undefined,
  };
  ctx.onHistorySave(entry);
  return completedRun;
}

async function runPendingRevisionPass(
  currentRun: PipelineRun,
  ctx: PipelineContext,
  activeStyle: StyleProfile | undefined
): Promise<{ ok: true; run: PipelineRun } | { ok: false; run: PipelineRun }> {
  let run = currentRun;
  if (!run.pendingRevision) {
    return { ok: true, run };
  }

  for (const agentId of [...run.pendingRevision.remainingAgents]) {
    const activePending = run.pendingRevision;
    if (!activePending) break;
    if (run.steps[agentId].status === 'skipped') {
      const remaining = activePending.remainingAgents.filter((id) => id !== agentId);
      run = {
        ...run,
        pendingRevision: {
          ...activePending,
          remainingAgents: remaining,
        },
      };
      ctx.onRunUpdate(run);
      continue;
    }

    const feedback = buildRevisionFeedbackForAgent(activePending, agentId);
    const rerunRes = await executeSingleStep(agentId, run, ctx, activeStyle, feedback);
    if (!rerunRes.ok) {
      return { ok: false, run: rerunRes.run };
    }
    run = rerunRes.run;
    if (agentId === 'scriptwriter') {
      const qaRes = await runScriptQaCheck(run, ctx, activeStyle);
      if (!qaRes.ok) return { ok: false, run: qaRes.run };
      run = qaRes.run;
    }
    const pendingAfter = run.pendingRevision;
    run = {
      ...run,
      pendingRevision: pendingAfter
        ? {
            ...pendingAfter,
            remainingAgents: pendingAfter.remainingAgents.filter((id) => id !== agentId),
          }
        : undefined,
    };
    ctx.onRunUpdate(run);
  }

  // Jalankan ulang Compliance setelah seluruh agent terdampak selesai (kecuali jika di-skip).
  // Visual/Packaging yang dilewati membuat Kepatuhan otomatis dilewati beralasan.
  const autoSkippedRevision = markComplianceAutoSkipped(run, ctx);
  if (autoSkippedRevision) {
    return { ok: true, run: autoSkippedRevision };
  }
  if (run.steps.compliance.status !== 'done' && run.steps.compliance.status !== 'skipped') {
    const compRes = await executeSingleStep('compliance', run, ctx, activeStyle);
    if (!compRes.ok) {
      return { ok: false, run: compRes.run };
    }
    const compOut = compRes.result.output as ComplianceOutput;
    run = {
      ...compRes.run,
      pendingRevision: undefined,
      complianceRounds: [...compRes.run.complianceRounds, toNormalizedComplianceVerdict(compOut)],
    };
    ctx.onRunUpdate(run);
  } else {
    run = {
      ...run,
      pendingRevision: undefined,
    };
    ctx.onRunUpdate(run);
  }

  return { ok: true, run };
}

export const COMPLIANCE_AUTO_SKIP_PREFIX = 'Otomatis dilewati:';

/**
 * Kepatuhan tidak bisa memeriksa paket yang belum ada: bila Visual dan/atau
 * Packaging dilewati user, Kepatuhan otomatis dilewati dengan alasan
 * tercatat (bukan gagal buntu, bukan pass). Run lanjut ke Orkestrator dan
 * berakhir blocked apa adanya.
 */
export function complianceAutoSkipReason(run: PipelineRun): string | null {
  const skipped: string[] = [];
  if (run.steps.visual.status === 'skipped') skipped.push('Sutradara & Editor AI (visual)');
  if (run.steps.packaging.status === 'skipped') skipped.push('Packaging');
  if (skipped.length === 0) return null;
  return `${COMPLIANCE_AUTO_SKIP_PREFIX} langkah ${skipped.join(' dan ')} dilewati, jadi Kepatuhan tidak dapat memeriksa paket yang belum lengkap. Run berakhir blocked, bukan ready/completed. Jalankan ulang langkah yang dilewati untuk melanjutkan.`;
}

function markComplianceAutoSkipped(
  run: PipelineRun,
  ctx: PipelineContext
): PipelineRun | null {
  const reason = complianceAutoSkipReason(run);
  if (!reason || run.steps.compliance.status === 'skipped') return null;
  const next: PipelineRun = {
    ...run,
    pendingRevision: undefined,
    steps: {
      ...run.steps,
      compliance: { status: 'skipped', error: reason },
    },
  };
  ctx.onRunUpdate(next);
  return next;
}

async function continueDeterministicPipeline(
  initialRun: PipelineRun,
  ctx: PipelineContext
): Promise<PipelineRun> {
  if (activePipelineLock) {
    throw new Error('Masih ada satu proses pipeline yang sedang berjalan.');
  }

  activePipelineLock = true;
  try {
    let run = structuredClone(initialRun);
    const activeStyle = resolveActiveStyleProfile(run.input, ctx.profile, ctx.styleProfiles, ctx);

    const coreSequence: PipelineStepId[] = [
      'researcher',
      'scriptwriter',
      'visual',
      'packaging',
      'compliance',
    ];

    // 1. Jika sedang melanjutkan putaran revisi yang terputus/jeda, selesaikan dulu dengan RevisionFeedback tersimpan
    if (run.pendingRevision) {
      const pendingOutcome = await runPendingRevisionPass(run, ctx, activeStyle);
      if (!pendingOutcome.ok) {
        return pendingOutcome.run;
      }
      run = pendingOutcome.run;
    } else {
      // Jalankan langkah inti berurutan yang belum done/skipped
      for (const stepId of coreSequence) {
        const state = run.steps[stepId];
        if (state.status === 'done' || state.status === 'skipped') {
          continue;
        }
        if (stepId === 'compliance') {
          const autoSkipped = markComplianceAutoSkipped(run, ctx);
          if (autoSkipped) {
            run = autoSkipped;
            continue;
          }
        }

        const outcome = await executeSingleStep(stepId, run, ctx, activeStyle);
        if (!outcome.ok) {
          return outcome.run;
        }
        run = outcome.run;

        if (stepId === 'scriptwriter') {
          const qaRes = await runScriptQaCheck(run, ctx, activeStyle);
          if (!qaRes.ok) {
            return qaRes.run;
          }
          run = qaRes.run;
        }

        if (stepId === 'compliance') {
          const compOut = outcome.result.output as ComplianceOutput;
          run = {
            ...run,
            complianceRounds: [...run.complianceRounds, toNormalizedComplianceVerdict(compOut)],
          };
          ctx.onRunUpdate(run);
        }
      }
    }

    // 2. Putaran revisi Kepatuhan (maksimal 2 putaran)
    while (run.steps.compliance.status === 'done' && run.round < MAX_REVISION_ROUNDS) {
      const latestVerdict = run.complianceRounds[run.complianceRounds.length - 1];
      if (!latestVerdict || latestVerdict.verdict === 'pass') {
        break;
      }

      const nextRound = (run.round + 1) as 1 | 2;
      const directlyFlagged = Array.from(
        new Set(latestVerdict.issues.map((i) => i.relatedAgent))
      ) as RevisableAgentId[];

      // Jika model memberi revise/reject namun issues kosong, default ke scriptwriter agar tidak loop kosong
      const targetSeed: RevisableAgentId[] =
        directlyFlagged.length > 0 ? directlyFlagged : ['scriptwriter'];
      const toRerun = getDownstream(targetSeed);

      // Simpan output sebelumnya & reset SELURUH langkah terdampak + compliance + orchestrator ke idle (F-14)
      const previousOutputs: Partial<Record<RevisableAgentId, unknown>> = {};
      const updatedSteps = { ...run.steps };
      for (const agentId of toRerun) {
        previousOutputs[agentId] = compactPreviousOutputForRevision(
          run.steps[agentId].result?.output
        );
        if (updatedSteps[agentId].status !== 'skipped') {
          updatedSteps[agentId] = makeIdleStep();
        }
      }
      updatedSteps.compliance = makeIdleStep();
      updatedSteps.orchestrator = makeIdleStep();

      run = {
        ...run,
        round: nextRound,
        pendingRevision: {
          round: nextRound,
          remainingAgents: toRerun,
          issues: latestVerdict.issues.slice(0, 30),
          previousOutputs,
        },
        steps: updatedSteps,
      };
      ctx.onRunUpdate(run);

      const revisionOutcome = await runPendingRevisionPass(run, ctx, activeStyle);
      if (!revisionOutcome.ok) {
        return revisionOutcome.run;
      }
      run = revisionOutcome.run;
    }

    // 3. Orkestrator selalu berjalan di paling akhir sebagai ringkasan QC
    if (run.steps.orchestrator.status !== 'done' && run.steps.orchestrator.status !== 'skipped') {
      const orchOutcome = await executeSingleStep('orchestrator', run, ctx, activeStyle);
      if (!orchOutcome.ok) {
        return orchOutcome.run;
      }
      run = orchOutcome.run;
    }

    return finalizeRun(run, ctx, activeStyle);
  } finally {
    activePipelineLock = false;
  }
}

export function getInvalidatedDownstreamSteps(stepId: PipelineStepId): PipelineStepId[] {
  switch (stepId) {
    case 'researcher':
      return ['scriptwriter', 'visual', 'packaging', 'compliance', 'orchestrator'];
    case 'scriptwriter':
      return ['visual', 'packaging', 'compliance', 'orchestrator'];
    case 'visual':
    case 'packaging':
      return ['compliance', 'orchestrator'];
    case 'compliance':
      return ['orchestrator'];
    case 'orchestrator':
      return [];
  }
}

export function runPipeline(input: RunInput, ctx: PipelineContext): Promise<PipelineRun> {
  if (activePipelineLock) {
    return Promise.reject(new Error('Masih ada satu proses pipeline yang sedang berjalan.'));
  }
  const initial = createInitialRun(
    input.profileLabel || !ctx.profileLabel
      ? input
      : { ...input, profileLabel: ctx.profileLabel }
  );
  ctx.onRunUpdate(initial);
  return continueDeterministicPipeline(initial, ctx);
}

export function resumeRun(run: PipelineRun, ctx: PipelineContext): Promise<PipelineRun> {
  if (activePipelineLock) {
    return Promise.reject(new Error('Masih ada satu proses pipeline yang sedang berjalan.'));
  }
  return continueDeterministicPipeline(run, ctx);
}

export function retryStep(
  run: PipelineRun,
  stepId: PipelineStepId,
  ctx: PipelineContext
): Promise<PipelineRun> {
  if (activePipelineLock) {
    return Promise.reject(new Error('Masih ada satu proses pipeline yang sedang berjalan.'));
  }

  const downstream = getInvalidatedDownstreamSteps(stepId);
  const updatedSteps = {
    ...run.steps,
    [stepId]: {
      ...run.steps[stepId],
      status: 'idle' as const,
      error: undefined,
    },
  };
  for (const depId of downstream) {
    const dep = updatedSteps[depId];
    // Kepatuhan yang otomatis dilewati karena Visual/Packaging di-skip harus
    // hidup lagi saat langkah itu dijalankan ulang; skip manual user tetap.
    const autoSkippedCompliance =
      depId === 'compliance' &&
      dep.status === 'skipped' &&
      (dep.error ?? '').startsWith(COMPLIANCE_AUTO_SKIP_PREFIX);
    if (dep.status !== 'skipped' || autoSkippedCompliance) {
      updatedSteps[depId] = makeIdleStep();
    }
  }

  let updatedPendingRevision = run.pendingRevision;
  if (
    updatedPendingRevision &&
    (stepId === 'scriptwriter' || stepId === 'visual' || stepId === 'packaging')
  ) {
    const affected = getDownstream([stepId]);
    const combined = Array.from(
      new Set([...affected, ...updatedPendingRevision.remainingAgents])
    ) as RevisableAgentId[];
    const ordered: RevisableAgentId[] = ['scriptwriter', 'visual', 'packaging'].filter((id) =>
      combined.includes(id as RevisableAgentId)
    ) as RevisableAgentId[];
    updatedPendingRevision = {
      ...updatedPendingRevision,
      remainingAgents: ordered,
    };
  }

  const resetRun: PipelineRun = {
    ...run,
    status: 'running',
    pendingRevision: updatedPendingRevision,
    steps: updatedSteps,
  };
  ctx.onRunUpdate(resetRun);
  return continueDeterministicPipeline(resetRun, ctx);
}

export function skipStep(
  run: PipelineRun,
  stepId: PipelineStepId,
  ctx: PipelineContext
): Promise<PipelineRun> {
  if (activePipelineLock) {
    return Promise.reject(new Error('Masih ada satu proses pipeline yang sedang berjalan.'));
  }
  if (stepId === 'scriptwriter' || stepId === 'compliance') {
    return Promise.reject(new Error('Langkah Penulis Naskah dan Kepatuhan (Compliance) tidak dapat dilewati.'));
  }

  const updatedPendingRevision = run.pendingRevision
    ? {
        ...run.pendingRevision,
        remainingAgents: run.pendingRevision.remainingAgents.filter((id) => id !== stepId),
      }
    : undefined;

  // Melewati Visual/Packaging membatalkan verdict Kepatuhan/Orkestrator lama
  // agar tidak menyamar berlaku untuk paket yang kini tidak lengkap.
  const nextSteps = { ...run.steps };
  if (stepId === 'visual' || stepId === 'packaging') {
    if (nextSteps.compliance.status === 'done') nextSteps.compliance = makeIdleStep();
    if (nextSteps.orchestrator.status === 'done') nextSteps.orchestrator = makeIdleStep();
  }
  const skippedRun: PipelineRun = {
    ...run,
    status: 'running',
    pendingRevision: updatedPendingRevision,
    steps: {
      ...nextSteps,
      [stepId]: {
        status: 'skipped',
        error: `Langkah ${stepId} dilewati oleh pengguna; run tidak boleh ready/completed.`,
      },
    },
  };
  ctx.onRunUpdate(skippedRun);
  return continueDeterministicPipeline(skippedRun, ctx);
}

export function extractOrchestratorSummary(run: PipelineRun): OrchestratorOutput | undefined {
  return run.steps.orchestrator.result?.output as OrchestratorOutput | undefined;
}
