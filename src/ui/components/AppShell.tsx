import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Clapperboard,
  Cpu,
  Film,
  Lightbulb,
  Menu,
  Package,
  Palette,
  Settings2,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { isPipelineLocked } from '../../agents/pipeline';
import { useOptionalAgentTask } from '../../state/agentTaskContext';
import type { ScreenId } from '../../state/store';
import { usePipeline } from '../../state/pipelineContext';
import { activeProfileStatus } from '../../state/store';
import {
  clearCorruptBackup,
  getCorruptBackup,
  hasCorruptBackup,
} from '../../state/persistence';
import { useStore } from '../../state/store';
import { AccessibleDialog } from './AccessibleDialog';
import { Banner } from './Banner';
import { Header } from './Header';
import { Tooltip } from './Tooltip';

export interface NavItem {
  id: ScreenId;
  label: string;
  subtitle: string;
  tooltip: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Nomor langkah 1-11 untuk semua tab sesuai urutan sidebar. */
  step?: number;
}

/**
 * Urutan sidebar: Persiapan (1 Paket Konten, 2 Setup Channel,
 * 3 Referensi Gaya), Ide & Rencana (4 Ide & Kalender, 5 Rencana Video),
 * Editor Video (6 Aktor, 7 Rakit Video), lalu 8 Audit Konten,
 * 9 Analitik, Pengaturan (10 Pengetahuan, 11 Pengaturan Model).
 * Halaman Aktor ada di sidebar supaya Perpustakaan Aktor tidak yatim —
 * panel Aktor di Rakit Video memakai penyimpanan aktor yang sama.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    id: 'package',
    label: 'Paket Konten',
    subtitle: 'Pilih jenis video yang mau dibuat',
    tooltip: 'Pilih satu paket: Shorts drama, Shorts fakta, atau video panjang dokumenter.',
    icon: Package,
    step: 1,
  },
  {
    id: 'setup',
    label: 'Setup Channel',
    subtitle: 'Identitas channel, audiens, niche sensitif, dan gaya bawaan',
    tooltip: 'Atur identitas channel, target audiens, bahasa, dan peringatan niche sensitif.',
    icon: Settings2,
    step: 2,
  },
  {
    id: 'style',
    label: 'Referensi Gaya',
    subtitle: 'Ekstraksi ciri abstrak gaya visual dari video, gambar, atau link',
    tooltip: 'Analisis gaya visual kreator sebagai inspirasi abstrak lalu gabungkan secara berbobot.',
    icon: Palette,
    step: 3,
  },
  {
    id: 'ideas',
    label: 'Ide & Kalender',
    subtitle: 'Riset celah niche, pilar konten, ide berperingkat, dan jadwal',
    tooltip: 'Jalankan Periset secara mandiri untuk menghasilkan daftar ide dan kalender konten.',
    icon: Lightbulb,
    step: 4,
  },
  {
    id: 'studio',
    label: 'Rencana Video',
    subtitle: 'Pipeline deterministik 1 video lengkap beserta riwayat run',
    tooltip: 'Buat paket video lengkap dari naskah, visual, packaging, pemeriksaan kepatuhan, hingga QC akhir.',
    icon: Clapperboard,
    step: 5,
  },
  {
    id: 'actors',
    label: 'Aktor',
    subtitle: 'Perpustakaan aktor: foto referensi dan karakter tetap untuk video AI',
    tooltip: 'Kelola foto referensi aktor yang dipakai Sutradara & Editor AI sebagai aktor tetap.',
    icon: UserRound,
    step: 6,
  },
  {
    id: 'assembly',
    label: 'Rakit Video',
    subtitle: 'Impor paket ke EDL, kelola aset IndexedDB per shot, & preview timeline browser',
    tooltip: 'Susun EDL multitrack, unggah aset media per shot ke IndexedDB, dan putar pratinjau komposisi tanpa render.',
    icon: Film,
    step: 7,
  },
  {
    id: 'audit',
    label: 'Audit Konten',
    subtitle: 'Evaluasi variasi dan risiko konten berulang lintas 10 video',
    tooltip: 'Nilai tingkat variasi dan potensi risiko konten tidak autentik dari 10 video terakhir.',
    icon: ShieldCheck,
    step: 8,
  },
  {
    id: 'analytics',
    label: 'Analitik',
    subtitle: 'Diagnosis pola performa dari data metrik atau CSV yang ditempel',
    tooltip: 'Tempel data metrik unggahan Anda untuk mendapatkan diagnosis dan rencana eksperimen.',
    icon: BarChart3,
    step: 9,
  },
  {
    id: 'knowledge',
    label: 'Pengetahuan',
    subtitle: 'Basis aturan sinyal platform, kebijakan, dan tanggal verifikasi',
    tooltip: 'Kelola dan verifikasi 8 blok pengetahuan yang disuntikkan ke prompt agent.',
    icon: BookOpen,
    step: 10,
  },
  {
    id: 'models',
    label: 'Pengaturan Model',
    subtitle: 'Konfigurasi provider, model, fallback, dan tes koneksi per agent',
    tooltip: 'Pilih Gemini, Mock, atau provider lain per agent serta uji konektivitas secara terpisah.',
    icon: Cpu,
    step: 11,
  },
];

/**
 * Label pemisah sidebar per kelompok halaman. Label ini dirender sebagai
 * teks biasa (bukan tombol/link) sehingga tidak bisa diklik sebagai halaman.
 * Halaman pertama tiap kelompok membawa label kelompoknya.
 */
