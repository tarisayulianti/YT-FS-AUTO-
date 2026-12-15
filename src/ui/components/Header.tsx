import React, { useRef, useState } from 'react';
import { Download, HelpCircle, Upload } from 'lucide-react';
import type { FullExportFile } from '../../state/persistence';
import { isPipelineLocked } from '../../agents/pipeline';
import { label } from '../../config/labels';
import { usePipeline } from '../../state/pipelineContext';
import {
  buildRawExportPayload,
  exportAll,
  importAll,
  isDirty,
  type RecoveryImportMeta,
} from '../../state/persistence';
import {
  activeProfileStatus,
  extractPersistedSnapshot,
  useStore,
} from '../../state/store';
import {
  applyActorImport,
  collectActorExport,
  countMissingActorPhotos,
} from '../../state/actorExport';
import {
  applyStudioImport,
  collectStudioExport,
} from '../../state/exportBundle';
import { AccessibleDialog } from './AccessibleDialog';
import { profileSyncStatusLabel } from '../../state/profileSync';

const HEADER_GUIDES = {
  impor:
    'Pulihkan profil (semua profil channel + preset), gaya, pengetahuan, pengaturan model, riwayat, aktor (metadata + foto), timeline, aset rakitan, cache riset, dan bukti lisensi musik dari file JSON cadangan. Data lama diganti, bukan digabung; file lama tanpa bagian studio mengosongkan bagian itu.',
  ekspor:
    'Unduh seluruh data studio sebagai file JSON: semua profil channel, preset, profil gaya, riwayat, aktor + foto terbatas (maks 512 KB/foto, total 4 MB), timeline, aset rakitan terbatas (maks 2 MB/aset, total 4 MB; yang lebih besar tidak ikut dan diperingatkan), cache riset, dan bukti lisensi musik. Kunci API, token OAuth, video render akhir, dan frame tidak disertakan.',
} as const;

type HeaderGuide = keyof typeof HEADER_GUIDES;

const RECOVERY_SECTION_LABELS: Record<string, string> = {
  profile: 'Profil Channel',
  styleProfiles: 'Profil Gaya',
  styleReferences: 'Referensi Gaya',
  modelConfigs: 'Pengaturan Model',
  knowledge: 'Blok Pengetahuan',
  history: 'Riwayat Run',
  lastIdeas: 'Hasil Riset Terakhir',
  lastAudit: 'Hasil Audit Terakhir',
  lastAnalysis: 'Hasil Analitik Terakhir',
  ttsConfig: 'Konfigurasi TTS',
  productionModelConfigs: 'Model Produksi',
  analyticsEntries: 'Loop Analitik',
  actors: 'Aktor (metadata + foto)',
  timeline: 'Timeline Rakit Video',
  assemblyAssets: 'Aset Rakit Video',
  researchCache: 'Cache Riset',
  musicLicenseEvidence: 'Bukti Lisensi Musik',
  channelProfiles: 'Daftar Profil Channel',
  activeChannelProfileId: 'Profil Channel Aktif',
  userProfilePresets: 'Preset Profil User',
};

export interface HeaderProps {
  title: string;
  subtitle: string;
}

