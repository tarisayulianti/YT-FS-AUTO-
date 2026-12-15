import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CheckCircle2, Copy, Loader2, Plus, Trash2, Upload, XCircle } from 'lucide-react';
import { MAX_PASTE_CHARS } from '../../../shared/constants';
import type { Platform } from '../../../shared/schemas';
import {
  buildAnalyticsSummary,
  formatAnalyticsEntriesAsCsv,
  VideoAnalyticsEntrySchema,
  type VideoAnalyticsEntry,
} from '../../../shared/analyticsLoop';
import {
  buildHouseThresholdsBrief,
  evaluateNicheValidation,
  NICHE_VALIDATION_MIN_SAMPLE,
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  resolveNicheLabel,
  type NicheValidationThresholds,
} from '../../../shared/nicheValidationConfig';
import { label } from '../../config/labels';
import { PROFILE_OPTIONS } from '../../config/presets';
import { useAgentTask } from '../../state/agentTaskContext';
import { currentProfileLabel, firstChannelProfileId, useStore } from '../../state/store';
import {
  filterByActiveProfile,
  formatProfileLabel,
  matchesActiveProfile,
} from '../../../shared/profileLabel';
import { Card } from '../components/Card';
import { buildSampleAnalyticsEntries } from '../sampleExamples';
import { SelectField } from '../components/FormFields';
import { TechDetails } from '../components/TechDetails';
import { Tooltip } from '../components/Tooltip';
import { AgentOutput } from '../renderers/AgentOutput';

const LARGE_FILE_BYTES = 1_000_000;

