import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { MAX_AUDIT_VIDEOS } from '../../../shared/constants';
import type { AuditVideoItem } from '../../../shared/agentInputs';
import type { OrchestratorOutput, PackagingOutput } from '../../../shared/agentSchemas';
import type { AuditHistoryEntry, Platform } from '../../../shared/schemas';
import { label } from '../../config/labels';
import { PROFILE_OPTIONS } from '../../config/presets';
import { useAgentTask } from '../../state/agentTaskContext';
import { firstChannelProfileId, useStore } from '../../state/store';
import {
  filterByActiveProfile,
  formatProfileLabel,
  matchesActiveProfile,
} from '../../../shared/profileLabel';
import { Card } from '../components/Card';
import { SelectField } from '../components/FormFields';
import { TechDetails } from '../components/TechDetails';
import { Tooltip } from '../components/Tooltip';
import { AgentOutput } from '../renderers/AgentOutput';
import { auditVerdict, type AuditVerdict } from '../renderers/AuditView';

function verdictTextForEntry(entry: AuditHistoryEntry): string {
  const out = entry.result.output as
    | { findings?: unknown; perVideo?: unknown }
    | null
    | undefined;
  if (!out || !Array.isArray(out.findings) || !Array.isArray(out.perVideo)) {
    return 'hasil tidak bisa dibaca';
  }
  const verdict = auditVerdict(out as Parameters<typeof auditVerdict>[0]);
  return verdict.passed
    ? 'Lolos (dari ringkasan teks)'
    : `Belum lolos — ${verdict.seriousCount + verdict.highRiskVideoCount} masalah serius`;
}

