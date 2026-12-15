import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, Loader2, Sparkles, XCircle } from 'lucide-react';
import type { Platform } from '../../../shared/schemas';
import {
  buildResearchContext,
  ResearchResultSchema,
} from '../../../shared/researchContext';
import {
  buildAnalyticsSummary,
  formatAnalyticsSummaryForPrompt,
} from '../../../shared/analyticsLoop';
import { label } from '../../config/labels';
import { PROFILE_OPTIONS } from '../../config/presets';
import { useAgentTask } from '../../state/agentTaskContext';
import { firstChannelProfileId, useStore } from '../../state/store';
import {
  filterByActiveProfile,
  formatProfileLabel,
  matchesActiveProfile,
} from '../../../shared/profileLabel';
import { ActiveChannelSummary } from '../components/ActiveChannelSummary';
import { Card } from '../components/Card';
import { PurposeBanner } from '../components/PurposeBanner';
import { SelectField } from '../components/FormFields';
import { TechDetails } from '../components/TechDetails';
import { Tooltip } from '../components/Tooltip';
import { AgentOutput } from '../renderers/AgentOutput';
import {
  SAMPLE_IDEAS_CALENDAR_7_DAYS,
  SAMPLE_RESEARCH_RESULT,
} from '../sampleExamples';

export const Ideas: React.FC = () => {
  const { state, dispatch } = useStore();
  const { tasks, startIdeasTask, cancelTask, clearTaskMessages } = useAgentTask();
  const ideasTask = tasks.ideas;
  const loading = ideasTask.status === 'running';
  const errorMsg = ideasTask.error ?? null;
  const statusMsg = ideasTask.statusMessage ?? null;

  const [targetPlatform, setTargetPlatform] = useState<Platform>(
    state.profile.platform ?? 'youtube_shorts'
  );
  const [topic, setTopic] = useState('');
  const [existingIdeasText, setExistingIdeasText] = useState('');
  // Contoh lokal saja (tidak disimpan sebagai hasil riset nyata).
  const [showSample, setShowSample] = useState(false);
  const prevProfilePlatformRef = useRef<Platform>(state.profile.platform ?? 'youtube_shorts');

  useEffect(() => {
    const nextDefault = state.profile.platform ?? 'youtube_shorts';
    if (prevProfilePlatformRef.current !== nextDefault) {
      prevProfilePlatformRef.current = nextDefault;
      setTargetPlatform(nextDefault);
    }
  }, [state.profile.platform]);

  const researcherConfig =
    state.modelConfigs.find((c) => c.agentId === 'researcher') ??
    state.modelConfigs[0];
  const analyticsSummary = buildAnalyticsSummary(
    filterByActiveProfile(
      state.analyticsEntries ?? [],
      (entry) => entry.profileLabel,
      state.activeChannelProfileId,
      firstChannelProfileId(state)
    )
  );
  const lastIdeasForActive =
    state.lastIdeas &&
    matchesActiveProfile(
      state.lastIdeas.profileLabel,
      state.activeChannelProfileId,
      firstChannelProfileId(state)
    )
      ? state.lastIdeas
      : undefined;
  const formattedAnalyticsSummary = formatAnalyticsSummaryForPrompt(analyticsSummary);

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    clearTaskMessages('ideas');
    const existingIdeas = existingIdeasText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    await startIdeasTask({
      agentId: 'researcher',
      mode: 'default',
      input: {
        contentMode: state.profile.contentMode,
        targetPlatform,
        topic: topic.trim() || undefined,
        profile: state.profile,
        existingIdeas: existingIdeas.length > 0 ? existingIdeas : undefined,
        ...(formattedAnalyticsSummary ? { analyticsSummary: formattedAnalyticsSummary } : {}),
      },
      profile: state.profile,
      knowledge: state.knowledge,
      config: researcherConfig,
    });
  };

  const handleSendToStudio = (ideaTitle: string) => {
    const isRefVisualActive =
      state.profile.visualStyle.mode === 'reference' ||
      (state.profile.visualStyle.mode === 'template' &&
        state.profile.visualStyle.template === 'Berdasarkan referensi kreator');
    const configuredId = state.profile.visualStyle.defaultStyleProfileId;
    const validStyleId =
      isRefVisualActive &&
      configuredId &&
      filterByActiveProfile(state.styleProfiles, (sp) => sp.profileLabel, state.activeChannelProfileId, firstChannelProfileId(state)).some((sp) => sp.id === configuredId)
        ? configuredId
        : undefined;

    // Hasil riset utuh ikut dibawa ke Studio (sudut orisinal, bukti,
    // pilar/seri), bukan cuma judul ide sebagai topik.
    const parsedResearch = ResearchResultSchema.safeParse(lastIdeasForActive?.output);
    dispatch({
      type: 'SET_DRAFT_RUN_INPUT',
      input: {
        topic: ideaTitle,
        targetPlatform,
        includeResearch: false,
        contentMode: state.profile.contentMode,
        styleProfileId: validStyleId,
        ...(parsedResearch.success
          ? {
              researchContext: buildResearchContext(
                parsedResearch.data,
                ideaTitle,
                'ideas'
              ),
            }
          : {}),
      },
    });
    dispatch({ type: 'SET_SCREEN', screen: 'studio' });
  };

  return (
    <div className="space-y-6">
      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status riset: <strong>{lastIdeasForActive ? 'Sudah ada hasil riset — pilih ide untuk dijadikan video' : 'Belum ada hasil riset untuk profil ini'}</strong>
      </p>
      <PurposeBanner
        step={4}
        tabLabel="Ide & Kalender"
        groupLabel="Ide & Rencana · langkah 4 dari 5"
        title="Pilih ide dan atur jadwal upload."
        doText={
          <>
            Lo cuma perlu <b className="text-slate-100">pencet tombol besar di bawah</b> —
            Periset yang cari celah niche, ide berperingkat, dan jadwal tayangnya. Lo tinggal
            pilih ide yang mau dibuat jadi video.
          </>
        }
        doneWhen="ide yang mau dibuat sudah dipilih dari daftar hasil riset di bawah."
        primaryAction={
          <button
            type="submit"
            form="ideas-research-form"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-6 py-3 text-sm font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{loading ? 'Sedang Meriset Ide...' : 'Hasilkan Ide & Kalender'}</span>
          </button>
        }
      />
      <Card
        title="Riset Ide, Pilar Konten & Kalender"
        description="Jalankan agent Periset untuk memetakan celah niche, seri berulang, dan ide berperingkat. Kalender slot unggah dibuat aplikasi dari ide teratas dan frekuensi unggah profil, bukan oleh Periset."
        tooltip="Anda bisa langsung menekan tombol 'Jadikan Video' pada salah satu ide hasil riset untuk mengirimkannya ke Rencana Video."
      >
        <div className="space-y-4">
          <ActiveChannelSummary currentPlatformOverride={targetPlatform} />
          {analyticsSummary.totalVideos > 0 && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-100">
              <strong>Umpan Loop Analitik Aktif ({analyticsSummary.totalVideos} video, mode: catat saja):</strong>{' '}
              Rata-rata CTR {analyticsSummary.averages.ctrPercent}%, APV {analyticsSummary.averages.avgViewPercent}%. Ringkasan otomatis dikirim ke Riset Topik.
            </div>
          )}
          <form id="ideas-research-form" onSubmit={handleRunResearch} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField
              label="Platform Target Riset"
              value={targetPlatform}
              options={PROFILE_OPTIONS.platforms}
              onChange={(v) => setTargetPlatform(v as Platform)}
              tooltip="Pilih satu platform spesifik agar format seri, durasi, dan jadwal disesuaikan dengan karakter platform tersebut."
            />

            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <label htmlFor="ideas-topic" className="text-xs font-medium text-slate-200">
                  Fokus Topik / Sub-niche (Opsional)
                </label>
                <Tooltip
                  text="Kosongkan jika ingin riset menyeluruh berdasarkan niche utama di Setup Channel."
                  label="Panduan Fokus Topik"
                />
              </div>
              <input
                id="ideas-topic"
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Contoh: Teknologi baterai masa depan atau sejarah uang kertas"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
              />
            </div>
          </div>

          <TechDetails summary="Ide lama yang sudah dibuat (opsional)">
          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <label htmlFor="existing-ideas" className="text-xs font-medium text-slate-200">
                Ide yang Sudah Pernah Dibuat (Opsional, 1 per baris)
              </label>
              <Tooltip
                text="Masukkan daftar topik lama agar Periset menghindari pengulangan sudut pembahasan yang sama."
                label="Panduan Daftar Ide Lama"
              />
            </div>
            <textarea
              id="existing-ideas"
              rows={3}
              value={existingIdeasText}
              onChange={(e) => setExistingIdeasText(e.target.value)}
              placeholder="Contoh:&#10;Kenapa jam atom sangat akurat&#10;Cara kerja GPS tanpa internet"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <TechDetails summary="Lihat detail teknis">
            <span className="text-xs text-slate-400">
              Provider aktif: {label(researcherConfig.providerId)} ·{' '}
              <span className="font-mono">{researcherConfig.model}</span>
              {researcherConfig.useSearch && researcherConfig.providerId !== 'mock'
                ? ' · Pencarian Web Aktif'
                : ''}
            </span>
            </TechDetails>
            <div className="flex flex-wrap items-center gap-2">
              {loading && (
                <button
                  type="button"
                  onClick={() => cancelTask('ideas')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/80"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Batalkan</span>
                </button>
              )}
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{loading ? 'Sedang Meriset Ide...' : 'Hasilkan Ide & Kalender'}</span>
              </button>
            </div>
          </div>
        </form>
        </div>
      </Card>

      {lastIdeasForActive ? (
        <Card
          title="Hasil Riset Terakhir"
          description="Klik 'Jadikan Video' pada ide manapun untuk langsung mengisi Rencana Video tanpa mengulang langkah riset."
        >
          <p className="mb-2 text-[11px] text-slate-400">
            Profil: {formatProfileLabel(lastIdeasForActive.profileLabel)}
          </p>
          <AgentOutput
            result={lastIdeasForActive}
            onSelectIdeaForVideo={handleSendToStudio}
            researchCalendarContext={{
              postingFrequency: state.profile.postingFrequency,
              customPostingFrequency: state.profile.customPostingFrequency,
              platform: targetPlatform,
            }}
          />
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <Lightbulb className="h-6 w-6 text-slate-500" aria-hidden="true" />
            <p>
              {state.lastIdeas
                ? `Hasil riset terakhir milik profil lain (${formatProfileLabel(state.lastIdeas.profileLabel)}), jadi tidak ditampilkan untuk profil aktif. Jalankan riset untuk profil ini.`
                : 'Belum ada hasil riset ide. Isi formulir di atas lalu klik "Hasilkan Ide & Kalender".'}
            </p>
          </div>
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 space-y-3">
            <p>
              <span className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-slate-950">CONTOH</span>{' '}
              <span className="text-sm font-semibold text-slate-100">Kalender contoh 7 hari — bukan data nyata</span>
            </p>
            <p className="text-xs leading-relaxed text-slate-300">
              Ini contoh tampilan kalender dari ide drama “Chat Terakhir”. Tekan “Coba contoh ini” untuk melihat isi riset contohnya (ide + kalender) tanpa menyimpan apa pun sebagai hasil riset nyata.
            </p>
            <ul className="space-y-1.5 text-xs text-slate-200">
              {SAMPLE_IDEAS_CALENDAR_7_DAYS.map((slot) => (
                <li key={slot.day} className="flex gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <span className="w-14 shrink-0 font-semibold text-amber-200">{slot.day}</span>
                  <span>{slot.topic}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowSample((v) => !v)}
                className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
              >
                {showSample ? 'Tutup contoh' : 'Coba contoh ini'}
              </button>
            </div>
            {showSample && (
              <div className="space-y-2 rounded-xl border border-amber-500/40 bg-slate-950/60 p-3">
                <p className="text-xs font-semibold text-amber-200">
                  Pratinjau contoh — bukan hasil riset nyata, tidak tersimpan.
                </p>
                <AgentOutput
                  result={{
                    agentId: 'researcher',
                    output: SAMPLE_RESEARCH_RESULT,
                    model: 'contoh',
                    providerId: 'mock',
                    isMock: true,
                    latencyMs: 0,
                  }}
                  onSelectIdeaForVideo={handleSendToStudio}
                  researchCalendarContext={{
                    postingFrequency: state.profile.postingFrequency,
                    customPostingFrequency: state.profile.customPostingFrequency,
                    platform: targetPlatform,
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
