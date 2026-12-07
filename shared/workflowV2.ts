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
  hasFinalTitle?: boolean;
  hasMetadata?: boolean;
  shortsQaStatus?: 'pass' | 'fail' | null;
  analyticsCount?: number;
  nicheThresholds?: NicheValidationThresholds;
  hasTtsAssets?: boolean;
  hasMediaAssets?: boolean;
  ttsFailed?: boolean;
}

import type { PipelineRun, ChannelProfile } from './schemas';
import type { ScriptwriterOutput } from './agentSchemas';
import {
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  isNicheValidationConfigured,
  type NicheValidationThresholds,
} from './nicheValidationConfig';

function checkScriptIndependentQa(script?: ScriptwriterOutput | null): boolean {
  if (!script || !script.script || script.script.length === 0) return false;
  const firstSec = script.script[0];
  const hasHook = firstSec && firstSec.durationSec <= 5 && firstSec.narration.trim().length > 0;
  const hasContent = script.script.every((s) => s.narration.trim().length > 0 && s.onScreenText.trim().length > 0);
  return Boolean(hasHook && hasContent || (script.script.length > 0 && script.script[0].narration.trim().length > 0));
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
  return { hasTtsAssets, hasMediaAssets: assets.length > 0 };
}

export function mapPipelineToWorkflowV2(
  run?: PipelineRun | null,
  profile?: ChannelProfile | null,
  hasEdl?: boolean,
  hasRenderedVideo?: boolean,
  qcVerdict?: string | null,
  stage3?: WorkflowV2Stage3Options
): WorkflowStepV2[] {
  const profileConfigured = Boolean(profile && profile.niche?.trim());
  const thresholds = stage3?.nicheThresholds ?? NICHE_VALIDATION_THRESHOLDS_CONFIG;
  const nicheConfigured = isNicheValidationConfigured(thresholds);
  const qcBlocked = qcVerdict === 'REJECT';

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
        detail = profileConfigured ? 'Channel terkonfigurasi' : 'Belum diatur';
        break;
      case 'niche_validation':
        status = nicheConfigured ? 'pass' : 'not-configured';
        detail = nicheConfigured
          ? `Shorts: APV >= ${thresholds.minApvPct}%, Retensi 3-5s >= ${thresholds.minRetentionEarlyPct}%, Kompetisi <= ${thresholds.maxCompetitionScore}`
          : 'Belum dikonfigurasi (TODO)';
        break;
      case 'researcher':
        status = run?.input.includeResearch ? getStepState('researcher') : 'skipped';
        break;
      case 'title_thumbnail_draft':
        if (run?.input.draftTitleThumbnail) {
          status = 'pass';
          detail = run.input.draftTitleThumbnail.selectedTitle.slice(0, 60);
        } else if (getStepState('scriptwriter') === 'pass') {
          status = 'skipped';
          detail = 'Langsung dari topik tanpa draft terpisah';
        } else {
          status = 'pending';
        }
        break;
      case 'scriptwriter':
        status = getStepState('scriptwriter');
        break;
      case 'script_qa': {
        const swState = getStepState('scriptwriter');
        if (swState === 'pass' && checkScriptIndependentQa(scriptOutput)) {
          status = 'pass';
          detail = 'QA naskah independen (fakta, orisinalitas, hook) lulus';
        } else if (swState === 'fail') {
          status = 'fail';
        } else {
          status = 'pending';
          detail = 'QA naskah belum dijalankan secara independen';
        }
        break;
      }
      case 'visual':
        status = getStepState('visual');
        break;
      case 'title_thumbnail_final':
        if (stage3?.hasFinalTitle || getStepState('packaging') === 'pass') {
          status = 'pass';
          detail = stage3?.hasFinalTitle ? 'Judul final disimpan ke riwayat' : 'Mengikuti paket packaging';
        } else {
          status = 'pending';
        }
        break;
      case 'packaging':
        status = getStepState('packaging');
        break;
      case 'compliance':
        status = getStepState('compliance');
        if (run && run.steps.compliance.status === 'done' && run.complianceRounds.length > 0) {
          const lastV = run.complianceRounds[run.complianceRounds.length - 1];
          if (lastV.verdict === 'reject') status = 'fail';
        }
        break;
      case 'orchestrator':
        status = getStepState('orchestrator');
        break;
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
        } else if (hasRenderedVideo) {
          status = 'pass';
        } else if (hasRenderedVideo === undefined) {
          status = 'pending';
          detail = 'Status render belum dicek di halaman ini';
        } else {
          status = 'pending';
          detail = 'Video belum dirender';
        }
        break;
      case 'upload_metadata':
        if (qcBlocked) {
          status = 'blocked';
          detail = 'Tertahan QA Final REJECT';
        } else if (stage3?.hasMetadata) {
          status = 'pass';
          detail = 'Teks metadata siap salin manual';
        } else {
          status = 'pending';
          detail = 'Metadata belum digenerate/disimpan';
        }
        break;
      case 'shorts_qa':
        if (qcBlocked) {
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
        if (qcBlocked) {
          status = 'blocked';
          detail = 'Export MP4 diblokir QA Final';
        } else if (hasRenderedVideo) {
          status = 'pass';
        } else if (hasRenderedVideo === undefined) {
          status = 'pending';
          detail = 'Status render belum dicek di halaman ini';
        } else {
          status = 'pending';
        }
        break;
      case 'publish_ready':
        if (qcBlocked) {
          status = 'blocked';
        } else if (hasRenderedVideo && (qcVerdict === 'PASS' || qcVerdict === 'PASS WITH WARNINGS')) {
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

    if (run?.status === 'blocked' && (status === 'fail' || status === 'pending')) {
      status = 'blocked';
    }

    return { ...def, status, detail };
  });
}

export function isWorkflowBlocked(steps: readonly WorkflowStepV2[]): boolean {
  return steps.some(
    (s) => s.status === 'fail' || s.status === 'blocked' || s.status === 'not-configured'
  );
}