export const Analytics: React.FC = () => {
  const { state, dispatch } = useStore();
  const { tasks, startAnalyticsTask, cancelTask, clearTaskMessages } = useAgentTask();
  const analyticsTask = tasks.analytics;
  const loading = analyticsTask.status === 'running';

  const [targetPlatform, setTargetPlatform] = useState<Platform>(
    state.profile.platform ?? 'youtube_shorts'
  );
  const [period, setPeriod] = useState('');
  const [metricsText, setMetricsText] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const errorMsg = localError ?? analyticsTask.error ?? null;
  const statusMsg = analyticsTask.statusMessage ?? null;
  const [truncateWarn, setTruncateWarn] = useState<string | null>(null);
  const prevProfilePlatformRef = useRef<Platform>(state.profile.platform ?? 'youtube_shorts');

  useEffect(() => {
    const nextPlatform = state.profile.platform ?? 'youtube_shorts';
    if (prevProfilePlatformRef.current !== nextPlatform) {
      prevProfilePlatformRef.current = nextPlatform;
      setTargetPlatform(nextPlatform);
    }
  }, [state.profile.platform]);

  const analystConfig =
    state.modelConfigs.find((c) => c.agentId === 'analyst') ?? state.modelConfigs[0];

  // Tahap 3 (Langkah 14): Loop Analitik JSON (Batch 1: mode catat saja)
  const [entryTitle, setEntryTitle] = useState('');
  const [entryPlatform, setEntryPlatform] = useState<Platform>(
    state.profile.platform ?? 'youtube_shorts'
  );
  const [entryViews, setEntryViews] = useState('0');
  const [entryImpressions, setEntryImpressions] = useState('0');
  const [entryCtr, setEntryCtr] = useState('0');
  const [entryApv, setEntryApv] = useState('0');
  const [entryRetEarly, setEntryRetEarly] = useState('');
  const [entryDurationSec, setEntryDurationSec] = useState('45');
  const [entryNotes, setEntryNotes] = useState('');
  const [entryNiche, setEntryNiche] = useState(() => resolveNicheLabel(state.profile) ?? '');
  const [loopFormError, setLoopFormError] = useState<string | null>(null);
  const prevActiveProfileIdRef = useRef(state.activeChannelProfileId);
  useEffect(() => {
    if (prevActiveProfileIdRef.current !== state.activeChannelProfileId) {
      prevActiveProfileIdRef.current = state.activeChannelProfileId;
      setEntryNiche(resolveNicheLabel(state.profile) ?? '');
      setEntryPlatform(state.profile.platform ?? 'youtube_shorts');
    }
  }, [state.activeChannelProfileId, state.profile]);
  const [copiedJson, setCopiedJson] = useState(false);

  const [showAllProfiles, setShowAllProfiles] = useState(false);
  const allAnalyticsEntries = state.analyticsEntries ?? [];
  const analyticsEntries = showAllProfiles
    ? allAnalyticsEntries
    : filterByActiveProfile(
        allAnalyticsEntries,
        (entry) => entry.profileLabel,
        state.activeChannelProfileId,
        firstChannelProfileId(state)
      );
  const analyticsSummary = useMemo(
    () => buildAnalyticsSummary(analyticsEntries),
    [analyticsEntries]
  );
  const lastAnalysisForActive =
    state.lastAnalysis &&
    matchesActiveProfile(
      state.lastAnalysis.profileLabel,
      state.activeChannelProfileId,
      firstChannelProfileId(state)
    )
      ? state.lastAnalysis
      : undefined;

  const handleLoadSampleEntries = () => {
    setLocalError(null);
    for (const entry of buildSampleAnalyticsEntries(currentProfileLabel(state))) {
      dispatch({ type: 'ADD_ANALYTICS_ENTRY', entry });
    }
  };

  const handleAddAnalyticsEntry = (e: React.FormEvent) => {
    e.preventDefault();
    setLoopFormError(null);
    const parsed = VideoAnalyticsEntrySchema.safeParse({
      id: `metric_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      recordedAt: new Date().toISOString(),
      title: entryTitle.trim(),
      platform: entryPlatform,
      niche: entryNiche.trim() || undefined,
      profileLabel: currentProfileLabel(state),
      views: Number.parseFloat(entryViews) || 0,
      impressions: Number.parseFloat(entryImpressions) || 0,
      ctrPercent: Number.parseFloat(entryCtr) || 0,
      avgViewPercent: Number.parseFloat(entryApv) || 0,
      retentionEarlyPercent: entryRetEarly.trim() ? Number.parseFloat(entryRetEarly) : undefined,
      durationSec: Math.max(1, Number.parseFloat(entryDurationSec) || 45),
      notes: entryNotes.trim() || undefined,
    });
    if (!parsed.success) {
      setLoopFormError(parsed.error.issues[0]?.message ?? 'Data metrik video tidak valid.');
      return;
    }
    dispatch({ type: 'ADD_ANALYTICS_ENTRY', entry: parsed.data });
    setEntryTitle('');
    setEntryNotes('');
  };

  const handleCopyAnalyticsJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(analyticsSummary, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // Abaikan jika clipboard API tidak tersedia di headless test
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setTruncateWarn(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const readPartial = file.size > LARGE_FILE_BYTES;
      const raw = readPartial
        ? await file.slice(0, MAX_PASTE_CHARS * 4).text()
        : await file.text();

      if (readPartial || raw.length > MAX_PASTE_CHARS) {
        let sliced = raw.slice(0, MAX_PASTE_CHARS);
        const lastNewline = sliced.lastIndexOf('\n');
        if (lastNewline >= Math.floor(MAX_PASTE_CHARS * 0.5)) {
          sliced = sliced.slice(0, lastNewline);
        }
        setMetricsText(sliced);
        setTruncateWarn(
          `File melebihi batas ${MAX_PASTE_CHARS.toLocaleString(
            'id-ID'
          )} karakter dan otomatis dipotong pada batas baris agar sesuai kapasitas analisis.`
        );
      } else {
        setMetricsText(raw);
      }
    } finally {
      e.target.value = '';
    }
  };

  // Item audit 7: catatan tersimpan dipakai sebagai sumber data analisis,
  // bukan hanya teks tempelan. CSV dibangun dari maks 50 entri tersimpan
  // (batas yang sama dengan ringkasan + persistensi).
  const savedEntriesCsv = useMemo(
    () => formatAnalyticsEntriesAsCsv(analyticsEntries),
    [analyticsEntries]
  );
  const hasPastedMetrics = metricsText.trim().length > 0;
  const hasSavedEntries = analyticsEntries.length > 0;
  // Tombol analisis nonaktif bila tidak ada data apa pun (tidak ada teks
  // tempelan DAN tidak ada catatan tersimpan).
  const hasAnyAnalysisData = hasPastedMetrics || hasSavedEntries;
  // Label jujur: pola baru bisa disimpulkan bila minimal ambang rumah
  // (3 video); 1–2 video hanya gambaran awal, bukan pola.
  const savedEntriesThin =
    hasSavedEntries && analyticsEntries.length < NICHE_VALIDATION_MIN_SAMPLE;

  const handleRunAnalysis = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnalysis();
  };

  /**
   * Satu jalur analisis: pakai teks tempelan bila ada, kalau kosong pakai
   * CSV dari catatan tersimpan. Teks efektif yang dikirim adalah yang
   * dibaca prompt Analis + gerbang Analis, jadi analisis benar-benar
   * memakai data catatan tersimpan bila tidak ada tempelan.
   */
  const runAnalysis = async () => {
    setLocalError(null);
    clearTaskMessages('analytics');
    const effectiveMetricsText = hasPastedMetrics
      ? metricsText.slice(0, MAX_PASTE_CHARS)
      : savedEntriesCsv;
    if (!effectiveMetricsText.trim()) {
      setLocalError(
        'Tempel data metrik, unggah file CSV/TSV, atau simpan dulu catatan performa satu video di bawah.'
      );
      return;
    }

    await startAnalyticsTask({
      agentId: 'analyst',
      mode: 'default',
      input: {
        targetPlatform,
        metricsText: effectiveMetricsText.slice(0, MAX_PASTE_CHARS),
        period: period.trim() || undefined,
        // Ambang rumah + hierarki Shorts dari config (server menimpa
        // dengan nilai config yang sama sebelum prompt dibangun).
        houseThresholds: buildHouseThresholdsBrief(state.nicheThresholds),
      },
      profile: state.profile,
      knowledge: state.knowledge,
      config: analystConfig,
    });
  };

  const nicheThresholds =
    state.nicheThresholds ?? NICHE_VALIDATION_THRESHOLDS_CONFIG;
  const nicheValidation = evaluateNicheValidation(analyticsEntries, nicheThresholds, {
    niche: resolveNicheLabel(state.profile),
    platform: state.profile.platform,
  });
  const thresholdField = (
    key: keyof NicheValidationThresholds,
    labelText: string,
    hint: string
  ) => (
    <div className="space-y-1">
      <label htmlFor={`niche-threshold-${key}`} className="block text-xs font-medium text-slate-200">
        {labelText}
      </label>
      <input
        id={`niche-threshold-${key}`}
        type="number"
        min={0}
        max={100}
        step={1}
        value={nicheThresholds[key] ?? ''}
        placeholder="Kosong = belum dikonfigurasi"
        onChange={(e) => {
          const raw = e.target.value.trim();
          const value = raw === '' ? null : Number(raw);
          if (value === null || (Number.isFinite(value) && value >= 0 && value <= 100)) {
            dispatch({ type: 'UPDATE_NICHE_THRESHOLDS', patch: { [key]: value } });
          }
        }}
        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
      />
      <p className="text-[11px] text-slate-400">{hint}</p>
    </div>
  );

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-lg font-bold text-slate-100">Lihat performa video</h1>
        <p className="text-xs leading-relaxed text-slate-400">
          Angka utama video kamu — berapa yang nonton, berapa lama ditonton, dan
          berapa yang mengeklik — plus saran perbaikan untuk video berikutnya.
        </p>
      </header>

      {/* Tab ini buat apa */}
      <div className="rounded-xl border border-sky-500/30 bg-sky-950/40 px-4 py-3.5 text-xs leading-relaxed text-sky-100">
        <p className="text-sm font-semibold text-sky-50">Tab ini buat apa?</p>
        <p className="mt-1">
          Lihat performa video kamu, lalu dapat saran perbaikan buat video
          berikutnya. Data diisi manual: aplikasi tidak terhubung langsung ke
          YouTube Studio atau TikTok Analytics, jadi tempel data dari YouTube
          Studio di bawah, atau pakai catatan performa yang sudah kamu simpan,
          lalu tekan satu tombol di bawah isian: <strong>Analisis Performa</strong>.
        </p>
        <p className="mt-2">
          <strong>Selesai kalau:</strong> muncul hasil analisis + saran perbaikan
          di bawah.
        </p>
      </div>

      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status: <strong>{analyticsEntries.length === 0
          ? 'Belum ada catatan performa — tombol Analisis Performa di bawah isian nonaktif sampai ada data tempelan atau satu catatan tersimpan.'
          : savedEntriesThin
            ? `${analyticsEntries.length} catatan performa tersimpan — data tipis (minimal ${NICHE_VALIDATION_MIN_SAMPLE} video untuk pola), analisis hanya gambaran awal. Validasi niche: ${nicheValidation.status === 'fail' ? 'belum lulus ambang terukur' : 'belum bisa diklaim lulus'}.`
            : `${analyticsEntries.length} catatan performa tersimpan. Validasi niche: ${nicheValidation.status === 'fail' ? 'belum lulus ambang terukur' : 'belum bisa diklaim lulus'}.`}</strong>
      </p>

      {/* Kartu angka utama */}
      {analyticsEntries.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-5 text-center text-xs text-slate-400">
            Belum ada angka performa. Catat metrik satu video di bawah, atau tempel
            data lalu tekan Analisis Performa. (Tombol analisis nonaktif sampai ada data.)
          </div>
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 space-y-2 text-xs text-slate-200">
            <p>
              <span className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-slate-950">CONTOH</span>{' '}
              <span className="text-sm font-semibold text-slate-100">Data contoh — 3 video, bukan data nyata</span>
            </p>
            <ul className="space-y-1.5">
              {buildSampleAnalyticsEntries(currentProfileLabel(state)).map((entry) => (
                <li key={entry.id} className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <p className="font-medium text-slate-100">{entry.title}</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    {entry.views.toLocaleString('id-ID')} views · CTR {entry.ctrPercent}% · APV {entry.avgViewPercent}% · bertahan 3–5 dtk {entry.retentionEarlyPercent}%
                  </p>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={handleLoadSampleEntries}
              className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
            >
              Coba contoh ini
            </button>
            <p className="text-[11px] text-slate-400">
              Tombol ini menyimpan 3 catatan berlabel [CONTOH] supaya tombol Analisis bisa dicoba. Hapus satu per satu lewat tombol hapus di daftar catatan bila sudah tidak dibutuhkan.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <p className="text-xs text-slate-400">Ditonton</p>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular-nums">
              {analyticsSummary.totals.views.toLocaleString('id-ID')}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Total tontonan dari {analyticsSummary.totalVideos} video.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <p className="text-xs text-slate-400">Rata-rata ditonton</p>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular-nums">
              {analyticsSummary.averages.avgViewPercent}%
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Persen durasi video yang rata-rata ditonton (APV).
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <p className="text-xs text-slate-400">Yang mengeklik</p>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular-nums">
              {analyticsSummary.averages.ctrPercent}%
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Dari 100 orang yang melihat thumbnail, sekian yang mengeklik (CTR).
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <p className="text-xs text-slate-400">Bertahan 3–5 detik pertama</p>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular-nums">
              {analyticsSummary.averages.retentionEarlyPercent === null
                ? '—'
                : `${analyticsSummary.averages.retentionEarlyPercent}%`}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              {analyticsSummary.averages.retentionEarlyPercent === null
                ? 'Belum ada data retensi 3–5 detik.'
                : 'Penonton yang masih menonton setelah 3–5 detik pertama.'}
            </p>
          </div>
        </div>
      )}

      <Card
        title="Analisis Data Performa"
        description="Diagnosis pola tontonan, klik, dan saran perbaikan dari data performa yang kamu tempel — atau dari catatan tersimpan bila kolom tempelan dikosongkan."
        tooltip="Analis dilarang mengarang angka di luar teks yang kamu berikan dan akan memberi peringatan jika sampel terlalu kecil atau kolom penting tidak ada."
      >
        <form onSubmit={handleRunAnalysis} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField
              label="Platform Sumber Data"
              value={targetPlatform}
              options={PROFILE_OPTIONS.platforms}
              onChange={(v) => setTargetPlatform(v as Platform)}
              tooltip="Menentukan tolok ukur sinyal metrik (misalnya CTR & AVD untuk long-form atau Viewed vs Swiped Away untuk Shorts)."
            />

            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <label htmlFor="analytics-period" className="text-xs font-medium text-slate-200">
                  Rentang Waktu Data (Opsional)
                </label>
                <Tooltip
                  text="Contoh: 28 hari terakhir, atau November 2026."
                  label="Panduan Rentang Waktu"
                />
              </div>
              <input
                id="analytics-period"
                type="text"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                placeholder="Contoh: 14 hari terakhir (10 unggahan)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <label htmlFor="metrics-text" className="text-xs font-medium text-slate-200">
                  Tempel data metrik (CSV) (Maks {MAX_PASTE_CHARS.toLocaleString('id-ID')} karakter)
                </label>
                <Tooltip
                  text="Sertakan kolom seperti Judul, Tayangan, CTR, Rata-rata Durasi Tonton, atau Persentase Selesai agar diagnosis lebih tajam."
                  label="Panduan Format Data Metrik"
                />
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800">
                <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>Muat File CSV / TXT</span>
                <input
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/plain"
                  onChange={handleFilePick}
                  className="hidden"
                />
              </label>
            </div>

            <textarea
              id="metrics-text"
              rows={7}
              value={metricsText}
              maxLength={MAX_PASTE_CHARS}
              onChange={(e) => setMetricsText(e.target.value)}
              placeholder={
                'Judul,Tayangan,Retensi_Rata2,CTR\nVideo A,15400,68%,6.2%\nVideo B,3200,41%,3.1%'
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
            />
            <p className="text-right font-mono text-[11px] text-slate-400 tabular-nums">
              {metricsText.length.toLocaleString('id-ID')} /{' '}
              {MAX_PASTE_CHARS.toLocaleString('id-ID')} karakter
            </p>
            <p className="text-[11px] leading-relaxed text-slate-400">
              Istilah: <strong className="text-slate-200">CTR</strong> = dari 100 orang yang
              melihat thumbnail, berapa yang mengeklik. <strong className="text-slate-200">APV</strong> = rata-rata
              berapa persen durasi video yang ditonton. <strong className="text-slate-200">Retensi 3–5 detik</strong> = berapa
              persen penonton yang masih menonton setelah 3–5 detik pertama.
            </p>
          </div>

          {truncateWarn && (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-2.5 text-xs text-amber-100"
            >
              {truncateWarn}
            </div>
          )}

          {statusMsg && (
            <div
              role="status"
              className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-xs text-amber-100"
            >
              {statusMsg}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          {/* Satu-satunya tombol analisis: di bawah isian, bukan jauh di atas. */}
          <div className="space-y-2 border-t border-slate-800/80 pt-4">
            <p className="text-xs leading-relaxed text-slate-400">
              Satu jalur: isi data di atas, lalu tekan{' '}
              <strong className="text-slate-200">Analisis Performa</strong> di bawah ini.
              {hasPastedMetrics
                ? ' Analisis memakai data metrik yang ditempel di atas.'
                : hasSavedEntries
                  ? ` Kolom tempelan kosong, jadi analisis memakai ${analyticsEntries.length} catatan performa tersimpan${savedEntriesThin ? ` — Data tipis: baru ${analyticsEntries.length} dari minimal ${NICHE_VALIDATION_MIN_SAMPLE} video, hanya gambaran awal, belum bisa menyimpulkan pola.` : ' — cukup untuk membandingkan antar video.'}`
                  : ' Belum ada data — tempel data metrik di atas, atau simpan satu catatan performa di bawah.'}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={loading || !hasAnyAnalysisData}
                title={
                  hasAnyAnalysisData
                    ? hasPastedMetrics
                      ? 'Analisis memakai data metrik yang ditempel di atas.'
                      : 'Analisis memakai data dari catatan performa tersimpan.'
                    : 'Nonaktif: belum ada data — tempel data metrik atau simpan dulu catatan performa satu video.'
                }
                onClick={() => void runAnalysis()}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <BarChart3 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{loading ? 'Menganalisis Data...' : 'Analisis Performa'}</span>
              </button>
              {loading && (
                <button
                  type="button"
                  onClick={() => cancelTask('analytics')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/80"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Batalkan</span>
                </button>
              )}
              <span className="text-xs text-slate-400">
                Dianalisis oleh AI Analis Performa.
              </span>
              {!loading && !hasAnyAnalysisData && (
                <span role="status" className="text-xs text-amber-200">
                  Belum bisa dianalisis: tempel data metrik di atas atau simpan satu catatan performa di bawah.
                </span>
              )}
            </div>
          </div>

        </form>
      </Card>

      {lastAnalysisForActive ? (
        <Card title="Hasil analisis terakhir">
          <p className="mb-2 text-[11px] text-slate-400">
            Profil: {formatProfileLabel(lastAnalysisForActive.profileLabel)}
          </p>
          <AgentOutput result={lastAnalysisForActive} />
        </Card>
      ) : state.lastAnalysis ? (
        <p className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">
          Hasil diagnosis terakhir milik profil lain (
          {formatProfileLabel(state.lastAnalysis.profileLabel)}), jadi tidak
          ditampilkan untuk profil aktif.
        </p>
      ) : null}


      <TechDetails summary="Atur ambang validasi niche">
      <Card
        title="Ambang Validasi Niche (Shorts)"
        description="Ambang pilihan Anda tersimpan dan dipakai validasi niche + Analis Performa. Kosongkan untuk status belum dikonfigurasi (memblokir klaim lulus, bukan lulus palsu)."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          {thresholdField('minApvPct', 'APV minimum (%)', 'Video dianggap layak kalau rata-rata ditonton minimal sekian persen dari durasinya (APV = persen durasi yang rata-rata ditonton).')}
          {thresholdField('minRetentionEarlyPct', 'Retensi 3-5 detik minimum (%)', 'Video dianggap layak kalau minimal sekian persen penonton masih menonton setelah 3–5 detik pertama.')}
          {thresholdField('maxCompetitionScore', 'Skor kompetisi maksimum', 'Makin tinggi skornya, makin ketat persaingannya. Skor dihitung aplikasi dari data sendiri, bukan skor pasar.')}
        </div>
        <p role="status" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-100">
          Status validasi niche saat ini: <strong>{nicheValidation.status === 'pass' ? 'lulus ambang niche' : nicheValidation.status === 'fail' ? 'belum lulus ambang terukur' : 'pending — belum bisa diklaim lulus'}</strong>. {nicheValidation.detail}
        </p>
      </Card>
      </TechDetails>

      {/* Tahap 3 (Langkah 14): Loop Analitik JSON (Batch 1: Mode Catat Saja) */}
      <Card
        title="Catat performa satu video"
        description="Catat angka dari YouTube Studio untuk satu video — ringkasannya otomatis dipakai sebagai konteks riset, judul, dan naskah berikutnya."
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-lg border border-sky-500/30 bg-sky-950/30 px-3 py-2 text-sky-100">
            <strong>Mode catat saja:</strong> Data hanya dicatat &amp; diringkas, belum dipakai untuk memblokir apa pun.
            Catatan yang tersimpan otomatis dipakai tombol
            &quot;Analisis Performa&quot; di atas bila kolom tempelan dikosongkan — tanpa perlu menempel ulang datanya.
          </div>

          <form onSubmit={handleAddAnalyticsEntry} className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="loop-video-title" className="block font-medium text-slate-200">
                  Judul Video
                </label>
                <input
                  id="loop-video-title"
                  type="text"
                  value={entryTitle}
                  onChange={(e) => setEntryTitle(e.target.value)}
                  placeholder="Contoh: Mengapa Jam Atom Super Presisi"
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                />
              </div>
              <SelectField
                label="Platform"
                value={entryPlatform}
                options={PROFILE_OPTIONS.platforms}
                onChange={(v) => setEntryPlatform(v as Platform)}
              />
              <div className="space-y-1">
                <label htmlFor="loop-niche" className="block font-medium text-slate-200">
                  Label Niche Video
                </label>
                <input
                  id="loop-niche"
                  type="text"
                  value={entryNiche}
                  onChange={(e) => setEntryNiche(e.target.value)}
                  placeholder="Contoh: Drama percintaan"
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                />
                <p className="text-[11px] text-slate-400">
                  Validasi niche hanya menilai catatan berlabel niche + platform yang sama dengan profil aktif.
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="space-y-1">
                <label htmlFor="loop-views" className="block text-[11px] text-slate-300">Tontonan</label>
                <input id="loop-views" type="number" min={0} value={entryViews} onChange={(e) => setEntryViews(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
              </div>
              <div className="space-y-1">
                <label htmlFor="loop-impressions" className="block text-[11px] text-slate-300">Ditampilkan</label>
                <input id="loop-impressions" type="number" min={0} value={entryImpressions} onChange={(e) => setEntryImpressions(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
              </div>
              <div className="space-y-1">
                <label htmlFor="loop-ctr" className="block text-[11px] text-slate-300">Klik / CTR (%)</label>
                <input id="loop-ctr" type="number" min={0} max={100} step={0.1} value={entryCtr} onChange={(e) => setEntryCtr(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
                <p className="text-[11px] leading-relaxed text-slate-400">CTR: dari 100 orang yang melihat thumbnail, berapa yang mengeklik.</p>
              </div>
              <div className="space-y-1">
                <label htmlFor="loop-apv" className="block text-[11px] text-slate-300">Rata-rata ditonton / APV (%)</label>
                <input id="loop-apv" type="number" min={0} max={100} step={0.1} value={entryApv} onChange={(e) => setEntryApv(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
                <p className="text-[11px] leading-relaxed text-slate-400">APV: rata-rata berapa persen durasi video yang ditonton.</p>
              </div>
              <div className="space-y-1">
                <label htmlFor="loop-ret-early" className="block text-[11px] text-slate-300">Bertahan 3–5 dtk (%)</label>
                <input id="loop-ret-early" type="number" min={0} max={100} step={0.1} value={entryRetEarly} onChange={(e) => setEntryRetEarly(e.target.value)} placeholder="Opsional" className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
                <p className="text-[11px] leading-relaxed text-slate-400">Retensi: berapa persen penonton yang masih menonton setelah 3–5 detik pertama.</p>
              </div>
              <div className="space-y-1">
                <label htmlFor="loop-dur" className="block text-[11px] text-slate-300">Durasi (detik)</label>
                <input id="loop-dur" type="number" min={1} value={entryDurationSec} onChange={(e) => setEntryDurationSec(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="loop-notes" className="block text-[11px] text-slate-300">Catatan Observasi (Opsional)</label>
              <input id="loop-notes" type="text" value={entryNotes} onChange={(e) => setEntryNotes(e.target.value)} placeholder="Mis. Hook pertanyaan angka menahan retensi 10 detik awal" className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100" />
            </div>

            {loopFormError && (
              <div role="alert" className="rounded-md border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-rose-200">
                {loopFormError}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Simpan Catatan Metrik</span>
              </button>
            </div>
          </form>

          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={showAllProfiles}
              onChange={(e) => setShowAllProfiles(e.target.checked)}
              className="h-4 w-4 accent-sky-400"
            />
            Tampilkan semua profil (ringkasan ikut mencampur semua niche)
          </label>
          {!showAllProfiles && (
            <p className="text-[11px] text-slate-400">
              Ringkasan hanya profil aktif ({currentProfileLabel(state).profileName});
              data lama tanpa label hanya ikut profil pertama.
            </p>
          )}
          {analyticsEntries.length > 0 && (
            <TechDetails summary={`Lihat daftar catatan per video (${analyticsEntries.length})`}>
            <div className="space-y-2">
              <div className="space-y-1.5">
                {analyticsEntries.map((item: VideoAnalyticsEntry) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100 truncate">{item.title}</p>
                      <p className="font-mono text-[11px] text-slate-400">
                        {label(item.platform)}{item.niche ? ` · ${item.niche}` : ' · tanpa label niche'} · {formatProfileLabel(item.profileLabel)} · {item.views.toLocaleString('id-ID')} views · CTR {item.ctrPercent}% · APV {item.avgViewPercent}%
                        {item.retentionEarlyPercent !== undefined ? ` · 3-5s ${item.retentionEarlyPercent}%` : ''}
                        {item.retention30sPercent !== undefined ? ` · 30s ${item.retention30sPercent}%` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'DELETE_ANALYTICS_ENTRY', id: item.id })}
                      aria-label={`Hapus catatan ${item.title}`}
                      className="rounded border border-rose-500/40 bg-rose-950/40 p-1.5 text-rose-200 hover:bg-rose-900/60"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            </TechDetails>
          )}

          <TechDetails summary="Lihat detail teknis">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-200">Ringkasan Loop Analitik JSON</p>
              <button
                type="button"
                onClick={() => void handleCopyAnalyticsJson()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
              >
                {copiedJson ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                )}
                <span>{copiedJson ? 'JSON Tersalin' : 'Salin JSON Ringkasan'}</span>
              </button>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
              {JSON.stringify(analyticsSummary, null, 2)}
            </pre>
          </div>
          </TechDetails>
        </div>
      </Card>
    </div>
  );
};