export const NAV_SECTION_LABELS: Partial<Record<ScreenId, string>> = {
  package: '— PERSIAPAN —',
  ideas: '— IDE & RENCANA —',
  actors: '— EDITOR VIDEO —',
  knowledge: '— PENGATURAN —',
};

export interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const {
    state,
    dispatch,
    reloadFromStorage,
    overwriteStorageFromCurrentTab,
    clearAllLocalData,
  } = useStore();
  const { isBusy } = usePipeline();
  const agentTasks = useOptionalAgentTask();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [, setCorruptBackupTick] = useState(0);
  // Hapus Data (di Privasi & Data): konfirmasi DUA langkah — langkah 1
  // peringatan + lanjut, langkah 2 ketik HAPUS baru tombol hapus aktif.
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearStep, setClearStep] = useState<'confirm' | 'type'>('confirm');
  const [clearTyped, setClearTyped] = useState('');
  const [clearBusy, setClearBusy] = useState(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);

  const runningAgentTasks = agentTasks?.runningTasks ?? [];
  const conflictLocked = isBusy || isPipelineLocked();
  const activeNav = NAV_ITEMS.find((n) => n.id === state.currentScreen);
  const headerTitle = activeNav?.label ?? NAV_ITEMS[0].label;
  const headerSubtitle = activeNav?.subtitle ?? NAV_ITEMS[0].subtitle;
  // Status profil dari sumber yang sama dengan kartu profil + header niche.
  const profileStatus = activeProfileStatus(state);
  const corruptBackupExists = hasCorruptBackup();

  const handleDownloadCorruptBackup = () => {
    const raw = getCorruptBackup();
    if (!raw) return;
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `faceless-studio-corrupt-backup-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleClearCorruptBackup = () => {
    clearCorruptBackup();
    setCorruptBackupTick((v) => v + 1);
  };

  const handleNavigate = (screen: ScreenId) => {
    dispatch({ type: 'SET_SCREEN', screen });
    setMobileMenuOpen(false);
  };

  const openClearDialog = () => {
    setClearStep('confirm');
    setClearTyped('');
    setClearError(null);
    setClearNotice(null);
    setClearDialogOpen(true);
  };

  const confirmClearAll = async () => {
    if (clearBusy || clearTyped.trim().toUpperCase() !== 'HAPUS') return;
    if (isBusy || isPipelineLocked()) {
      setClearError('Tidak dapat menghapus data saat pipeline masih berjalan.');
      setClearDialogOpen(false);
      return;
    }
    setClearBusy(true);
    setClearError(null);
    setClearNotice(null);
    try {
      const result = await clearAllLocalData();
      setClearDialogOpen(false);
      if (result.ok) {
        setClearNotice(
          'Semua data lokal terhapus dan terkonfirmasi, termasuk metadata aktor, foto aktor, dan aset IndexedDB.'
        );
      } else {
        setClearError(`Hapus semua data lokal belum tuntas: ${result.failures.join(' ')}`);
      }
    } finally {
      setClearBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-sky-500 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-slate-950"
      >
        Lompat ke konten
      </a>

      {/* Mobile Header Bar */}
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3 lg:hidden">
        <span className="font-display text-base font-bold tracking-tight text-slate-100">
          Faceless Studio
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-controls="main-nav-sidebar"
          aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
          className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Sidebar Navigasi */}
      <aside
        id="main-nav-sidebar"
        aria-label="Navigasi utama"
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/95 p-4`}
      >
        <div className="hidden lg:block px-2 pb-5 pt-1">
          <span className="font-display text-lg font-bold tracking-tight text-slate-100">
            Faceless Studio
          </span>
          <p className="mt-1 text-xs text-slate-400">
            Perancang Paket Konten
          </p>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = state.currentScreen === item.id;
            const sectionLabel = NAV_SECTION_LABELS[item.id];
            return (
              <div key={item.id}>
                {sectionLabel && (
                  <p
                    className={`px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.2em] text-sky-400/80 ${
                      item.id === 'package'
                        ? 'pt-1'
                        : 'mt-3 border-t border-slate-800 pt-4'
                    }`}
                  >
                    {sectionLabel}
                  </p>
                )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    active
                      ? 'bg-sky-500/15 text-sky-200 border border-sky-500/30'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
                {item.step !== undefined && (
                  <span
                    aria-hidden="true"
                    data-step={item.step}
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px] font-bold ${
                      active
                        ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    {item.step}
                  </span>
                )}
                <Tooltip text={item.tooltip} label={`Info ${item.label}`} position="right" />
              </div>
              </div>
            );
          })}
          </nav>

        <div className="mt-6 rounded-lg border border-slate-800/80 bg-slate-900/60 p-3 text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-200">Status Penyimpanan</p>
          <p className="tabular-nums">
            Riwayat tersimpan: {state.history.length}/30
          </p>
          <p className="tabular-nums">
            Perubahan belum diekspor: {state.changesSinceExport}
          </p>
          {state.lastExportedAt && (
            <p className="text-[11px] text-slate-500">
              Ekspor terakhir: {state.lastExportedAt.slice(0, 10)}
            </p>
          )}
          {state.storageConflict && (
            <div className="space-y-2 pt-1">
              <p className="text-[11px] leading-relaxed text-amber-200">
                Konflik antar-tab: penyimpanan tab ini dijeda agar tidak menimpa tab lain.
                Pilih salah satu untuk mengaktifkannya lagi.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={conflictLocked}
                  onClick={reloadFromStorage}
                  className="rounded-md bg-amber-400 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Muat data tab terbaru
                </button>
                <button
                  type="button"
                  disabled={conflictLocked}
                  onClick={overwriteStorageFromCurrentTab}
                  className="rounded-md border border-amber-400/50 bg-amber-950/60 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-900/70 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Timpa dengan data tab ini
                </button>
              </div>
            </div>
          )}
        </div>

        <details
          open={privacyOpen}
          onToggle={(e) => setPrivacyOpen(e.currentTarget.open)}
          className="mt-3 rounded-lg border border-slate-800/80 bg-slate-900/40 p-3 text-xs text-slate-400"
        >
          <summary className="cursor-pointer font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
            Privasi &amp; Data {privacyOpen ? '(klik untuk tutup)' : '(klik untuk buka)'}
          </summary>
          <p className="mt-2 leading-relaxed text-[11px] text-slate-400">
            Kunci API dan token OAuth disimpan hanya di server dan tidak dikirim ke browser. Profil channel, pengaturan model, riwayat run, metadata aktor, timeline, cache riset, foto aktor, dan aset media disimpan di folder data server (tahan restart server dan pergantian alamat tunnel; PC dan HP yang membuka server yang sama melihat data yang sama) dan di-cache di browser ini (<code className="text-slate-300">localStorage</code>/IndexedDB). Bila server tak terjangkau saat aplikasi dibuka, aplikasi memakai cache browser dan tidak menyimpan ke server sampai dimuat ulang. Ekspor JSON menyertakan metadata aktor, foto referensi terbatas, timeline, aset rakitan terbatas, cache riset, dan bukti lisensi musik. Video mentah tetap di browser; namun prompt, input topik, frame gambar ringkas, metrik tempel, dan kueri pencarian web dikirim ke provider AI pihak ketiga yang Anda pilih (termasuk Gemini, OpenRouter, Nous Portal, atau endpoint kustom) dengan kebijakan retensi data masing-masing penyedia.
          </p>
          <div className="mt-3 border-t border-slate-800 pt-3 space-y-2">
            <p className="font-medium text-slate-200">Hapus semua data lokal</p>
            <p className="leading-relaxed text-[11px] text-slate-400">
              Menghapus permanen profil, gaya, riwayat, timeline, aktor + foto, dan aset IndexedDB, lalu kembali ke standar awal. Ekspor cadangan dulu lewat tombol Ekspor di kanan atas bila datanya masih dibutuhkan.
            </p>
            <button
              type="button"
              disabled={conflictLocked || clearBusy}
              onClick={openClearDialog}
              aria-label="Hapus semua data lokal"
              title={
                conflictLocked
                  ? 'Tunggu hingga pipeline selesai sebelum menghapus data'
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-950/40 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-950/70 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Hapus Data</span>
            </button>
            {clearNotice && (
              <p role="status" className="rounded-md border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-1.5 text-[11px] text-emerald-100">
                {clearNotice}
              </p>
            )}
            {clearError && (
              <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] text-rose-200">
                {clearError}
              </p>
            )}
          </div>
        </details>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={headerTitle} subtitle={headerSubtitle} />

        <main id="main" tabIndex={-1} className="flex-1 p-4 sm:p-6 space-y-4 max-w-[1280px] w-full mx-auto focus:outline-none">
          {!profileStatus.configured &&
            state.currentScreen !== 'setup' && (
            <Banner
              tone="muted"
              title={profileStatus.hasProfile ? 'Profil Channel Belum Disimpan' : 'Belum Ada Profil Channel'}
              message={profileStatus.hasProfile ? 'Simpan profil lo di Setup Channel biar hasil sesuai niche lo.' : 'Tab ini butuh profil channel aktif. Buat profil pertama lo di Setup Channel dulu.'}
              action={
                <button
                  type="button"
                  onClick={() => handleNavigate('setup')}
                  className="px-1 py-1 text-xs font-medium text-sky-300 underline decoration-sky-500/50 underline-offset-4 hover:text-sky-200"
                >
                  Buka Setup Channel
                </button>
              }
            />
          )}

          {isBusy && state.currentScreen !== 'studio' && (
            <Banner
              tone="info"
              title="Pipeline Rencana Video Sedang Berjalan"
              message="Proses pembuatan paket video tetap aktif di latar belakang saat Anda meninjau halaman lain."
              action={
                <button
                  type="button"
                  onClick={() => handleNavigate('studio')}
                  className="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Lihat Rencana Video
                </button>
              }
            />
          )}

          {runningAgentTasks.map((task) => {
            const navTarget = NAV_ITEMS.find((n) => n.id === task.screen);
            return (
              <Banner
                key={task.kind}
                tone="info"
                title={`Sedang berjalan: ${task.label}`}
                message="Permintaan agent berjalan di latar belakang; berpindah halaman tidak membatalkan proses dan hasil akan tersimpan otomatis."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    {state.currentScreen !== task.screen && (
                      <button
                        type="button"
                        onClick={() => handleNavigate(task.screen)}
                        className="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                      >
                        Buka {navTarget?.label ?? task.label}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => agentTasks?.cancelTask(task.kind)}
                      className="rounded-md border border-rose-400/50 bg-rose-950/60 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-900/70"
                    >
                      Batalkan
                    </button>
                  </div>
                }
              />
            );
          })}

          {(state.storageWarning || state.storageConflict) && (
            <Banner
              tone="warning"
              title="Peringatan Penyimpanan Browser"
              message={
                state.storageWarning ??
                'Data diubah di tab lain. Pilih "Muat data tab terbaru" atau "Timpa dengan data tab ini" agar penyimpanan tab ini aktif lagi.'
              }
              action={
                state.storageConflict || corruptBackupExists ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {state.storageConflict && (
                      <>
                        <button
                          type="button"
                          disabled={conflictLocked}
                          onClick={reloadFromStorage}
                          title={
                            conflictLocked
                              ? 'Tunggu pipeline selesai sebelum memuat ulang data tab'
                              : undefined
                          }
                          className="rounded-md bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Muat data tab terbaru
                        </button>
                        <button
                          type="button"
                          disabled={conflictLocked}
                          onClick={overwriteStorageFromCurrentTab}
                          title={
                            conflictLocked
                              ? 'Tunggu pipeline selesai sebelum menimpa data tab'
                              : undefined
                          }
                          className="rounded-md border border-amber-400/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/70 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Timpa dengan data tab ini
                        </button>
                      </>
                    )}
                    {corruptBackupExists && (
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadCorruptBackup}
                          className="rounded-md border border-amber-400/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/70"
                        >
                          Unduh cadangan korup
                        </button>
                        <button
                          type="button"
                          onClick={handleClearCorruptBackup}
                          className="rounded-md border border-rose-400/40 bg-rose-950/60 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-900/70"
                        >
                          Hapus cadangan
                        </button>
                      </>
                    )}
                  </div>
                ) : undefined
              }
              onDismiss={
                state.storageConflict
                  ? undefined
                  : () =>
                      dispatch({
                        type: 'SET_STORAGE_WARNING',
                        warning: undefined,
                        conflict: false,
                      })
              }
            />
          )}

          {state.changesSinceExport >= 3 && (
            <Banner
              tone="info"
              title="Pengingat Cadangan Data"
              message={`Terdapat ${state.changesSinceExport} perubahan sejak ekspor terakhir. Unduh cadangan JSON secara berkala melalui tombol Ekspor di kanan atas.`}
            />
          )}

          {children}
        </main>
      </div>

      <AccessibleDialog
        open={clearDialogOpen}
        ariaLabel="Konfirmasi Hapus Semua Data Lokal"
        onClose={() => setClearDialogOpen(false)}
      >
        <div className="w-full max-w-md rounded-xl border border-rose-500/40 bg-slate-900 p-5 shadow-2xl space-y-3">
          {clearStep === 'confirm' ? (
            <>
              <h2 className="text-base font-semibold text-rose-100">
                Hapus Semua Data Lokal? (Langkah 1 dari 2)
              </h2>
              <p className="text-xs leading-relaxed text-slate-300">
                Tindakan ini akan menghapus permanen profil channel, profil gaya, suntingan blok pengetahuan, pengaturan model, seluruh riwayat run, timeline EDL, metadata aktor, foto aktor, dan seluruh aset IndexedDB dari browser ini DAN dari penyimpanan server (salinan server ikut terhapus; backup server di folder data tidak ikut dihapus) lalu mengembalikannya ke standar awal. Hasil penghapusan diverifikasi; kegagalan akan dilaporkan.
              </p>
              <p className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs text-amber-100 leading-relaxed">
                Pastikan sudah mengekspor cadangan JSON dulu bila datanya masih dibutuhkan — penghapusan tidak bisa dibatalkan.
              </p>
              <div className="pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setClearDialogOpen(false)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => setClearStep('type')}
                  className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                >
                  Lanjut ke konfirmasi akhir
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 className="text-base font-semibold text-rose-100">
                Konfirmasi akhir (Langkah 2 dari 2)
              </h2>
              <p className="text-xs leading-relaxed text-slate-300">
                Ketik <strong className="font-mono text-rose-200">HAPUS</strong> di bawah untuk mengonfirmasi. Tombol hapus baru aktif setelah ketikan benar.
              </p>
              <div>
                <label htmlFor="hapus-data-ketik" className="text-xs font-medium text-slate-200">
                  Ketik HAPUS
                </label>
                <input
                  id="hapus-data-ketik"
                  type="text"
                  autoComplete="off"
                  value={clearTyped}
                  onChange={(e) => setClearTyped(e.target.value)}
                  placeholder="HAPUS"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-rose-500 focus-visible:outline-none"
                />
              </div>
              <div className="pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setClearStep('confirm')}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  disabled={clearBusy || clearTyped.trim().toUpperCase() !== 'HAPUS'}
                  onClick={() => void confirmClearAll()}
                  className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                >
                  {clearBusy ? 'Menghapus...' : 'Ya, Hapus Semua Data Lokal'}
                </button>
              </div>
            </>
          )}
        </div>
      </AccessibleDialog>
    </div>
  );
};
