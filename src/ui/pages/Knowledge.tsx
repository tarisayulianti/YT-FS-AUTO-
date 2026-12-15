import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  Database,
  Globe,
  Info,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { CERTAINTY_LEVELS, KNOWLEDGE_GROUPS, KNOWLEDGE_STALE_DAYS } from '../../../shared/constants';
import type { CertaintyLevel, KnowledgeBlock, KnowledgeGroup } from '../../../shared/schemas';
import { label } from '../../config/labels';
import { buildKnowledgeTransparencyReport } from '../../knowledge/transparency';
import { useStore } from '../../state/store';
import { Card } from '../components/Card';
import { TechDetails } from '../components/TechDetails';
import { StatusBadge } from '../components/StatusBadge';

function daysSince(isoDate: string): number {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 0;
  return Math.floor((Date.now() - parsed) / (1000 * 60 * 60 * 24));
}

export interface KnowledgeProps {
  initialEditingId?: string;
}

export const Knowledge: React.FC<KnowledgeProps> = ({ initialEditingId }) => {
  const { state, dispatch } = useStore();
  const initialBlock = initialEditingId
    ? state.knowledge.find((b) => b.id === initialEditingId) ?? null
    : null;
  const [editingId, setEditingId] = useState<string | null>(initialBlock?.id ?? null);
  const [draft, setDraft] = useState<KnowledgeBlock | null>(
    initialBlock ? { ...initialBlock } : null
  );
  const [editError, setEditError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newGroup, setNewGroup] = useState<KnowledgeGroup>('platformSignals');
  const [newCertainty, setNewCertainty] = useState<CertaintyLevel>('house_rule');
  const [newContent, setNewContent] = useState('');
  const [newNote, setNewNote] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  const markAllVerifiedToday = () => {
    for (const block of state.knowledge) {
      if (block.verifiedAt !== todayStr) {
        dispatch({
          type: 'UPDATE_KNOWLEDGE_BLOCK',
          id: block.id,
          patch: { verifiedAt: todayStr },
        });
      }
    }
  };

  const allVerifiedToday = state.knowledge.length > 0 &&
    state.knowledge.every((b) => b.verifiedAt === todayStr);

  const addBlock = () => {
    const title = newTitle.trim();
    const content = newContent.trim();
    if (!title) {
      setAddError('Judul blok baru tidak boleh kosong.');
      return;
    }
    if (!content) {
      setAddError('Isi aturan blok baru tidak boleh kosong.');
      return;
    }
    dispatch({
      type: 'ADD_KNOWLEDGE_BLOCK',
      block: {
        id: `custom-${Date.now()}`,
        group: newGroup,
        title,
        content,
        verifiedAt: todayStr,
        certainty: newCertainty,
        ...(newNote.trim() ? { note: newNote.trim() } : {}),
      },
    });
    setNewTitle('');
    setNewContent('');
    setNewNote('');
    setAddError(null);
    setShowAddForm(false);
  };

  const deleteBlock = (id: string) => {
    dispatch({ type: 'DELETE_KNOWLEDGE_BLOCK', id });
    setConfirmDeleteId(null);
    if (editingId === id) {
      setEditingId(null);
      setDraft(null);
      setEditError(null);
    }
  };

  const startEdit = (block: KnowledgeBlock) => {
    setEditingId(block.id);
    setDraft({ ...block });
    setEditError(null);
  };

  const saveEdit = () => {
    if (!draft) return;
    const trimmedTitle = draft.title.trim();
    const trimmedContent = draft.content.trim();
    const trimmedDate = draft.verifiedAt.trim();
    if (!trimmedTitle) {
      setEditError('Judul blok pengetahuan tidak boleh kosong.');
      return;
    }
    if (!trimmedContent) {
      setEditError('Isi aturan blok pengetahuan tidak boleh kosong.');
      return;
    }
    if (!trimmedDate) {
      setEditError('Tanggal verifikasi wajib diisi.');
      return;
    }
    dispatch({
      type: 'UPDATE_KNOWLEDGE_BLOCK',
      id: draft.id,
      patch: {
        title: trimmedTitle,
        content: trimmedContent,
        note: draft.note?.trim() || undefined,
        certainty: draft.certainty,
        verifiedAt: trimmedDate,
      },
    });
    setEditingId(null);
    setDraft(null);
    setEditError(null);
  };

  const markVerifiedToday = (id: string) => {
    dispatch({
      type: 'UPDATE_KNOWLEDGE_BLOCK',
      id,
      patch: { verifiedAt: todayStr },
    });
  };

  const staleCount = state.knowledge.filter(
    (b) => daysSince(b.verifiedAt) > KNOWLEDGE_STALE_DAYS
  ).length;

  const transparency = useMemo(
    () => buildKnowledgeTransparencyReport(state.knowledge, state.modelConfigs),
    [state.knowledge, state.modelConfigs]
  );

  return (
    <div className="space-y-6">
      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status: <strong>{state.knowledge.length} blok pengetahuan · {staleCount} perlu ditinjau ulang</strong>
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          aria-expanded={showAddForm}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showAddForm ? 'Tutup form blok baru' : 'Tambah blok baru'}</span>
        </button>
        <button
          type="button"
          onClick={markAllVerifiedToday}
          disabled={allVerifiedToday}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Tandai semua terverifikasi hari ini</span>
        </button>
      </div>

      {showAddForm && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
          <h3 className="text-sm font-semibold text-slate-100">Blok pengetahuan baru</h3>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-1">
              <label htmlFor="kb-new-title" className="block text-xs text-slate-300 mb-1">
                Judul
              </label>
              <input
                id="kb-new-title"
                type="text"
                maxLength={200}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Mis. Aturan hook Shorts drama"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="kb-new-group" className="block text-xs text-slate-300 mb-1">
                Kelompok
              </label>
              <select
                id="kb-new-group"
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value as KnowledgeGroup)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              >
                {KNOWLEDGE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {label(g)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="kb-new-certainty" className="block text-xs text-slate-300 mb-1">
                Tingkat Kepastian
              </label>
              <select
                id="kb-new-certainty"
                value={newCertainty}
                onChange={(e) => setNewCertainty(e.target.value as CertaintyLevel)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              >
                {CERTAINTY_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {label(lvl)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="kb-new-content" className="block text-xs text-slate-300 mb-1">
              Isi Aturan
            </label>
            <textarea
              id="kb-new-content"
              rows={4}
              maxLength={4000}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Tulis aturan yang harus dibaca AI..."
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs leading-relaxed text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="kb-new-note" className="block text-xs text-slate-300 mb-1">
              Catatan Tambahan (Opsional)
            </label>
            <input
              id="kb-new-note"
              type="text"
              maxLength={1000}
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="Sumber atau konteks aturan ini"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
            />
          </div>
          <p className="text-[11px] text-slate-400">
            Tanggal verifikasi blok baru: {todayStr} (hari ini).
          </p>
          {addError && (
            <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
              {addError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setAddError(null);
              }}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={addBlock}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Simpan blok baru</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab ini buat apa */}
      <div className="rounded-xl border border-sky-500/30 bg-sky-950/40 px-4 py-3.5 text-xs leading-relaxed text-sky-100">
        <p className="text-sm font-semibold text-sky-50">Tab ini buat apa?</p>
        <p className="mt-1">
          Di sini tersimpan aturan-aturan yang dibaca AI waktu bikin video —
          misalnya aturan platform dan cara menilai niche. Aturan yang sudah lama
          tidak dicek ditandai &ldquo;perlu ditinjau ulang&rdquo;.
        </p>
        <p className="mt-2">
          <strong>Tombol utama di tiap aturan: &ldquo;Tandai Terverifikasi Hari
          Ini&rdquo;</strong> — tekan itu kalau kamu sudah cek dan aturannya masih
          benar.
        </p>
      </div>
      {staleCount > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            <strong>{staleCount} blok pengetahuan</strong> berusia lebih dari{' '}
            {KNOWLEDGE_STALE_DAYS} hari sejak verifikasi terakhir. Periksa kebijakan terbaru platform lalu klik "Tandai Terverifikasi Hari Ini" jika masih akurat.
          </p>
        </div>
      )}

      <TechDetails summary="Lihat detail teknis">
      <Card
        title="Transparansi Pengetahuan"
        description="Asal data aktual yang dibaca oleh setiap agent—termasuk ringkasan laporan industri lokal, status pencarian web server, dan keterbatasan integrasi eksternal."
        tooltip="Daftar ini membaca konfigurasi agent dan blok pengetahuan aktif secara langsung agar Anda tahu sumber mana yang benar-benar dipakai atau tidak terhubung."
      >
        <div className="space-y-5">
          {/* Ringkasan Sumber Eksternal */}
          <div className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Database className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span>Status Sumber Pengetahuan &amp; Integrasi Eksternal</span>
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {transparency.externalSources.map((src) => {
                const badgeStyle =
                  src.status === 'active'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : src.status === 'conditional'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400';

                return (
                  <div
                    key={src.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100">{src.name}</span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${badgeStyle}`}
                      >
                        {src.statusLabel}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-400">{src.description}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pemetaan Sumber per Agent */}
          <div className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span>Sumber Data yang Dibaca Setiap Agent ({transparency.agents.length} Agent)</span>
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {transparency.agents.map((agent) => {
                const searchBadgeStyle =
                  agent.searchStatus === 'active'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : agent.searchStatus === 'disabled' || agent.searchStatus === 'unsupported'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    : 'border-slate-800 bg-slate-900 text-slate-400';

                const searchLabel =
                  agent.searchStatus === 'active'
                    ? 'Pencarian Web: Aktif'
                    : agent.searchStatus === 'disabled'
                    ? 'Pencarian Web: Nonaktif'
                    : agent.searchStatus === 'unsupported'
                    ? 'Pencarian Web: Tidak Didukung Provider'
                    : 'Pencarian Web: Tidak Dipakai';

                return (
                  <div
                    key={agent.agentId}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-semibold text-slate-100">{agent.agentName}</h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">{agent.persona}</p>
                      </div>
                      {agent.providerId && (
                        <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                          {label(agent.providerId)}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${searchBadgeStyle}`}
                        >
                          {searchLabel}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-400">
                        {agent.searchStatusDetail}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Blok Pengetahuan Lokal ({agent.injectedBlocks.length})
                      </p>
                      {agent.injectedBlocks.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Tidak menyuntikkan blok pengetahuan khusus.
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {agent.injectedBlocks.map((blk) => (
                            <li
                              key={`${agent.agentId}-${blk.id}`}
                              className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-800/80 bg-slate-900/50 px-2.5 py-1.5 text-xs"
                            >
                              <span className="text-slate-200 min-w-0 flex-1">{blk.title}</span>
                              <StatusBadge value={blk.certainty} kind="certainty" />
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Masukan Pengguna &amp; Konteks
                      </p>
                      <ul className="space-y-0.5 text-xs text-slate-300">
                        {agent.userInputs.map((inp) => (
                          <li key={inp} className="flex items-start gap-1.5">
                            <Info className="h-3.5 w-3.5 text-slate-500 mt-0.5 shrink-0" aria-hidden="true" />
                            <span>{inp}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Card>
      </TechDetails>

      <Card
        title={`Basis Pengetahuan Agent (${state.knowledge.length} Blok)`}
        description="Blok ini disuntikkan ke prompt agent sesuai konteksnya agar keputusan sinyal platform dan kepatuhan selalu terarah."
        tooltip="Setiap blok membawa label tingkat kepastian (Resmi, Laporan Sekunder, Observasi Kreator, Aturan Internal) dan tanggal verifikasi."
      >
        <div className="space-y-4">
          {state.knowledge.map((block) => {
            const ageDays = daysSince(block.verifiedAt);
            const isStale = ageDays > KNOWLEDGE_STALE_DAYS;
            const isEditing = editingId === block.id && draft !== null;

            return (
              <div
                key={block.id}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <BookOpen className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-slate-100">
                        {block.title}
                      </h3>
                      <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                        {label(block.group)}
                      </span>
                      <StatusBadge value={block.certainty} kind="certainty" />
                    </div>

                    <p className="text-xs font-mono text-slate-400 tabular-nums">
                      Diverifikasi: {block.verifiedAt}
                      {isStale && (
                        <span className="ml-2 text-amber-300 font-sans font-medium">
                          · Perlu tinjau ulang ({ageDays} hari lalu)
                        </span>
                      )}
                    </p>
                  </div>

                  {!isEditing && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => markVerifiedToday(block.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
                      >
                        <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tandai Terverifikasi Hari Ini</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(block)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      {confirmDeleteId === block.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => deleteBlock(block.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-500/50 bg-rose-500/20 px-2.5 py-1 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Yakin hapus?</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            Batal
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(block.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-950/50 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isEditing && draft ? (
                  <div className="space-y-3 border-t border-slate-800/80 pt-3">
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="md:col-span-1">
                        <label htmlFor={`kb-${block.id}-title`} className="block text-xs text-slate-300 mb-1">
                          Judul
                        </label>
                        <input
                          id={`kb-${block.id}-title`}
                          type="text"
                          maxLength={200}
                          value={draft.title}
                          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label htmlFor={`kb-${block.id}-certainty`} className="block text-xs text-slate-300 mb-1">
                          Tingkat Kepastian
                        </label>
                        <select
                          id={`kb-${block.id}-certainty`}
                          value={draft.certainty}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              certainty: e.target.value as CertaintyLevel,
                            })
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                        >
                          {CERTAINTY_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {label(lvl)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`kb-${block.id}-verifiedAt`} className="block text-xs text-slate-300 mb-1">
                          Tanggal Verifikasi
                        </label>
                        <input
                          id={`kb-${block.id}-verifiedAt`}
                          type="date"
                          value={draft.verifiedAt}
                          onChange={(e) =>
                            setDraft({ ...draft, verifiedAt: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor={`kb-${block.id}-content`} className="block text-xs text-slate-300 mb-1">
                        Isi Aturan
                      </label>
                      <textarea
                        id={`kb-${block.id}-content`}
                        rows={4}
                        maxLength={4000}
                        value={draft.content}
                        onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs leading-relaxed text-slate-100"
                      />
                    </div>

                    <div>
                      <label htmlFor={`kb-${block.id}-note`} className="block text-xs text-slate-300 mb-1">
                        Catatan Tambahan (Opsional)
                      </label>
                      <input
                        id={`kb-${block.id}-note`}
                        type="text"
                        maxLength={1000}
                        value={draft.note ?? ''}
                        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>

                    {editError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
                      >
                        {editError}
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setDraft(null);
                          setEditError(null);
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={saveEdit}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Simpan Perubahan</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <TechDetails summary="Lihat isi blok">
                    <div className="space-y-1.5">
                      <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-line">
                        {block.content}
                      </p>
                      {block.note && (
                        <p className="text-[11px] italic text-slate-400">
                          Catatan: {block.note}
                        </p>
                      )}
                    </div>
                  </TechDetails>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
};