export const Header: React.FC<HeaderProps> = ({ title, subtitle }) => {
  const { state, dispatch } = useStore();
  const { isBusy } = usePipeline();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importCandidate, setImportCandidate] = useState<{
    file: FullExportFile;
    recovery?: RecoveryImportMeta;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  // Panduan Impor/Ekspor: panel inline di bawah baris header (mendorong
  // konten ke bawah), dibuka hanya dengan klik — bukan popover melayang
  // yang menutupi isi halaman di HP, dan tidak terbuka karena hover.
  const [openGuide, setOpenGuide] = useState<HeaderGuide | null>(null);
  const [rawExportAvailable, setRawExportAvailable] = useState(false);

  const pipelineLocked = isBusy || isPipelineLocked();
  const dirty = isDirty(state);
  // Niche + status profil dari sumber yang sama dengan banner + kartu profil:
  // workspace channel AKTIF. Belum disimpan -> tampil jujur 'Profil: Belum diatur',
  // bukan niche bawaan lama.
  const profileStatus = activeProfileStatus(state);
  const activeNiche = profileStatus.configured
    ? profileStatus.nicheLabel
    : 'Profil: Belum diatur';
  const activeLanguage =
    profileStatus.profile.language === 'Lainnya' &&
    profileStatus.profile.customLanguage
      ? profileStatus.profile.customLanguage
      : profileStatus.profile.language;

  const triggerJsonDownload = (payload: unknown, filename: string) => {
    let url: string | null = null;
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
    } finally {
      if (url) {
        URL.revokeObjectURL(url);
      }
    }
  };

  const handleExport = async () => {
    setActionError(null);
    setActionNotice(null);
    setRawExportAvailable(false);
    // Validasi sinkron dulu agar data rusak langsung ketahuan sebelum membaca foto aktor.
    try {
      exportAll(extractPersistedSnapshot(state));
    } catch (err) {
      setRawExportAvailable(true);
      setActionError(
        err instanceof Error
          ? `Gagal memvalidasi data ekspor JSON: ${err.message}`
          : 'Gagal mengekspor data JSON.'
      );
      return;
    }
    setDataBusy(true);
    try {
      const bundle = await collectActorExport();
      const studio = await collectStudioExport();
      const exported = exportAll(extractPersistedSnapshot(state), {
        actors: bundle.actors,
        actorPhotos: bundle.actorPhotos,
        timeline: studio.timeline,
        assemblyAssets: studio.assemblyAssets,
        researchCache: studio.researchCache,
        musicLicenseEvidence: studio.musicLicenseEvidence,
      });
      triggerJsonDownload(
        exported,
        `faceless-studio-backup-${exported.exportedAt.slice(0, 10)}.json`
      );
      dispatch({ type: 'MARK_EXPORTED', exportedAt: exported.exportedAt });
      const allWarnings = [...bundle.warnings, ...studio.warnings];
      const summary = `${bundle.actors.length} aktor, ${bundle.actorPhotos.length} foto, ${Object.keys(studio.timeline.projects).length} proyek timeline, ${studio.assemblyAssets.length} aset rakitan, ${Object.keys(studio.researchCache).length} cache riset, ${Object.keys(studio.musicLicenseEvidence).length} bukti lisensi musik ikut`;
      setActionNotice(
        allWarnings.length > 0
          ? `Ekspor selesai (${summary}). Catatan: ${allWarnings.join(' ')}`
          : `Ekspor selesai, termasuk ${summary}.`
      );
    } catch (err) {
      setRawExportAvailable(true);
      setActionError(
        err instanceof Error
          ? `Gagal memvalidasi data ekspor JSON: ${err.message}`
          : 'Gagal mengekspor data JSON.'
      );
    } finally {
      setDataBusy(false);
    }
  };

  const handleRawExport = async () => {
    setDataBusy(true);
    try {
      const bundle = await collectActorExport();
      const studio = await collectStudioExport();
      const rawPayload = buildRawExportPayload(extractPersistedSnapshot(state), {
        actors: bundle.actors,
        actorPhotos: bundle.actorPhotos,
        timeline: studio.timeline,
        assemblyAssets: studio.assemblyAssets,
        researchCache: studio.researchCache,
        musicLicenseEvidence: studio.musicLicenseEvidence,
      });
      triggerJsonDownload(
        rawPayload,
        `faceless-studio-raw-backup-${rawPayload.exportedAt.slice(0, 10)}.json`
      );
      setActionError(null);
      setRawExportAvailable(false);
      const rawWarnings = [...bundle.warnings, ...studio.warnings];
      if (rawWarnings.length > 0) {
        setActionNotice(`Ekspor mentah selesai. Catatan: ${rawWarnings.join(' ')}`);
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Gagal mengekspor data mentah: ${err.message}`
          : 'Gagal mengekspor data mentah.'
      );
    } finally {
      setDataBusy(false);
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setActionError(null);
    setActionNotice(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (isBusy || isPipelineLocked()) {
      setActionError('Tunggu hingga pipeline selesai sebelum mengimpor data JSON.');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const result = importAll(text);
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setImportCandidate({ file: result.file, recovery: result.recovery });
    } catch {
      setActionError('Gagal membaca file JSON yang dipilih.');
    } finally {
      e.target.value = '';
    }
  };

  const confirmImport = async () => {
    if (!importCandidate || dataBusy) return;
    if (isBusy || isPipelineLocked()) {
      setActionError('Tidak dapat menimpa data saat pipeline masih berjalan.');
      setImportCandidate(null);
      return;
    }
    setDataBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      // Aktor diterapkan lebih dulu dan MENGGANTI aktor lama (bukan
      // menggabung). Bila gagal, impor dibatalkan agar data lama tidak
      // tercampur diam-diam dengan data file.
      let actorWarnings: string[] = [];
      if (importCandidate.recovery) {
        if (importCandidate.recovery.keptSections.includes('actors')) {
          const applied = await applyActorImport(
            importCandidate.recovery.partialData.actors,
            importCandidate.recovery.partialData.actorPhotos
          );
          actorWarnings = applied.warnings;
        }
        const kept = new Set(importCandidate.recovery.keptSections);
        const studioApplied = await applyStudioImport({
          ...(kept.has('timeline')
            ? { timeline: importCandidate.recovery.partialData.timeline }
            : {}),
          ...(kept.has('assemblyAssets')
            ? {
                assemblyAssets:
                  importCandidate.recovery.partialData.assemblyAssets,
              }
            : {}),
          ...(kept.has('researchCache')
            ? { researchCache: importCandidate.recovery.partialData.researchCache }
            : {}),
          ...(kept.has('musicLicenseEvidence')
            ? {
                musicLicenseEvidence:
                  importCandidate.recovery.partialData.musicLicenseEvidence,
              }
            : {}),
        });
        actorWarnings = [...actorWarnings, ...studioApplied.warnings];
        dispatch({
          type: 'IMPORT_RECOVERY',
          partialData: importCandidate.recovery.partialData,
          keptSections: importCandidate.recovery.keptSections,
        });
      } else {
        const applied = await applyActorImport(
          importCandidate.file.actors,
          importCandidate.file.actorPhotos
        );
        actorWarnings = applied.warnings;
        // Impor penuh mengganti semua bagian studio; file lama tanpa
        // bagian ini mengosongkannya agar tidak tercampur data lama.
        const studioApplied = await applyStudioImport({
          timeline: importCandidate.file.timeline ?? {
            activeProjectId: null,
            projects: {},
          },
          assemblyAssets: importCandidate.file.assemblyAssets ?? [],
          researchCache: importCandidate.file.researchCache ?? {},
          musicLicenseEvidence: importCandidate.file.musicLicenseEvidence ?? {},
        });
        actorWarnings = [...actorWarnings, ...studioApplied.warnings];
        dispatch({ type: 'IMPORT_ALL', file: importCandidate.file });
      }
      setImportCandidate(null);
      setActionNotice(
        actorWarnings.length > 0
          ? `Impor selesai. Catatan: ${actorWarnings.join(' ')}`
          : 'Impor selesai, termasuk aktor, timeline, aset rakitan, cache riset, dan bukti lisensi musik dari file (data lama diganti, bukan digabung).'
      );
    } catch (err) {
      setImportCandidate(null);
      setActionError(
        err instanceof Error
          ? `Impor belum tuntas: ${err.message}`
          : 'Impor belum tuntas.'
      );
    } finally {
      setDataBusy(false);
    }
  };

  return (
    <header className="border-b border-slate-800 bg-slate-950/90 px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-slate-100">{title}</h1>
          <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>
          <p
            className={`mt-0.5 text-[11px] ${
              state.profileSyncStatus === 'gagal' || state.profileSyncStatus === 'cache'
                ? 'text-amber-300'
                : 'text-slate-500'
            }`}
            role="status"
          >
            {profileSyncStatusLabel(state.profileSyncStatus)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Ringkasan profil aktif sebagai teks bersih tanpa pill */}
          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-slate-200">{activeNiche}</span>
            <span aria-hidden="true">·</span>
            <span>{activeLanguage}</span>
            <span aria-hidden="true">·</span>
            <span>{label(profileStatus.profile.platform)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFilePicked}
              className="hidden"
              aria-label="Pilih file JSON cadangan"
            />
            <span className="inline-flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={pipelineLocked || dataBusy}
              onClick={() => fileInputRef.current?.click()}
              title={
                pipelineLocked
                  ? 'Tunggu hingga pipeline selesai sebelum mengimpor data'
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors"
            >
              <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>Impor JSON</span>
            </button>
            <button
              type="button"
              aria-label="Panduan Impor JSON"
              aria-expanded={openGuide === 'impor'}
              aria-controls="panduan-header-panel"
              onClick={() => setOpenGuide((prev) => (prev === 'impor' ? null : 'impor'))}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors"
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Panduan Impor</span>
            </button>
            </span>

            <span className="inline-flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={dataBusy}
              onClick={() => void handleExport()}
              title="Cadangan data saja — bukan aksi utama tab ini"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors"
            >
              <Download className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>{dataBusy ? 'Memproses...' : dirty ? 'Ekspor Cadangan*' : 'Ekspor JSON'}</span>
            </button>
            <button
              type="button"
              aria-label="Panduan Ekspor JSON"
              aria-expanded={openGuide === 'ekspor'}
              aria-controls="panduan-header-panel"
              onClick={() => setOpenGuide((prev) => (prev === 'ekspor' ? null : 'ekspor'))}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors"
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Panduan Ekspor</span>
            </button>
            </span>

            {/* Hapus Data pindah ke Privasi & Data (sidebar) — header cuma Impor + Ekspor. */}
          </div>
        </div>
      </div>

      {openGuide && (
        <div
          id="panduan-header-panel"
          className="mt-3 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs leading-relaxed text-slate-200"
        >
          <span className="font-semibold text-slate-100">
            {openGuide === 'impor' ? 'Panduan Impor: ' : 'Panduan Ekspor: '}
          </span>
          {HEADER_GUIDES[openGuide]}{' '}
          <button
            type="button"
            onClick={() => setOpenGuide(null)}
            className="font-medium text-sky-300 underline hover:text-sky-200"
          >
            Tutup panduan
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="min-w-0 flex-1">{actionError}</span>
          <div className="flex items-center gap-2 shrink-0">
            {rawExportAvailable && (
              <button
                type="button"
                onClick={() => void handleRawExport()}
                className="rounded-md border border-amber-400/50 bg-amber-950/60 px-2.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-900/70"
              >
                Ekspor mentah (hanya pemulihan darurat)
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setRawExportAvailable(false);
              }}
              className="text-rose-200 underline hover:text-white"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {actionNotice && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="min-w-0 flex-1">{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-emerald-100 underline hover:text-white shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      <AccessibleDialog
        open={Boolean(importCandidate)}
        ariaLabel="Konfirmasi Impor Data"
        onClose={() => setImportCandidate(null)}
      >
        {importCandidate && (
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl space-y-3">
            <h2 className="text-base font-semibold text-slate-100">
              Konfirmasi Impor Cadangan JSON
            </h2>
            {importCandidate.recovery ? (
              <p className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs text-amber-100 leading-relaxed">
                File ekspor darurat: bagian{' '}
                {importCandidate.recovery.droppedSections.length > 0
                  ? importCandidate.recovery.droppedSections.join(', ')
                  : 'tidak ada yang rusak'}{' '}
                dilewati, bagian{' '}
                {importCandidate.recovery.keptSections
                  .map((k) => RECOVERY_SECTION_LABELS[k] ?? k)
                  .join(', ')}{' '}
                akan dipulihkan (bagian yang dilewati tetap memakai nilai saat ini).
                {importCandidate.recovery.keptSections.includes('actors')
                  ? ` Aktor saat ini akan diganti dengan ${importCandidate.recovery.partialData.actors?.length ?? 0} aktor dari file (bukan digabung), foto lama dihapus.`
                  : ' File ini tidak memuat aktor yang bisa dipulihkan, jadi aktor saat ini tetap dipertahankan.'}
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-slate-300">
                Impor file bertanggal{' '}
                <span className="font-mono text-slate-100">
                  {importCandidate.file.exportedAt.slice(0, 19).replace('T', ' ')}
                </span>{' '}
                akan menimpa Profil Channel ({importCandidate.file.channelProfiles?.length ?? 1}{' '}
                profil{importCandidate.file.channelProfiles ? '' : ', file lama satu profil'}),
                Preset Saya ({importCandidate.file.userProfilePresets?.length ?? 0}), Profil Gaya (
                {importCandidate.file.styleProfiles.length}),
                Pengetahuan ({importCandidate.file.knowledge.length}), Pengaturan Model, dan Riwayat (
                {importCandidate.file.history.length} entri) saat ini.{' '}
                {importCandidate.file.actors
                  ? `Aktor saat ini akan diganti dengan ${importCandidate.file.actors.length} aktor dari file (${importCandidate.file.actorPhotos?.length ?? 0} foto ikut), bukan digabung; foto aktor lama dihapus.`
                  : 'File lama ini tidak berisi aktor, jadi aktor saat ini beserta fotonya akan dihapus agar tidak tercampur dengan data hasil impor.'}
                {countMissingActorPhotos(
                  importCandidate.file.actors,
                  importCandidate.file.actorPhotos
                ) > 0
                  ? ` ${countMissingActorPhotos(importCandidate.file.actors, importCandidate.file.actorPhotos)} foto aktor tidak ada di file; metadata aktor tetap dipulihkan dan fotonya perlu diunggah ulang.`
                  : ''}{' '}
                {importCandidate.file.timeline ||
                importCandidate.file.assemblyAssets ||
                importCandidate.file.researchCache ||
                importCandidate.file.musicLicenseEvidence
                  ? `Timeline (${Object.keys(importCandidate.file.timeline?.projects ?? {}).length} proyek), aset rakitan (${importCandidate.file.assemblyAssets?.length ?? 0}), cache riset (${Object.keys(importCandidate.file.researchCache ?? {}).length}), dan bukti lisensi musik (${Object.keys(importCandidate.file.musicLicenseEvidence ?? {}).length}) saat ini akan diganti dari file.`
                  : 'File lama ini tidak berisi timeline/aset rakitan/cache riset/bukti lisensi musik, jadi bagian itu saat ini akan dikosongkan agar tidak tercampur dengan data hasil impor.'}
              </p>
            )}
            <p className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs text-amber-100 leading-relaxed">
              Blok pengetahuan dalam file ini akan menjadi instruksi bagi agent. Impor hanya file buatan lo sendiri.
            </p>
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportCandidate(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={dataBusy}
                onClick={() => void confirmImport()}
                className="rounded-lg bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                {dataBusy ? 'Mengimpor...' : 'Ya, Timpa & Pulihkan'}
              </button>
            </div>
          </div>
        )}
      </AccessibleDialog>

    </header>
  );
};
