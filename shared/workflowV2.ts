export type WorkflowStepStatusV2 =
  | 'pending'
  | 'running'
  | 'pass'
  | 'fail'
  | 'blocked'
  | 'skipped'
  | 'not-configured';

export interface WorkflowStepV2 {
  id: string;
  name: string;
  module: string;
  status: WorkflowStepStatusV2;
  detail?: string;
}

export const WORKFLOW_V2_STEPS_DEFINITION: Omit<WorkflowStepV2, 'status' | 'detail'>[] = [
  { id: 'setup_channel', name: 'Pengaturan Channel', module: 'SetupChannel' },
  { id: 'niche_validation', name: 'Validasi Niche', module: 'NicheValidation' },
  { id: 'researcher', name: 'Riset Topik', module: 'Researcher' },
  { id: 'title_thumbnail_draft', name: 'Draft Judul & Thumbnail', module: 'TitleThumbnailDraft' },
  { id: 'scriptwriter', name: 'Penulis Naskah', module: 'Scriptwriter' },
  { id: 'script_qa', name: 'Gerbang QA Naskah', module: 'ScriptQa' },
  { id: 'visual', name: 'Pengarah Visual', module: 'Visual' },
  { id: 'title_thumbnail_final', name: 'Final Judul & Thumbnail', module: 'TitleThumbnailFinal' },
  { id: 'packaging', name: 'Pengemas Judul & Hook', module: 'Packaging' },
  { id: 'compliance', name: 'Gerbang QA Kepatuhan', module: 'Compliance' },
  { id: 'orchestrator', name: 'Orkestrator Paket', module: 'Orchestrator' },
  { id: 'rakit_video', name: 'Rakit Video & Timeline', module: 'RakitVideo' },
  { id: 'tts_generation', name: 'Pembuatan Narasi TTS', module: 'TtsGenerator' },
  { id: 'render_qc', name: 'Render & QA Final', module: 'RenderQc' },
  { id: 'upload_metadata', name: 'Metadata Upload (Teks)', module: 'UploadMetadata' },
  { id: 'shorts_qa', name: 'Shorts QA Stub', module: 'ShortsQa' },
  { id: 'export_center', name: 'Export Center & Paket Akhir', module: 'ExportCenter' },
  { id: 'publish_ready', name: 'Siap Publikasi', module: 'PublishReady' },
  { id: 'analytics_loop', name: 'Loop Analitik JSON', module: 'AnalyticsLoop' },
];

export interface WorkflowV2Stage3Options {
  /**
   * Bukti profil channel benar-benar tersimpan (state.profileConfigured).
   * Profil bawaan/preset memang sudah terisi, jadi tanpa flag ini langkah
   * setup tidak boleh pass.
   */
  profileConfigured?: boolean;
  hasFinalTitle?: boolean;
  hasMetadata?: boolean;
  hasMetadataReviewed?: boolean;
  shortsQaStatus?: 'pass' | 'fail' | null;
  analyticsCount?: number;
  nicheThresholds?: NicheValidationThresholds;
  nicheValidationStatus?: 'pass' | 'fail' | 'pending' | null;
  nicheValidationDetail?: string;
  /** Alasan export final terblokir (dari evaluateExportGate) bila render sudah ada. */
  exportBlockers?: readonly string[];
  isShortsTarget?: boolean;
  hasTtsAssets?: boolean;
  hasMediaAssets?: boolean;
  ttsFailed?: boolean;
}

import { ChannelProfileSchema, type PipelineRun, type ChannelProfile } from './schemas';
import {
  hookMaxSecForPlatform,
  isShortFormPlatform,
  scriptTotalDurationViolation,
  type OrchestratorOutput,
  type ScriptwriterOutput,
} from './agentSchemas';
import {
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  isNicheValidationConfigured,
  type NicheValidationThresholds,
} from './nicheValidationConfig';

