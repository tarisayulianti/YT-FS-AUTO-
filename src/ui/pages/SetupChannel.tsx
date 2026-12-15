import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CopyPlus, Palette, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import type { ChannelProfile, Platform } from '../../../shared/schemas';
import {
  CONTENT_MODE_OPTIONS,
  type ContentMode,
} from '../../../shared/contentMode';
import {
  isDefaultSensitiveNiche,
  PROFILE_OPTIONS,
  PROFILE_PRESETS,
} from '../../config/presets';
import { activeProfileStatus, firstChannelProfileId, useStore } from '../../state/store';
import { EMPTY_CHANNEL_PROFILE } from '../../../shared/channelProfiles';
import { filterByActiveProfile, nicheLabelOfProfile } from '../../../shared/profileLabel';
import { MAX_CHANNEL_PROFILES, MAX_USER_PROFILE_PRESETS } from '../../../shared/schemas';
import { Card } from '../components/Card';
import { ChipGroup, SelectField } from '../components/FormFields';
import { PurposeBanner } from '../components/PurposeBanner';
import { StyleReferenceAnalyzerForm } from '../components/StyleReferenceAnalyzerForm';
import { TechDetails } from '../components/TechDetails';
import { Tooltip } from '../components/Tooltip';

export const SetupChannel: React.FC = () => {
  const { state, dispatch } = useStore();
  const [form, setForm] = useState<ChannelProfile>(() => structuredClone(state.profile));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [showInlineRefExtractor, setShowInlineRefExtractor] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [creatingFirstProfile, setCreatingFirstProfile] = useState(false);
  const [renameProfileName, setRenameProfileName] = useState('');
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [confirmDeletePresetId, setConfirmDeletePresetId] = useState<string | null>(null);
  const forceSyncNextProfileRef = useRef(false);
  // Cache gaya hanya milik profil aktif (data lama tanpa label: profil pertama).
  const visibleStyleProfiles = filterByActiveProfile(
    state.styleProfiles,
    (sp) => sp.profileLabel,
    state.activeChannelProfileId,
    firstChannelProfileId(state)
  );
  const [externalProfileUpdate, setExternalProfileUpdate] = useState<ChannelProfile | null>(null);

  const formRef = useRef<ChannelProfile>(form);
  formRef.current = form;
  const lastSyncedProfileJsonRef = useRef<string>(JSON.stringify(state.profile));
  const platformLabelId = useId();
  const contentModeLabelId = useId();
  const visualModeLabelId = useId();
  const platformBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const contentModeBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const visualModeBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Sinkronkan form bila state.profile berubah dari luar; jangan menimpa suntingan yang belum disimpan (W-06)
  useEffect(() => {
    const incomingJson = JSON.stringify(state.profile);
    if (incomingJson === lastSyncedProfileJsonRef.current) {
      return;
    }
    const hasLocalUnsavedEdits =
      JSON.stringify(formRef.current) !== lastSyncedProfileJsonRef.current;
    if (forceSyncNextProfileRef.current) {
      forceSyncNextProfileRef.current = false;
      lastSyncedProfileJsonRef.current = incomingJson;
      setExternalProfileUpdate(null);
      setForm(structuredClone(state.profile));
      return;
    }
    if (hasLocalUnsavedEdits) {
      setExternalProfileUpdate(structuredClone(state.profile));
      return;
    }
    lastSyncedProfileJsonRef.current = incomingJson;
    setExternalProfileUpdate(null);
    setForm(structuredClone(state.profile));
  }, [state.profile]);

  // Pastikan defaultStyleProfileId valid dan tidak tersimpan undefined saat mode reference aktif
  useEffect(() => {
    if (form.visualStyle.mode === 'reference') {
      const hasValid =
        Boolean(form.visualStyle.defaultStyleProfileId) &&
        visibleStyleProfiles.some((sp) => sp.id === form.visualStyle.defaultStyleProfileId);
      if (!hasValid) {
        const nextId = visibleStyleProfiles[0]?.id;
        if (form.visualStyle.defaultStyleProfileId !== nextId) {
          setForm((p) => ({
            ...p,
            visualStyle: {
              ...p.visualStyle,
              defaultStyleProfileId: nextId,
            },
          }));
        }
      }
    } else if (
      form.visualStyle.defaultStyleProfileId &&
      !visibleStyleProfiles.some((sp) => sp.id === form.visualStyle.defaultStyleProfileId)
    ) {
      setForm((p) => ({
        ...p,
        visualStyle: {
          ...p.visualStyle,
          defaultStyleProfileId: undefined,
        },
      }));
    }
  }, [form.visualStyle.mode, form.visualStyle.defaultStyleProfileId, visibleStyleProfiles]);

  const isPresetSensitive = isDefaultSensitiveNiche(form.niche);
  const effectiveSensitive = isPresetSensitive || form.sensitiveNiche;
  const hasUnsavedChanges = JSON.stringify(form) !== JSON.stringify(state.profile);
  // Status tersimpan dari sumber yang sama dengan banner + kartu profil +
  // header niche (workspace aktif), bukan dari form saja: form yang sama
  // dengan profil bawaan tetap "Belum disimpan" bila profil aktif belum
  // pernah disimpan.
  const profileStatus = activeProfileStatus(state);
  const savedStatusLabel = hasUnsavedChanges
    ? 'Belum disimpan — ada perubahan'
    : profileStatus.configured
      ? 'Sudah disimpan'
      : 'Belum disimpan';

  const activeProfileName =
    state.channelProfiles.find((w) => w.id === state.activeChannelProfileId)?.name ?? '-';
  const platformLabel =
    PROFILE_OPTIONS.platforms.find((p) => p.value === form.platform)?.label ?? form.platform;
  const contentModeLabel =
    CONTENT_MODE_OPTIONS.find((o) => o.value === form.contentMode)?.label ?? form.contentMode;
  const frequencyLabel = form.customPostingFrequency?.trim() || form.postingFrequency;
  const validSelectedProfileId =
    form.visualStyle.defaultStyleProfileId &&
    visibleStyleProfiles.some((sp) => sp.id === form.visualStyle.defaultStyleProfileId)
      ? form.visualStyle.defaultStyleProfileId
      : visibleStyleProfiles[0]?.id ?? '';

  const validCreatorLinkedProfileId =
    form.visualStyle.defaultStyleProfileId &&
    visibleStyleProfiles.some((sp) => sp.id === form.visualStyle.defaultStyleProfileId)
      ? form.visualStyle.defaultStyleProfileId
      : '';

  const applyPreset = (presetIndex: number) => {
    const preset = PROFILE_PRESETS[presetIndex];
    if (!preset) return;
    setForm(structuredClone(preset.profile));
    setSavedNotice(null);
    setErrorNotice(null);
  };

  const makeId = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const handleAddProfile = () => {
    if (state.channelProfiles.length >= MAX_CHANNEL_PROFILES) return;
    forceSyncNextProfileRef.current = true;
    dispatch({
      type: 'ADD_CHANNEL_PROFILE',
      workspace: {
        id: makeId('profile'),
        name:
          newProfileName.trim() ||
          `Profil ${state.channelProfiles.length + 1}`,
        profile: structuredClone(EMPTY_CHANNEL_PROFILE),
        configured: false,
      },
    });
    setNewProfileName('');
    setSavedNotice('Profil channel baru dibuat dan aktif. Isi setup-nya lalu simpan.');
    setErrorNotice(null);
  };

  const handleSwitchProfile = (id: string) => {
    if (id === state.activeChannelProfileId) return;
    forceSyncNextProfileRef.current = true;
    dispatch({ type: 'SWITCH_CHANNEL_PROFILE', id });
    setSavedNotice(null);
    setErrorNotice(null);
  };

  const handleDuplicateProfile = (id: string) => {
    if (state.channelProfiles.length >= MAX_CHANNEL_PROFILES) return;
    forceSyncNextProfileRef.current = true;
    dispatch({ type: 'DUPLICATE_CHANNEL_PROFILE', id, newId: makeId('profile') });
    setSavedNotice('Profil diduplikat dan salinannya sekarang aktif.');
    setErrorNotice(null);
  };

  const handleDeleteProfile = (id: string) => {
    if (id === state.activeChannelProfileId) {
      forceSyncNextProfileRef.current = true;
    }
    dispatch({ type: 'DELETE_CHANNEL_PROFILE', id });
    setConfirmDeleteProfileId(null);
    setSavedNotice('Profil channel terhapus. Data berlabel profil itu tetap tersimpan dengan labelnya.');
  };

  const handleRenameActiveProfile = () => {
    const name = renameProfileName.trim();
    if (!name) return;
    dispatch({
      type: 'RENAME_CHANNEL_PROFILE',
      id: state.activeChannelProfileId,
      name,
    });
    setRenameProfileName('');
    setSavedNotice(`Nama profil aktif diganti menjadi "${name}".`);
  };

  const handleSaveUserPreset = () => {
    const name = presetName.trim();
    if (!name) {
      setErrorNotice('Isi nama preset dulu sebelum menyimpan preset sendiri.');
      return;
    }
    if (state.userProfilePresets.length >= MAX_USER_PROFILE_PRESETS) {
      setErrorNotice(`Preset sendiri sudah mencapai batas ${MAX_USER_PROFILE_PRESETS}. Hapus preset lama dulu.`);
      return;
    }
    dispatch({
      type: 'SAVE_USER_PROFILE_PRESET',
      preset: {
        id: makeId('preset-user'),
        name,
        description: `Preset sendiri dari form Setup Channel (${nicheLabelOfProfile(form)}).`,
        profile: structuredClone(form),
      },
    });
    setPresetName('');
    setErrorNotice(null);
    setSavedNotice(`Preset "${name}" tersimpan dan bisa dipakai lagi kapan pun.`);
  };

  const handleNicheChange = (niche: string) => {
    const autoSensitive = isDefaultSensitiveNiche(niche);
    setForm((prev) => ({
      ...prev,
      niche,
      sensitiveNiche: autoSensitive ? true : niche === 'Lainnya' ? prev.sensitiveNiche : false,
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorNotice(null);
    setSavedNotice(null);

    if (!form.niche.trim() || !form.language.trim() || !form.tone.trim() ||
        !form.audience.ageRange.trim() || !form.audience.level.trim() ||
        !form.postingFrequency.trim() || !form.targetDuration.trim() || !form.voiceType.trim()) {
      setErrorNotice('Lengkapi dulu niche, bahasa, nada, audiens, frekuensi, durasi, dan jenis suara sebelum menyimpan.');
      return;
    }
    if (form.niche === 'Lainnya' && !form.customNiche?.trim()) {
      setErrorNotice('Isi nama niche kustom karena Anda memilih opsi Lainnya.');
      return;
    }

    if (form.audience.interests.length === 0) {
      setErrorNotice('Pilih minimal satu minat audiens.');
      return;
    }
    if (
      form.visualStyle.mode === 'template' &&
      form.visualStyle.template === 'Lainnya' &&
      !form.visualStyle.customTemplate?.trim()
    ) {
      setErrorNotice('Isi deskripsi template gaya visual kustom karena Anda memilih opsi Lainnya.');
      return;
    }
    if (
      form.visualStyle.mode === 'template' &&
      form.visualStyle.template === 'Berdasarkan referensi kreator' &&
      !form.visualStyle.customTemplate?.trim() &&
      !validCreatorLinkedProfileId
    ) {
      setErrorNotice(
        'Isi link/catatan referensi kreator atau ekstrak/pilih Profil Gaya di bawah.'
      );
      return;
    }
    if (form.visualStyle.mode === 'reference' && !validSelectedProfileId) {
      setErrorNotice(
        'Analisis dan simpan minimal 1 Profil Gaya di bagian Gaya Visual Bawaan Channel sebelum menyimpan mode Profil Referensi Gaya.'
      );
      return;
    }

    const normalized: ChannelProfile = {
      ...form,
      sensitiveNiche: effectiveSensitive,
      visualStyle: {
        ...form.visualStyle,
        defaultStyleProfileId:
          form.visualStyle.mode === 'reference'
            ? validSelectedProfileId || undefined
            : form.visualStyle.template === 'Berdasarkan referensi kreator'
            ? validCreatorLinkedProfileId || undefined
            : undefined,
      },
    };
    lastSyncedProfileJsonRef.current = JSON.stringify(normalized);
    setExternalProfileUpdate(null);
    dispatch({ type: 'SET_PROFILE', profile: normalized });
    setForm(normalized);
    setSavedNotice(
      'Profil channel berhasil disimpan. Seluruh agent akan menyesuaikan konteks ini.'
    );
  };

  const handleLoadExternalProfile = () => {
    if (!externalProfileUpdate) return;
    const next = structuredClone(externalProfileUpdate);
    lastSyncedProfileJsonRef.current = JSON.stringify(next);
    setForm(next);
    setExternalProfileUpdate(null);
    setSavedNotice(null);
    setErrorNotice(null);
  };

  const handleKeepLocalEdits = () => {
    if (externalProfileUpdate) {
      lastSyncedProfileJsonRef.current = JSON.stringify(externalProfileUpdate);
    }
    setExternalProfileUpdate(null);
  };

  const handlePlatformKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const opts = PROFILE_OPTIONS.platforms;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % opts.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + opts.length) % opts.length;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    setForm((p) => ({ ...p, platform: opts[nextIdx!].value as Platform }));
    platformBtnRefs.current[nextIdx]?.focus();
  };

  const handleContentModeKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const opts = CONTENT_MODE_OPTIONS;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % opts.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + opts.length) % opts.length;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    setForm((prev) => ({ ...prev, contentMode: opts[nextIdx!].value }));
    contentModeBtnRefs.current[nextIdx]?.focus();
  };

  const handleVisualModeKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const modes = ['template', 'reference'] as const;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % modes.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + modes.length) % modes.length;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const targetMode = modes[nextIdx];
    if (targetMode === 'template') {
      setForm((p) => ({
        ...p,
        visualStyle: { ...p.visualStyle, mode: 'template' },
      }));
    } else {
      setForm((p) => ({
        ...p,
        visualStyle: {
          ...p.visualStyle,
          mode: 'reference',
          defaultStyleProfileId:
            p.visualStyle.defaultStyleProfileId &&
            visibleStyleProfiles.some((sp) => sp.id === p.visualStyle.defaultStyleProfileId)
              ? p.visualStyle.defaultStyleProfileId
              : visibleStyleProfiles[0]?.id,
        },
      }));
    }
    visualModeBtnRefs.current[nextIdx]?.focus();
  };

  if (state.channelProfiles.length === 0 && !creatingFirstProfile) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">Atur channel kamu</h1>
          <p className="mt-0.5 text-xs text-slate-400">Belum ada profil channel.</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-5 py-6 space-y-4">
          <p className="text-sm font-semibold text-slate-100">Belum ada profil channel</p>
          <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-slate-300">
            <li>Klik tombol di bawah untuk membuat profil pertama.</li>
            <li>Isi niche/topik, penonton, dan platform channel kamu sendiri.</li>
            <li>Simpan — sesudah itu semua agent mengikuti profil itu.</li>
          </ol>
          <button
            type="button"
            onClick={() => setCreatingFirstProfile(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-6 py-3 text-sm font-bold text-slate-950 hover:bg-sky-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Buat Profil Channel pertama
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">Atur channel kamu</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Isi sekali — semua agent ikut pengaturan ini saat membuat video.
          </p>
        </div>
      </div>
      <PurposeBanner
        step={2}
        tabLabel="Setup Channel"
        groupLabel="Persiapan · langkah 2 dari 5"
        title="Isi data channel lo."
        doText={
          <>
            Isi <b className="text-slate-100">sekali saja di awal</b>: nama channel, topiknya,
            penontonnya siapa. Semua video berikutnya ngikutin data ini, jadi nggak perlu
            jelasin ulang tiap bikin video.
          </>
        }
        doneWhen="data di bawah sudah benar, lalu pencet tombol besar ini."
        primaryAction={
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-6 py-3 text-sm font-bold text-slate-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Simpan data channel ✓</span>
          </button>
        }
      />
      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status setup: <strong>{savedStatusLabel}</strong> · Niche: {nicheLabelOfProfile(form)}
      </p>
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Ringkasan profil
        </p>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Profil aktif</dt>
            <dd className="font-medium text-slate-100">{activeProfileName}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Topik channel</dt>
            <dd className="font-medium text-slate-100">{nicheLabelOfProfile(form)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Tayang di</dt>
            <dd className="font-medium text-slate-100">{platformLabel}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Jenis konten</dt>
            <dd className="font-medium text-slate-100">{contentModeLabel}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Seberapa sering upload</dt>
            <dd className="font-medium text-slate-100">{frequencyLabel}</dd>
          </div>
        </dl>
      </div>
      {externalProfileUpdate && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/60 px-4 py-3 text-xs text-amber-100"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              Profil berubah dari luar. Muat versi baru atau pertahankan suntingan Anda
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadExternalProfile}
              className="rounded-md bg-amber-400 px-3 py-1 font-semibold text-slate-950 hover:bg-amber-300"
            >
              Muat Versi Baru
            </button>
            <button
              type="button"
              onClick={handleKeepLocalEdits}
              className="rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-1 font-medium text-amber-100 hover:bg-amber-500/20"
            >
              Pertahankan Suntingan
            </button>
          </div>
        </div>
      )}

      {/* Multi-profil channel per niche */}
      <Card
        title={`Profil Channel (${state.channelProfiles.length}/${MAX_CHANNEL_PROFILES})`}
        description="Simpan beberapa profil channel per niche. Ganti profil aktif tanpa menimpa profil lain; data baru (aktor, riwayat, audit, analitik) dicatat milik profil aktif."
        tooltip="Profil terakhir boleh dihapus; app kembali ke keadaan belum ada profil. Data lama tanpa label tampil sebagai data lama/profil pertama."
      >
        <div className="space-y-3">
          {state.channelProfiles.map((workspace) => {
            const isActive = workspace.id === state.activeChannelProfileId;
            const confirming = confirmDeleteProfileId === workspace.id;
            return (
              <div
                key={workspace.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                  isActive
                    ? 'border-sky-500/50 bg-sky-500/10'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-100">
                    {workspace.name}
                    {isActive && (
                      <span className="ml-2 rounded border border-sky-400/50 bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-200">
                        Aktif
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-400">
                    Niche: {nicheLabelOfProfile(isActive ? state.profile : workspace.profile)}
                    {workspace.configured ? '' : ' · belum disimpan'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => handleSwitchProfile(workspace.id)}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
                    >
                      Aktifkan
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={state.channelProfiles.length >= MAX_CHANNEL_PROFILES}
                    onClick={() => handleDuplicateProfile(workspace.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                  >
                    <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Duplikat
                  </button>
                  {confirming ? (
                    <>
                      <span className="text-xs text-rose-200">
                        Hapus profil "{workspace.name}"?
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteProfile(workspace.id)}
                        className="rounded-md bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                      >
                        Yakin Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProfileId(null)}
                        className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
                      >
                        Batal
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProfileId(workspace.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Nama profil channel baru"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder="Nama profil baru (opsional)"
              className="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
            />
            <button
              type="button"
              disabled={state.channelProfiles.length >= MAX_CHANNEL_PROFILES}
              onClick={handleAddProfile}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah Profil Baru
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Nama baru profil aktif"
              value={renameProfileName}
              onChange={(e) => setRenameProfileName(e.target.value)}
              placeholder="Ganti nama profil aktif"
              className="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
            />
            <button
              type="button"
              disabled={!renameProfileName.trim()}
              onClick={handleRenameActiveProfile}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              Simpan Nama Profil Aktif
            </button>
          </div>
          {hasUnsavedChanges && (
            <p className="text-[11px] text-amber-200">
              Form profil aktif punya perubahan belum disimpan; ganti/tambah/duplikat
              profil akan memuat form profil tujuan (simpan dulu bila ingin menyimpan
              perubahan ini).
            </p>
          )}
        </div>
      </Card>

      <TechDetails summary="Lihat preset cepat">
      {/* Pilihan Preset Cepat */}
      <Card
        title="Preset Cepat Setup Channel"
        description="Pilih salah satu pola channel siap pakai untuk mengisi seluruh kolom secara otomatis, lalu sesuaikan seperlunya."
        tooltip="Preset mempercepat pengisian awal tanpa mengunci pilihan Anda. Anda tetap bebas mengubah setiap kolom di bawah."
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {PROFILE_PRESETS.map((preset, idx) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(idx)}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-left hover:border-sky-500/50 hover:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-100">{preset.name}</span>
                <Sparkles className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
        {state.userProfilePresets.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Preset Saya ({state.userProfilePresets.length}/{MAX_USER_PROFILE_PRESETS})
            </p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {state.userProfilePresets.map((preset) => (
                <div
                  key={preset.id}
                  className="rounded-xl border border-emerald-500/30 bg-slate-950/70 p-4"
                >
                  <p className="text-sm font-semibold text-slate-100">{preset.name}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    {preset.description ?? nicheLabelOfProfile(preset.profile)}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setForm(structuredClone(preset.profile));
                        setSavedNotice(null);
                        setErrorNotice(null);
                      }}
                      className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
                    >
                      Terapkan ke Form
                    </button>
                    {confirmDeletePresetId === preset.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            dispatch({ type: 'DELETE_USER_PROFILE_PRESET', id: preset.id });
                            setConfirmDeletePresetId(null);
                          }}
                          className="rounded-md bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                        >
                          Yakin Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePresetId(null)}
                          className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
                        >
                          Batal
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePresetId(preset.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Hapus Preset
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Nama preset sendiri"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Nama preset sendiri, mis. Drama saya"
            className="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
          />
          <button
            type="button"
            onClick={handleSaveUserPreset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Simpan Form Ini Jadi Preset Saya
          </button>
        </div>
      </Card>
      </TechDetails>

      {/* Peringatan Niche Sensitif */}
      {effectiveSensitive && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3.5 text-xs text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              Niche Sensitif Terdeteksi (Keuangan / Kesehatan / Hukum / Berita Aktual)
            </p>
            <p className="leading-relaxed opacity-90">
              Agent Kepatuhan dan Penulis Naskah akan otomatis mewajibkan nada edukatif berimbang, penyangkalan bukan nasihat profesional, serta menghindari klaim absolut atau menjanjikan hasil pasti.
            </p>
          </div>
        </div>
      )}

      {/* Identitas Niche & Platform */}
      <Card
        title="Identitas Niche & Format Target"
        description="Tentukan topik utama, bahasa, gaya bahasa, serta platform distribusi konten faceless Anda."
        tooltip="Setiap opsi memiliki pilihan 'Lainnya' agar Anda bisa mengisi konteks spesifik jika tidak tersedia di daftar."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <SelectField
              label="Niche Utama Channel"
              value={form.niche}
              options={PROFILE_OPTIONS.niches}
              onChange={handleNicheChange}
              customValue={form.customNiche}
              onCustomChange={(v) => setForm((p) => ({ ...p, customNiche: v }))}
              customPlaceholder="Contoh: Arsitektur berkelanjutan & desain mikro"
              tooltip="Bidang pembahasan inti channel. Topik Kesehatan, Keuangan Edukatif, dan Hukum otomatis ditandai sensitif."
            />

            {form.niche === 'Lainnya' && (
              <label className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.sensitiveNiche}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, sensitiveNiche: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-amber-400"
                />
                <span>
                  Niche saya sensitif (menyentuh kesehatan, keuangan, hukum, atau berita sensitif)
                </span>
              </label>
            )}
          </div>

          <SelectField
            label="Bahasa Utama Konten"
            value={form.language}
            options={PROFILE_OPTIONS.languages}
            onChange={(language) => setForm((p) => ({ ...p, language }))}
            customValue={form.customLanguage}
            onCustomChange={(v) => setForm((p) => ({ ...p, customLanguage: v }))}
            customPlaceholder="Contoh: Bahasa Indonesia dengan istilah teknis Inggris"
            tooltip="Menentukan bahasa naskah, hook, judul, caption, dan teks layar yang dihasilkan agent."
          />

          <SelectField
            label="Nada & Gaya Penyampaian"
            value={form.tone}
            options={PROFILE_OPTIONS.tones}
            onChange={(tone) => setForm((p) => ({ ...p, tone }))}
            customValue={form.customTone}
            onCustomChange={(v) => setForm((p) => ({ ...p, customTone: v }))}
            customPlaceholder="Contoh: Tenang, reflektif, tanpa sensasionalisme"
            tooltip="Mengatur kepribadian narasi dari santai hingga analitis formal."
          />

          <SelectField
            label="Frekuensi Unggah"
            value={form.postingFrequency}
            options={PROFILE_OPTIONS.postingFrequencies}
            onChange={(postingFrequency) => setForm((p) => ({ ...p, postingFrequency }))}
            customValue={form.customPostingFrequency}
            onCustomChange={(v) => setForm((p) => ({ ...p, customPostingFrequency: v }))}
            customPlaceholder="Contoh: 4x/minggu"
            tooltip="Dipakai agent Periset saat menyusun jadwal kalender konten."
          />

          <SelectField
            label="Target Durasi Video"
            value={form.targetDuration}
            options={PROFILE_OPTIONS.targetDurations}
            onChange={(targetDuration) => setForm((p) => ({ ...p, targetDuration }))}
            customValue={form.customTargetDuration}
            onCustomChange={(v) => setForm((p) => ({ ...p, customTargetDuration: v }))}
            customPlaceholder="Contoh: 2-4 menit"
            tooltip="Menjadi acuan panjang naskah dan estimasi durasi shot di Storyboard."
          />

          <SelectField
            label="Jenis Suara (Voiceover)"
            value={form.voiceType}
            options={PROFILE_OPTIONS.voiceTypes}
            onChange={(voiceType) => setForm((p) => ({ ...p, voiceType }))}
            customValue={form.customVoiceType}
            onCustomChange={(v) => setForm((p) => ({ ...p, customVoiceType: v }))}
            customPlaceholder="Contoh: Voiceover manusia bergaya dokumenter"
            tooltip="Jika memakai Narasi AI (TTS), Pengarah Visual dan Kepatuhan menjaga jeda natural dan keterbacaan pelafalan."
          />
        </div>

        <div className="mt-5 space-y-4 border-t border-slate-800/80 pt-4">
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <span id={platformLabelId} className="text-xs font-medium text-slate-200">
                Platform Utama Channel (Pilih 1)
              </span>
              <Tooltip
                text="Pilih platform distribusi utama untuk channel ini."
                label="Panduan Platform Utama Channel"
              />
            </div>
            <div
              role="radiogroup"
              aria-labelledby={platformLabelId}
              className="grid gap-2 sm:grid-cols-3"
            >
              {PROFILE_OPTIONS.platforms.map((plat, idx) => {
                const selected = form.platform === plat.value;
                return (
                  <button
                    key={plat.value}
                    ref={(el) => {
                      platformBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setForm((p) => ({ ...p, platform: plat.value as Platform }))}
                    onKeyDown={(e) => handlePlatformKeyDown(e, idx)}
                    className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer transition-all select-none text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      selected
                        ? 'border-sky-500 bg-sky-500/15 text-sky-100 shadow-sm'
                        : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    <div className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${selected ? 'border-sky-400 bg-sky-500' : 'border-slate-700 bg-slate-900'}`}>
                      {selected && <div className="h-1.5 w-1.5 rounded-full bg-slate-950" />}
                    </div>
                    <span className="text-xs font-semibold">{plat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <span id={contentModeLabelId} className="text-xs font-medium text-slate-200">
                Mode Konten (Pilih 1)
              </span>
              <Tooltip
                text="Mode ini pilihan Anda dan menentukan formula agent. Aktor atau kata kunci topik tidak mengubah mode ini."
                label="Panduan Mode Konten"
              />
            </div>
            <div role="radiogroup" aria-labelledby={contentModeLabelId} className="grid gap-2 sm:grid-cols-3">
              {CONTENT_MODE_OPTIONS.map((option, idx) => {
                const selected = form.contentMode === option.value;
                return (
                  <button
                    key={option.value}
                    ref={(el) => {
                      contentModeBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        contentMode: option.value as ContentMode,
                      }))
                    }
                    onKeyDown={(e) => handleContentModeKeyDown(e, idx)}
                    className={`rounded-xl border p-3 text-left cursor-pointer transition-all select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      selected
                        ? 'border-sky-500 bg-sky-500/15 text-sky-100 shadow-sm'
                        : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    <span className="block text-xs font-semibold">{option.label}</span>
                    <span className="mt-1 block text-[11px] leading-relaxed opacity-80">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <label
                htmlFor="custom-platform-note"
                className="text-xs font-medium text-slate-200"
              >
                Catatan Platform Tambahan (Opsional)
              </label>
              <Tooltip
                text="Catat aturan khusus channel Anda, misalnya rasio 9:16 aman teks atau fokus fitur komunitas tertentu."
                label="Panduan Catatan Platform"
              />
            </div>
            <input
              id="custom-platform-note"
              type="text"
              maxLength={500}
              value={form.customPlatformNote ?? ''}
              onChange={(e) =>
                setForm((p) => ({ ...p, customPlatformNote: e.target.value }))
              }
              placeholder="Contoh: Utamakan rasio 9:16 bebas teks di area bawah untuk tombol TikTok"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            />
          </div>
        </div>
      </Card>

      {/* Target Audiens */}
      <Card
        title="Profil Target Audiens"
        description="Membantu Penulis Naskah memilih kedalaman istilah, contoh relevan, dan sudut hook yang tepat."
        tooltip="Audiens pemula mendapat penjelasan analogi sederhana, sedangkan tingkat ahli mendapat istilah teknis lebih presisi."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField
            label="Rentang Usia Dominan"
            value={form.audience.ageRange}
            options={PROFILE_OPTIONS.ageRanges}
            onChange={(ageRange) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, ageRange } }))
            }
            customValue={form.audience.customAgeRange}
            onCustomChange={(v) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, customAgeRange: v } }))
            }
            tooltip="Kelompok usia mayoritas penonton sasaran."
          />

          <SelectField
            label="Tingkat Pemahaman Audiens"
            value={form.audience.level}
            options={PROFILE_OPTIONS.levels}
            onChange={(level) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, level } }))
            }
            customValue={form.audience.customLevel}
            onCustomChange={(v) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, customLevel: v } }))
            }
            tooltip="Mengatur seberapa teknis atau dasar isi penjelasan video."
          />
        </div>

        <div className="mt-4">
          <ChipGroup
            label="Minat Utama Audiens (Pilih minimal 1)"
            options={PROFILE_OPTIONS.interests}
            selected={form.audience.interests}
            onChange={(interests) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, interests } }))
            }
            customValue={form.audience.customInterests}
            onCustomChange={(v) =>
              setForm((p) => ({ ...p, audience: { ...p.audience, customInterests: v } }))
            }
            customPlaceholder="Contoh: Desain produk, sejarah maritim"
            tooltip="Topik lintas minat yang sering menarik perhatian target penonton Anda."
          />
        </div>
      </Card>

      {/* Gaya Visual Bawaan */}
      <Card
        title="Gaya Visual Bawaan Channel"
        description="Pilih memakai template visual cepat atau Profil Gaya hasil ekstraksi dari halaman Referensi Gaya."
        tooltip="Pengaturan ini menjadi gaya visual bawaan setiap kali Anda memulai produksi di Rencana Video."
      >
        <div className="space-y-4">
          <span id={visualModeLabelId} className="sr-only">
            Mode Gaya Visual Bawaan Channel
          </span>
          <div
            role="radiogroup"
            aria-labelledby={visualModeLabelId}
            className="flex flex-wrap gap-3"
          >
            <button
              ref={(el) => {
                visualModeBtnRefs.current[0] = el;
              }}
              type="button"
              role="radio"
              aria-checked={form.visualStyle.mode === 'template'}
              tabIndex={form.visualStyle.mode === 'template' ? 0 : -1}
              onClick={() =>
                setForm((p) => ({
                  ...p,
                  visualStyle: { ...p.visualStyle, mode: 'template' },
                }))
              }
              onKeyDown={(e) => handleVisualModeKeyDown(e, 0)}
              className={`rounded-lg border px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                form.visualStyle.mode === 'template'
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
              }`}
            >
              Gunakan Template Gaya Bawaan
              {form.visualStyle.mode === 'template' && (
                <span className="ml-1.5 rounded-full bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                  ✓ Aktif — dipakai sekarang
                </span>
              )}
            </button>
            <button
              ref={(el) => {
                visualModeBtnRefs.current[1] = el;
              }}
              type="button"
              role="radio"
              aria-checked={form.visualStyle.mode === 'reference'}
              tabIndex={form.visualStyle.mode === 'reference' ? 0 : -1}
              onClick={() =>
                setForm((p) => ({
                  ...p,
                  visualStyle: {
                    ...p.visualStyle,
                    mode: 'reference',
                    defaultStyleProfileId:
                      p.visualStyle.defaultStyleProfileId &&
                      visibleStyleProfiles.some(
                        (sp) => sp.id === p.visualStyle.defaultStyleProfileId
                      )
                        ? p.visualStyle.defaultStyleProfileId
                        : visibleStyleProfiles[0]?.id,
                  },
                }))
              }
              onKeyDown={(e) => handleVisualModeKeyDown(e, 1)}
              className={`rounded-lg border px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                form.visualStyle.mode === 'reference'
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
              }`}
            >
              Gunakan Profil Referensi Gaya
              {form.visualStyle.mode === 'reference' && (
                <span className="ml-1.5 rounded-full bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                  ✓ Aktif — dipakai sekarang
                </span>
              )}
            </button>
          </div>

          {form.visualStyle.mode === 'template' ? (
            <div className="space-y-4">
              <SelectField
                label="Template Gaya Visual"
                value={form.visualStyle.template ?? PROFILE_OPTIONS.visualTemplates[0]}
                options={PROFILE_OPTIONS.visualTemplates}
                onChange={(template) =>
                  setForm((p) => ({
                    ...p,
                    visualStyle: { ...p.visualStyle, template },
                  }))
                }
                customValue={form.visualStyle.customTemplate}
                onCustomChange={(v) =>
                  setForm((p) => ({
                    ...p,
                    visualStyle: { ...p.visualStyle, customTemplate: v },
                  }))
                }
                customPlaceholder="Contoh: Kolase arsip foto klasik + tipografi editorial"
                tooltip="Template dasar penyajian gambar dan grafis tanpa wajah."
              />

              {form.visualStyle.template === 'Berdasarkan referensi kreator' && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-100">
                        Detail Referensi Kreator (Link, Catatan, Gambar, atau Video)
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        Masukkan tautan/catatan kreator atau ekstrak langsung menjadi Profil Gaya terstruktur.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'style' })}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                    >
                      <Palette className="h-3 w-3 text-sky-400" aria-hidden="true" />
                      <span>Buka Halaman Referensi Gaya</span>
                    </button>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="creator-ref-link-note"
                        className="block text-xs font-medium text-slate-200 mb-1.5"
                      >
                        Link atau Catatan Referensi Kreator
                      </label>
                      <input
                        id="creator-ref-link-note"
                        type="text"
                        maxLength={500}
                        value={form.visualStyle.customTemplate ?? ''}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            visualStyle: { ...p.visualStyle, customTemplate: e.target.value },
                          }))
                        }
                        placeholder="Contoh: https://www.youtube.com/@namakreator atau ciri gaya editing"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
                      />
                    </div>

                    {visibleStyleProfiles.length > 0 && (
                      <SelectField
                        label="Tautkan Profil Gaya Tersimpan (Opsional)"
                        value={validCreatorLinkedProfileId}
                        options={[
                          { value: '', label: 'Tidak ditautkan ke Profil Gaya tersimpan' },
                          ...visibleStyleProfiles.map((sp) => ({
                            value: sp.id,
                            label: sp.name,
                          })),
                        ]}
                        onChange={(defaultStyleProfileId) =>
                          setForm((p) => ({
                            ...p,
                            visualStyle: {
                              ...p.visualStyle,
                              defaultStyleProfileId: defaultStyleProfileId || undefined,
                            },
                          }))
                        }
                        tooltip="Jika ditautkan, Rencana Video & Audit akan otomatis memakai Profil Gaya ini."
                      />
                    )}
                  </div>

                  <div className="border-t border-slate-800/80 pt-3">
                    <p className="text-xs font-medium text-sky-200 mb-2.5">
                      Ekstrak Profil Gaya Langsung dari Link YouTube / Deskripsi / Gambar / Video:
                    </p>
                    <StyleReferenceAnalyzerForm
                      compact
                      initialType="youtube_link"
                      onProfileCreated={(created) => {
                        setForm((p) => ({
                          ...p,
                          visualStyle: {
                            ...p.visualStyle,
                            defaultStyleProfileId: created.id,
                          },
                        }));
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {visibleStyleProfiles.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-300">
                      Belum ada Profil Gaya tersimpan. Analisis langsung melalui Link YouTube, Deskripsi, 3–8 Gambar, atau Video di bawah:
                    </span>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'style' })}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      <Palette className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Buka Referensi Gaya</span>
                    </button>
                  </div>

                  <StyleReferenceAnalyzerForm
                    compact
                    initialType="youtube_link"
                    onProfileCreated={(created) => {
                      setForm((p) => ({
                        ...p,
                        visualStyle: {
                          ...p.visualStyle,
                          mode: 'reference',
                          defaultStyleProfileId: created.id,
                        },
                      }));
                    }}
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <SelectField
                    label="Pilih Profil Gaya Bawaan"
                    value={validSelectedProfileId}
                    options={visibleStyleProfiles.map((sp) => ({
                      value: sp.id,
                      label: sp.name,
                    }))}
                    onChange={(defaultStyleProfileId) =>
                      setForm((p) => ({
                        ...p,
                        visualStyle: { ...p.visualStyle, defaultStyleProfileId },
                      }))
                    }
                    tooltip="Profil gaya ini akan otomatis aktif saat membuka Rencana Video."
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowInlineRefExtractor((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {showInlineRefExtractor
                          ? 'Tutup Form Ekstraksi Baru'
                          : 'Tambah Referensi Baru (Link YouTube / Gambar / Video / Deskripsi)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'style' })}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      <Palette className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Kelola & Gabung di Referensi Gaya</span>
                    </button>
                  </div>

                  {showInlineRefExtractor && (
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
                      <StyleReferenceAnalyzerForm
                        compact
                        initialType="youtube_link"
                        onProfileCreated={(created) => {
                          setForm((p) => ({
                            ...p,
                            visualStyle: {
                              ...p.visualStyle,
                              mode: 'reference',
                              defaultStyleProfileId: created.id,
                            },
                          }));
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Feedback & Tombol Simpan */}
      {errorNotice && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200"
        >
          {errorNotice}
        </div>
      )}

      {savedNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-100"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{savedNotice}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'ideas' })}
              className="rounded-md border border-emerald-400/40 bg-emerald-500/10 px-3 py-1 font-medium text-emerald-200 hover:bg-emerald-500/20"
            >
              Lanjut ke Ide & Kalender
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'studio' })}
              className="rounded-md bg-emerald-400 px-3 py-1 font-semibold text-slate-950 hover:bg-emerald-300"
            >
              Buka Rencana Video
            </button>
          </div>
        </div>
      )}

      {hasUnsavedChanges && !savedNotice && (
        <div
          role="status"
          className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-xs text-amber-100"
        >
          Ada perubahan konfigurasi yang belum disimpan. Klik{' '}
          <strong>Simpan Setup Channel</strong> sebelum berpindah ke Ide &amp; Kalender atau
          Rencana Video agar konteks terbaru aktif.
        </div>
      )}

      <TechDetails summary="Lihat detail teknis">
        <p className="text-xs leading-relaxed text-slate-400">
          Profil channel disimpan sebagai konteks untuk semua agent: niche, audiens, tone,
          bahasa, dan aturan larangan (mis. genre horor tidak dipakai). Perubahan di sini
          baru aktif untuk agent setelah disimpan — tombol besar di atas dan tombol di
          bawah halaman ini menyimpan hal yang sama.
        </p>
      </TechDetails>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Tooltip
          text="Menyimpan konfigurasi channel ke penyimpanan lokal browser dan menandai profil aktif siap digunakan seluruh agent."
          label="Panduan Simpan Setup Channel"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          <span>{hasUnsavedChanges ? 'Simpan Perubahan Setup Channel' : 'Simpan Setup Channel'}</span>
        </button>
      </div>
    </form>
  );
};