export const Audit: React.FC = () => {
  const { state } = useStore();
  const [showAllProfiles, setShowAllProfiles] = useState(false);
  const visibleStyleProfiles = filterByActiveProfile(
    state.styleProfiles,
    (sp) => sp.profileLabel,
    state.activeChannelProfileId,
    firstChannelProfileId(state)
  );
  const { tasks, startAuditTask, cancelTask, clearTaskMessages } = useAgentTask();
  const auditTask = tasks.audit;
  const loading = auditTask.status === 'running';

  const historyItems = useMemo(() => {
    const scopedHistory = showAllProfiles
      ? state.history
      : filterByActiveProfile(
          state.history,
          (entry) => entry.profileLabel ?? entry.input.profileLabel,
          state.activeChannelProfileId,
          firstChannelProfileId(state)
        );
    return scopedHistory.slice(0, MAX_AUDIT_VIDEOS).map((entry) => {
      const pkg = entry.run.steps.packaging.result?.output as
        | PackagingOutput
        | undefined;
      const orch = entry.run.steps.orchestrator.result?.output as
        | OrchestratorOutput
        | undefined;
      const title =
        pkg?.titles?.[entry.selection.titleIndex] ??
        pkg?.titles?.[0] ??
        entry.input.topic;
      const summary =
        orch?.finalSummary ??
        `Topik: ${entry.input.topic}. Status paket: ${label(entry.run.status)}.`;

      return {
        id: entry.id,
        profileLabel: entry.profileLabel ?? entry.input.profileLabel,
        item: {
          title,
          summary,
          platform: entry.input.targetPlatform,
          date: entry.createdAt.slice(0, 10),
        } satisfies AuditVideoItem,
      };
    });
  }, [state.history, showAllProfiles, state.activeChannelProfileId, state.channelProfiles]);

  const [excludedHistoryIds, setExcludedHistoryIds] = useState<string[]>([]);
  const [manualItems, setManualItems] = useState<AuditVideoItem[]>([]);
  const [manualTitle, setManualTitle] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [manualPlatform, setManualPlatform] = useState<Platform>(
    state.profile.platform ?? 'youtube_shorts'
  );
  const [manualDate, setManualDate] = useState(() => new Date().toISOString().slice(0, 10));
  const isRefVisualActive =
    state.profile.visualStyle.mode === 'reference' ||
    (state.profile.visualStyle.mode === 'template' &&
      state.profile.visualStyle.template === 'Berdasarkan referensi kreator');

  const defaultStyleId =
    isRefVisualActive &&
    state.profile.visualStyle.defaultStyleProfileId &&
    visibleStyleProfiles.some((sp) => sp.id === state.profile.visualStyle.defaultStyleProfileId)
      ? state.profile.visualStyle.defaultStyleProfileId
      : '';

  const [styleProfileId, setStyleProfileId] = useState<string>(defaultStyleId);

  const effectiveStyleProfileId =
    styleProfileId && visibleStyleProfiles.some((sp) => sp.id === styleProfileId)
      ? styleProfileId
      : '';

  const [localError, setLocalError] = useState<string | null>(null);
  const errorMsg = localError ?? auditTask.error ?? null;
  const statusMsg = auditTask.statusMessage ?? null;
  const prevProfilePlatformRef = useRef<Platform>(state.profile.platform ?? 'youtube_shorts');
  const prevDefaultStyleIdRef = useRef<string>(defaultStyleId);

  useEffect(() => {
    const nextPlatform = state.profile.platform ?? 'youtube_shorts';
    if (prevProfilePlatformRef.current !== nextPlatform) {
      prevProfilePlatformRef.current = nextPlatform;
      setManualPlatform(nextPlatform);
    }
  }, [state.profile.platform]);

  useEffect(() => {
    if (prevDefaultStyleIdRef.current !== defaultStyleId) {
      prevDefaultStyleIdRef.current = defaultStyleId;
      setStyleProfileId(defaultStyleId);
    }
  }, [defaultStyleId]);

  useEffect(() => {
    if (styleProfileId && effectiveStyleProfileId !== styleProfileId) {
      setStyleProfileId('');
    }
  }, [styleProfileId, effectiveStyleProfileId]);

  const includedHistory = historyItems.filter(
    (h) => !excludedHistoryIds.includes(h.id)
  );
  const combinedVideos: AuditVideoItem[] = [
    ...includedHistory.map((h) => h.item),
    ...manualItems,
  ].slice(0, MAX_AUDIT_VIDEOS);

  const complianceConfig =
    state.modelConfigs.find((c) => c.agentId === 'compliance') ??
    state.modelConfigs[0];

  const toggleHistoryItem = (id: string) => {
    setExcludedHistoryIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddManual = () => {
    setLocalError(null);
    clearTaskMessages('audit');
    if (!manualTitle.trim() || !manualSummary.trim()) {
      setLocalError('Isi judul dan ringkasan video manual sebelum menambahkan.');
      return;
    }
    if (includedHistory.length + manualItems.length >= MAX_AUDIT_VIDEOS) {
      setLocalError(`Maksimal ${MAX_AUDIT_VIDEOS} video dalam satu kali Audit Konten.`);
      return;
    }
    setManualItems((prev) => [
      ...prev,
      {
        title: manualTitle.trim(),
        summary: manualSummary.trim(),
        platform: manualPlatform,
        date: manualDate || new Date().toISOString().slice(0, 10),
      },
    ]);
    setManualTitle('');
    setManualSummary('');
  };

  const handleRunAudit = async () => {
    setLocalError(null);
    clearTaskMessages('audit');
    if (combinedVideos.length === 0) {
      setLocalError(
        'Pilih minimal 1 video dari riwayat atau tambahkan entri manual untuk diaudit.'
      );
      return;
    }

    const activeStyle = effectiveStyleProfileId
      ? visibleStyleProfiles.find((sp) => sp.id === effectiveStyleProfileId)
      : undefined;

    await startAuditTask({
      agentId: 'compliance',
      mode: 'audit',
      input: {
        videos: combinedVideos,
        activeStyleReferenceIds: activeStyle?.referenceIds,
      },
      profile: state.profile,
      styleProfile: activeStyle,
      knowledge: state.knowledge,
      config: complianceConfig,
    });
  };

  const lastAuditForActive =
    state.lastAudit &&
    matchesActiveProfile(
      state.lastAudit.profileLabel,
      state.activeChannelProfileId,
      firstChannelProfileId(state)
    )
      ? state.lastAudit
      : null;

  const lastAuditVerdict: AuditVerdict | null = useMemo(() => {
    if (!lastAuditForActive) return null;
    const out = lastAuditForActive.output as
      | { findings?: unknown; perVideo?: unknown }
      | null
      | undefined;
    if (!out || !Array.isArray(out.findings) || !Array.isArray(out.perVideo)) {
      return null;
    }
    return auditVerdict(out as Parameters<typeof auditVerdict>[0]);
  }, [lastAuditForActive]);

  const auditStatusText = !state.lastAudit
    ? 'Belum diaudit — pilih video di bawah lalu tekan Jalankan Audit.'
    : !lastAuditForActive
      ? 'Hasil terakhir milik profil lain, jadi belum ada hasil untuk profil ini.'
      : lastAuditVerdict === null
        ? 'Hasil terakhir tidak bisa dibaca — jalankan audit ulang.'
        : lastAuditVerdict.passed
          ? 'Sudah diaudit — Lolos (dinilai dari ringkasan teks saja, bukan video sungguhan).'
          : `Sudah diaudit — Belum lolos (dinilai dari ringkasan teks), ada ${lastAuditVerdict.seriousCount + lastAuditVerdict.highRiskVideoCount} masalah serius yang perlu diperbaiki.`;

  // Riwayat audit profil aktif (terbaru dulu): hasil lama tetap tersimpan
  // lengkap dengan daftar video yang diaudit + tanggalnya.
  const auditHistoryForActive = useMemo(
    () =>
      (state.auditHistory ?? []).filter((entry) =>
        matchesActiveProfile(
          entry.profileLabel,
          state.activeChannelProfileId,
          firstChannelProfileId(state)
        )
      ),
    [state.auditHistory, state.activeChannelProfileId, state.channelProfiles]
  );
  const latestAuditEntry = auditHistoryForActive[0] ?? null;
  const olderAuditEntries = auditHistoryForActive.slice(1);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-lg font-bold text-slate-100">Cek video sebelum tayang</h1>
        <p className="text-xs leading-relaxed text-slate-400">
          Periksa kumpulan video sebelum diunggah — apakah polanya terlalu mirip
          atau ada risiko konten tidak autentik.
        </p>
      </header>

      {/* Tab ini buat apa */}
      <div className="rounded-xl border border-sky-500/30 bg-sky-950/40 px-4 py-3.5 text-xs leading-relaxed text-sky-100">
        <p className="text-sm font-semibold text-sky-50">Tab ini buat apa?</p>
        <p className="mt-1">
          Ngecek video kamu sebelum diunggah — apakah polanya terlalu mirip satu
          sama lain atau ada risiko konten tidak autentik. Pilih video di bawah,
          lalu tekan satu tombol: <strong>Jalankan Audit</strong>.
        </p>
        <p className="mt-2">
          <strong>Selesai kalau:</strong> muncul hasil &ldquo;Lolos (dari
          ringkasan teks)&rdquo; — itu baru penilaian ringkasan teks, bukan
          video sungguhan; tetap tonton videonya sebelum tayang. Kalau
          &ldquo;Belum lolos&rdquo;, perbaiki masalah yang disebut di hasil.
        </p>
      </div>

      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status audit: <strong>{auditStatusText}</strong> ({combinedVideos.length} dari maks {MAX_AUDIT_VIDEOS} video dipilih: {includedHistory.length} dari riwayat + {manualItems.length} manual)
      </p>

      {/* Tombol utama di atas */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={loading || combinedVideos.length === 0}
          onClick={handleRunAudit}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {loading
              ? 'Mengaudit Video...'
              : `Jalankan Audit (${combinedVideos.length} Video)`}
          </span>
        </button>
        {loading && (
          <button
            type="button"
            onClick={() => cancelTask('audit')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/80"
          >
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <span>Batalkan</span>
          </button>
        )}
        <span className="text-xs text-slate-400">
          Diperiksa oleh AI Pemeriksa Kepatuhan.
        </span>
      </div>

      <Card
        title={`Video yang akan dicek (${combinedVideos.length}/${MAX_AUDIT_VIDEOS})`}
        description="Otomatis memakai sampai 10 video terakhir dari Riwayat Rencana Video, atau tambah video manual di bawah."
        tooltip="Audit memeriksa apakah pola video terlalu mirip dan apakah ada risiko konten tidak autentik."
      >
        <div className="space-y-5">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={showAllProfiles}
              onChange={(e) => setShowAllProfiles(e.target.checked)}
              className="h-4 w-4 accent-sky-400"
            />
            Tampilkan riwayat semua profil (audit ikut mencampur niche)
          </label>
          {/* Daftar dari Riwayat */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Dari Riwayat Rencana Video ({includedHistory.length}/{historyItems.length} dipilih)
              </h3>
              <Tooltip
                text="Centang video riwayat yang ingin disertakan ke audit kali ini."
                label="Panduan Video Riwayat"
              />
            </div>

            {historyItems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
                Belum ada riwayat run di Rencana Video. Anda tetap dapat menempel video secara manual di bawah.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {historyItems.map(({ id, item, profileLabel }) => {
                  const checked = !excludedHistoryIds.includes(id);
                  return (
                    <label
                      key={id}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-xs transition-colors cursor-pointer ${
                        checked
                          ? 'border-sky-500/40 bg-sky-500/5'
                          : 'border-slate-800 bg-slate-950/50 opacity-65'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleHistoryItem(id)}
                        className="mt-0.5 h-4 w-4 accent-sky-400"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="font-semibold text-slate-100">{item.title}</p>
                        <p className="text-slate-400">
                          {label(item.platform)} · {item.date} ·{' '}
                          {formatProfileLabel(profileLabel)}
                        </p>
                        <p className="text-slate-300 line-clamp-2">{item.summary}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <TechDetails summary="Tambah video manual / eksternal">
          {/* Tambah Manual */}
          <div className="space-y-3 border-t border-slate-800/80 pt-4">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Tambah Video Manual / Eksternal ({manualItems.length})
              </h3>
              <Tooltip
                text="Gunakan bagian ini untuk mengaudit video lama yang dibuat di luar aplikasi."
                label="Panduan Tambah Video Manual"
              />
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <input
                type="text"
                aria-label="Judul video manual"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Judul video..."
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <select
                aria-label="Platform video manual"
                value={manualPlatform}
                onChange={(e) => setManualPlatform(e.target.value as Platform)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              >
                {PROFILE_OPTIONS.platforms.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Tanggal video manual"
                value={manualDate}
                onChange={(e) => setManualDate(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                aria-label="Ringkasan konsep video manual"
                value={manualSummary}
                onChange={(e) => setManualSummary(e.target.value)}
                placeholder="Ringkasan singkat isi, pola pembuka, dan gaya visual video..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={handleAddManual}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tambah ke Daftar</span>
              </button>
            </div>

            {manualItems.length > 0 && (
              <div className="space-y-1.5">
                {manualItems.map((m, idx) => (
                  <div
                    key={`man-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-slate-100">{m.title}</span>
                      <span className="ml-2 text-slate-400">
                        ({label(m.platform)} · {m.date})
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Hapus ${m.title}`}
                      onClick={() =>
                        setManualItems((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          </TechDetails>

          <TechDetails summary="Pengaturan lanjutan (opsional)">
          <div className="grid gap-4 md:grid-cols-2 pt-1">
            <SelectField
              label="Profil Gaya Referensi yang Dibandingkan (Opsional)"
              value={effectiveStyleProfileId}
              options={[
                { value: '', label: 'Tidak membandingkan profil gaya khusus' },
                ...visibleStyleProfiles.map((sp) => ({
                  value: sp.id,
                  label: sp.name,
                })),
              ]}
              onChange={setStyleProfileId}
              tooltip="Jika dipilih, audit juga memeriksa apakah kumpulan video terlalu bergantung pada satu referensi gaya."
            />
          </div>
          </TechDetails>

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

        </div>
      </Card>

      {state.lastAudit &&
      matchesActiveProfile(
        state.lastAudit.profileLabel,
        state.activeChannelProfileId,
        firstChannelProfileId(state)
      ) ? (
        <Card title="Hasil cek terakhir">
          <p className="mb-2 text-[11px] text-slate-400">
            Profil: {formatProfileLabel(state.lastAudit.profileLabel)}
            {latestAuditEntry
              ? ` · Diaudit: ${latestAuditEntry.createdAt.slice(0, 10)}`
              : ' · Tanggal audit tidak tercatat (audit lama, sebelum riwayat disimpan)'}
          </p>
          {latestAuditEntry ? (
            <div className="mb-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-xs font-semibold text-slate-200">
                Video yang diaudit ({latestAuditEntry.videos.length})
              </p>
              <ul className="mt-1.5 space-y-1">
                {latestAuditEntry.videos.map((video, idx) => (
                  <li
                    key={`${video.title}-${idx}`}
                    className="text-xs text-slate-300"
                  >
                    <span className="font-medium text-slate-100">{video.title}</span>
                    <span className="text-slate-400">
                      {' '}
                      · {label(video.platform)} · {video.date}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-2 text-[11px] text-amber-100">
              Daftar video yang diaudit tidak tercatat untuk hasil ini (audit
              lama, sebelum riwayat disimpan).
            </p>
          )}
          <AgentOutput result={state.lastAudit} mode="audit" />
        </Card>
      ) : state.lastAudit ? (
        <p className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">
          Hasil audit terakhir milik profil lain (
          {formatProfileLabel(state.lastAudit.profileLabel)}), jadi tidak
          ditampilkan untuk profil aktif.
        </p>
      ) : null}

      {olderAuditEntries.length > 0 && (
        <Card
          title={`Riwayat audit (${olderAuditEntries.length})`}
          description="Hasil audit sebelumnya — tidak tertimpa saat audit dijalankan ulang."
        >
          <div className="space-y-2">
            {olderAuditEntries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
              >
                <p className="text-xs text-slate-200">
                  <span className="font-semibold">{entry.createdAt.slice(0, 10)}</span>
                  <span className="text-slate-400">
                    {' '}
                    · {entry.videos.length} video · {verdictTextForEntry(entry)}
                  </span>
                </p>
                <ul className="mt-1 space-y-0.5">
                  {entry.videos.map((video, idx) => (
                    <li key={`${video.title}-${idx}`} className="text-[11px] text-slate-400">
                      {video.title} · {label(video.platform)} · {video.date}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};