function checkScriptIndependentQa(
  script?: ScriptwriterOutput | null,
  targetPlatform?: string | null
): boolean {
  if (!script || !script.script || script.script.length === 0) return false;
  const firstSec = script.script[0];
  const hasHook =
    firstSec &&
    firstSec.durationSec <= hookMaxSecForPlatform(targetPlatform) &&
    firstSec.narration.trim().length > 0;
  const hasContent = script.script.every((s) => s.narration.trim().length > 0 && s.onScreenText.trim().length > 0);
  const totalOk = scriptTotalDurationViolation(script.script, targetPlatform) === null;
  return Boolean(hasHook && hasContent && totalOk);
}

/**
 * Turunan kehadiran aset dari sumber yang sama dengan daftar aset di UI
 * (aset IndexedDB untuk project EDL ini).
 * - hasTtsAssets: ada klip voice di EDL yang tertaut (assetId) ke aset audio
 *   yang benar-benar tersimpan di IndexedDB.
 * - hasMediaAssets: ada aset media apa pun yang tersimpan di IndexedDB
 *   untuk project ini (sumber yang sama dengan hitungan "N aset tersimpan").
 */
export interface WorkflowAssetPresence {
  hasTtsAssets: boolean;
  hasMediaAssets: boolean;
}

export function deriveWorkflowAssetPresence(
  edl: { clips?: readonly { track?: string; assetId?: string | null }[] } | null | undefined,
  assets: readonly { id: string; kind?: string }[]
): WorkflowAssetPresence {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const voiceClips = edl?.clips?.filter((c) => c.track === 'voice') ?? [];
  const hasTtsAssets = voiceClips.some((clip) => {
    if (!clip.assetId) return false;
    const asset = byId.get(clip.assetId);
    return Boolean(asset && asset.kind === 'audio');
  });
  return {
    hasTtsAssets,
    hasMediaAssets: assets.some((a) => a.kind === 'video' || a.kind === 'image'),
  };
}

export function mapPipelineToWorkflowV2(
  run?: PipelineRun | null,
  profile?: ChannelProfile | null,
  hasEdl?: boolean,
  hasRenderedVideo?: boolean,
  qcVerdict?: string | null,
  stage3?: WorkflowV2Stage3Options
): WorkflowStepV2[] {
  const profileSaved = stage3?.profileConfigured === true;
  const profileValid = Boolean(
    profile &&
      ChannelProfileSchema.safeParse(profile).success &&
      profile.niche.trim() &&
      (profile.niche !== 'Lainnya' || profile.customNiche?.trim())
  );
  const profileConfigured = profileSaved && profileValid;
  const thresholds = stage3?.nicheThresholds ?? NICHE_VALIDATION_THRESHOLDS_CONFIG;
  const nicheConfigured = isNicheValidationConfigured(thresholds);
  const qcBlocked = qcVerdict === 'REJECT';
  const qcPassed = qcVerdict === 'PASS' || qcVerdict === 'PASS WITH WARNINGS';
  const shortsBlocked = stage3?.isShortsTarget !== false && stage3?.shortsQaStatus === 'fail';
  const exportGateBlocked = Boolean(stage3?.exportBlockers && stage3.exportBlockers.length > 0);

  const getStepState = (stepId: string): WorkflowStepStatusV2 => {
    if (!run) return 'pending';
    const st = run.steps[stepId as keyof typeof run.steps];
    if (!st) return 'pending';
    if (st.status === 'done') return 'pass';
    if (st.status === 'failed') return 'fail';
    if (st.status === 'skipped') return 'skipped';
    if (st.status === 'running') return 'running';
    return 'pending';
  };

  const scriptOutput = run?.steps.scriptwriter?.result?.output as ScriptwriterOutput | undefined;

  return WORKFLOW_V2_STEPS_DEFINITION.map((def) => {
    let status: WorkflowStepStatusV2 = 'pending';
    let detail: string | undefined = undefined;

    switch (def.id) {
      case 'setup_channel':
        status = profileConfigured ? 'pass' : 'not-configured';
        detail = profileConfigured
          ? 'Profil channel tersimpan & terkonfigurasi'
          : profileSaved
            ? 'Profil tersimpan belum lengkap/valid — lengkapi di Setup Channel'
            : 'Profil belum disimpan — simpan di Setup Channel dulu';
        break;
      case 'niche_validation':
        if (!nicheConfigured) {
          status = 'not-configured';
          detail = 'Belum dikonfigurasi (TODO)';
        } else if (stage3?.nicheValidationStatus === 'pass') {
          // Skor kompetisi kini dihitung aplikasi sebagai proxy dari data
          // analitik tercatat (computeCompetitionScore), jadi klaim pass
          // dari evaluateNicheValidation sudah berdasar tiga ambang.
          status = 'pass';
          detail = stage3.nicheValidationDetail ?? 'Validasi niche lulus ambang (APV, retensi 3-5s, skor kompetisi).';
        } else if (stage3?.nicheValidationStatus === 'fail') {
          status = 'fail';
          detail = stage3.nicheValidationDetail ?? 'Data validasi belum lulus ambang niche';
        } else {
          status = 'pending';
          detail =
            stage3?.nicheValidationDetail ??
            `Ambang Shorts terisi (APV >= ${thresholds.minApvPct}%, Retensi 3-5s >= ${thresholds.minRetentionEarlyPct}%, Kompetisi <= ${thresholds.maxCompetitionScore}); belum ada data validasi — belum bisa diklaim lulus`;
        }
        break;
      case 'researcher': {
        const researcherState = getStepState('researcher');
        if (researcherState !== 'pending') {
          status = researcherState;
          if (status === 'skipped') {
            detail = run?.steps.researcher.error ?? 'Langkah Periset dilewati';
          }
        } else {
          status = run?.input.includeResearch ? 'pending' : 'skipped';
          if (status === 'skipped') detail = 'Periset tidak disertakan pada run ini';
        }
        break;
      }
      case 'title_thumbnail_draft':
        if (run?.input.draftTitleThumbnail) {
          status = 'pass';
          detail = run.input.draftTitleThumbnail.selectedTitle.slice(0, 60);
        } else if (getStepState('scriptwriter') === 'pass') {
          status = 'skipped';
          detail = 'Langsung dari topik tanpa draft terpisah';
        } else if (getStepState('scriptwriter') === 'skipped') {
          status = 'skipped';
          detail = 'Penulis dilewati; draft judul/thumbnail tidak dibuat';
        } else {
          status = 'pending';
        }
        break;
      case 'scriptwriter':
        status = getStepState('scriptwriter');
        break;
      case 'script_qa': {
        const swState = getStepState('scriptwriter');
        const hookMax = hookMaxSecForPlatform(run?.input.targetPlatform);
        if (swState === 'pass' && checkScriptIndependentQa(scriptOutput, run?.input.targetPlatform)) {
          status = 'pass';
          detail = `QA struktur naskah lulus (hook <=${hookMax} detik${isShortFormPlatform(run?.input.targetPlatform) ? ', total <=60 detik' : ''}, narasi & teks layar lengkap); fakta/orisinalitas dinilai gerbang kepatuhan`;
        } else if (swState === 'pass') {
          status = 'fail';
          detail = `QA struktur naskah gagal (hook >${hookMax} detik${isShortFormPlatform(run?.input.targetPlatform) ? ', total >60 detik,' : ''} atau narasi/teks layar kosong)`;
        } else if (swState === 'fail') {
          status = 'fail';
        } else if (swState === 'skipped') {
          status = 'skipped';
          detail = 'Penulis dilewati; QA naskah tidak dijalankan';
        } else {
          status = 'pending';
          detail = 'QA naskah belum dijalankan secara independen';
        }
        break;
      }
      case 'visual':
        status = getStepState('visual');
        if (status === 'skipped') {
          detail = run?.steps.visual.error ?? 'Langkah visual dilewati pengguna';
        }
        break;
      case 'title_thumbnail_final':
        // Pass HANYA dengan bukti judul+thumbnail final tersimpan
        // (hasFinalTitle dari marker riwayat). Packaging selesai saja
        // bukan bukti final ditetapkan.
        if (stage3?.hasFinalTitle) {
          status = 'pass';
          detail = 'Judul+thumbnail final tersimpan sebagai bukti di riwayat';
        } else if (getStepState('packaging') === 'skipped') {
          status = 'skipped';
          detail = 'Packaging dilewati pengguna — judul final belum ada';
        } else if (getStepState('packaging') === 'fail') {
          status = 'fail';
          detail = 'Packaging gagal — judul final belum ada';
        } else if (getStepState('packaging') === 'pass') {
          status = 'pending';
          detail = 'Packaging selesai, judul+thumbnail final belum ditetapkan/disimpan';
        } else {
          status = 'pending';
          detail = 'Judul+thumbnail final belum ada';
        }
        break;
      case 'packaging':
        status = getStepState('packaging');
        if (status === 'skipped') {
          detail = run?.steps.packaging.error ?? 'Langkah packaging dilewati pengguna';
        }
        break;
      case 'compliance': {
        status = getStepState('compliance');
        if (status === 'skipped') {
          detail = run?.steps.compliance.error ?? 'Kepatuhan dilewati — belum diperiksa';
        } else if (run && run.steps.compliance.status === 'done') {
          // Pass hanya bila verdict terakhir benar-benar pass. Revise
          // berarti perlu revisi (belum lulus), reject gagal, dan done
          // tanpa verdict bukan bukti lulus.
          const rounds = run.complianceRounds ?? [];
          const lastRoundVerdict = rounds[rounds.length - 1]?.verdict;
          const outputVerdict = (
            run.steps.compliance.result?.output as
              | { verdict?: string }
              | undefined
          )?.verdict;
          const verdict = lastRoundVerdict ?? outputVerdict;
          if (verdict === 'pass' && outputVerdict !== 'revise' && outputVerdict !== 'reject') {
            status = 'pass';
            detail = 'Verdict Kepatuhan: pass';
          } else if (verdict === 'revise' || outputVerdict === 'revise') {
            status = 'fail';
            detail = 'Verdict Kepatuhan: revise — perlu revisi, belum lulus';
          } else if (verdict === 'reject' || outputVerdict === 'reject') {
            status = 'fail';
            detail = 'Verdict Kepatuhan: reject — tidak lulus';
          } else {
            status = 'pending';
            detail = 'Kepatuhan selesai tanpa verdict tercatat — belum bisa diklaim lulus';
          }
        }
        break;
      }
      case 'orchestrator': {
        status = getStepState('orchestrator');
        const orch = run?.steps.orchestrator?.result?.output as OrchestratorOutput | undefined;
        if (orch?.decision === 'blocked') {
          status = 'blocked';
          detail =
            orch.blockers && orch.blockers.length > 0
              ? `Keputusan Orkestrator: blocked — ${orch.blockers.join('; ')}`
              : 'Keputusan Orkestrator: blocked';
        } else if (orch?.decision === 'ready' && status === 'pass') {
          detail = 'Keputusan Orkestrator: ready';
        } else if (status === 'pass') {
          status = 'pending';
          detail = 'Orkestrator selesai tanpa keputusan ready tercatat — belum bisa diklaim lulus';
        } else if (status === 'skipped') {
          detail = run?.steps.orchestrator.error ?? 'Orkestrator dilewati';
        }
        break;
      }
      case 'rakit_video':
        if (!hasEdl) {
          status = 'pending';
          detail = 'EDL belum dibuat';
        } else if (stage3?.hasMediaAssets === undefined) {
          // Kehadiran aset tidak diketahui (halaman belum memeriksa IndexedDB):
          // JANGAN pernah Pass dari EDL saja.
          status = 'pending';
          detail = 'Aset media belum terverifikasi';
        } else if (stage3.hasMediaAssets) {
          status = 'pass';
          detail = 'Aset media terverifikasi di IndexedDB';
        } else {
          status = 'pending';
          detail = 'Aset media belum tersedia (0 aset)';
        }
        break;
      case 'tts_generation':
        if (stage3?.ttsFailed) {
          status = 'fail';
          detail = 'Pembuatan TTS gagal';
        } else if (stage3?.hasTtsAssets) {
          status = 'pass';
          detail = 'Aset audio TTS / placeholder terverifikasi';
        } else {
          status = 'pending';
          detail = 'Aset audio TTS belum dibuat';
        }
        break;
      case 'render_qc':
        if (qcBlocked) {
          status = 'fail';
          detail = 'Diblokir QA Final (REJECT)';
        } else if (hasRenderedVideo && qcPassed) {
          status = 'pass';
        } else if (hasRenderedVideo === undefined) {
          status = 'pending';
          detail = 'Status render belum dicek di halaman ini';
        } else if (hasRenderedVideo) {
          status = 'pending';
          detail = 'Video sudah dirender, verdict QC belum lulus';
        } else {
          status = 'pending';
          detail = 'Video belum dirender';
        }
        break;
      case 'upload_metadata':
        if (qcBlocked) {
          status = 'blocked';
          detail = 'Tertahan QA Final REJECT';
        } else if (stage3?.hasMetadataReviewed) {
          status = 'pass';
          detail = 'Metadata sudah ditinjau/disalin manual';
        } else if (stage3?.hasMetadata) {
          status = 'pending';
          detail = 'Metadata sudah dihasilkan, belum ditinjau/disalin';
        } else {
          status = 'pending';
          detail = 'Metadata belum digenerate/disimpan';
        }
        break;
      case 'shorts_qa':
        if (stage3?.isShortsTarget === false) {
          status = 'skipped';
          detail = 'Bukan target Shorts';
        } else if (qcBlocked) {
          status = 'blocked';
        } else if (stage3?.shortsQaStatus === 'pass') {
          status = 'pass';
        } else if (stage3?.shortsQaStatus === 'fail') {
          status = 'fail';
          detail = 'Gagal salah satu cek Shorts QA';
        } else {
          status = 'pending';
        }
        break;
      case 'export_center':
        if (qcBlocked || shortsBlocked || exportGateBlocked) {
          status = 'blocked';
          detail = qcBlocked
            ? 'Export MP4 final diblokir QA Final'
            : shortsBlocked
              ? 'Export final diblokir Shorts QA gagal'
              : `Export final diblokir: ${stage3?.exportBlockers?.[0]}`;
        } else if (hasRenderedVideo && qcPassed) {
          status = 'pass';
        } else if (hasRenderedVideo === undefined) {
          status = 'pending';
          detail = 'Status render belum dicek di halaman ini';
        } else {
          status = 'pending';
        }
        break;
      case 'publish_ready':
        if (qcBlocked || shortsBlocked || exportGateBlocked) {
          status = 'blocked';
          detail = qcBlocked
            ? 'Diblokir QA Final REJECT'
            : shortsBlocked
              ? 'Diblokir Shorts QA gagal'
              : `Diblokir export final: ${stage3?.exportBlockers?.[0]}`;
        } else if (hasRenderedVideo && qcPassed) {
          status = 'pass';
        } else {
          status = 'pending';
          if (hasRenderedVideo === undefined) {
            detail = 'Status render belum dicek di halaman ini';
          }
        }
        break;
      case 'analytics_loop': {
        const count = stage3?.analyticsCount ?? 0;
        if (count > 0) {
          status = 'pass';
          detail = `${count} video dicatat (mode catat saja)`;
        } else {
          status = 'pending';
          detail = 'Opsional — mode catat saja';
        }
        break;
      }
    }

    // Run blocked: langkah yang belum jalan tampil Blocked, tetapi
    // Fail/Skipped/Pass yang sudah terjadi tampil apa adanya.
    if (run?.status === 'blocked' && (status === 'pending' || status === 'running')) {
      status = 'blocked';
    }

    return { ...def, status, detail };
  });
}

export function isWorkflowBlocked(steps: readonly WorkflowStepV2[]): boolean {
  return steps.some(
    (s) =>
      s.status === 'fail' ||
      s.status === 'blocked' ||
      s.status === 'not-configured' ||
      // Validasi niche pending = belum bisa diklaim lulus, jadi memblokir klaim workflow lulus.
      (s.id === 'niche_validation' && s.status === 'pending')
  );
}

/** Jumlah langkah yang benar-benar Pass (skipped/blocked tidak dihitung). */
export function workflowV2PassCount(steps: readonly WorkflowStepV2[]): number {
  return steps.filter((s) => s.status === 'pass').length;
}

/** 19/19 hanya bila SEMUA langkah benar-benar Pass. */
export function isWorkflowV2FullyPassed(
  steps: readonly WorkflowStepV2[]
): boolean {
  return steps.length > 0 && steps.every((s) => s.status === 'pass');
}
