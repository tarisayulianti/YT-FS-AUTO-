import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Compass, Layers, Lightbulb, Sparkles } from 'lucide-react';
import type { ResearcherOutput } from '../../../shared/agentSchemas';
import {
  applyCalendarOverrides,
  buildDerivedUploadCalendar,
  calendarSlotKey,
  CALENDAR_SLOT_STATUS_LABELS,
  formatNicheMap,
  resolveResearchCalendarSlots,
  shiftDateISO,
  type CalendarSlotOverride,
  type CalendarSlotOverrides,
  type CalendarSlotStatus,
  type ManagedResearchCalendarSlot,
} from '../../../shared/researchContext';
import type { Platform } from '../../../shared/schemas';
import { label } from '../../config/labels';
import { CopyButton } from '../components/CopyButton';
import { Tooltip } from '../components/Tooltip';

/** Tandaan/geseran slot kalender tersimpan di browser ini saja. */
const CALENDAR_OVERRIDES_STORAGE_KEY = 'faceless-studio-calendar-overrides';

function loadCalendarOverrides(): CalendarSlotOverrides {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(CALENDAR_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as CalendarSlotOverrides;
  } catch {
    return {};
  }
}

function saveCalendarOverrides(overrides: CalendarSlotOverrides): void {
  try {
    window.localStorage.setItem(CALENDAR_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Abaikan bila penyimpanan browser tidak tersedia.
  }
}

const WEEKDAY_HEADER_ID = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function toISODate(year: number, monthZeroBased: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(monthZeroBased + 1)}-${pad(day)}`;
}

function todayISO(): string {
  const now = new Date();
  return toISODate(now.getFullYear(), now.getMonth(), now.getDate());
}

function monthLabelId(year: number, monthZeroBased: number): string {
  const text = new Date(year, monthZeroBased, 1).toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
  });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface ResearchViewProps {
  data: ResearcherOutput;
  onSelectIdeaForVideo?: (ideaTitle: string) => void;
  /** Konteks kalender turunan aplikasi (bukan output Periset). */
  calendarContext?: {
    postingFrequency?: string;
    customPostingFrequency?: string;
    platform: Platform;
  };
}

export const ResearchView: React.FC<ResearchViewProps> = ({
  data,
  onSelectIdeaForVideo,
  calendarContext,
}) => {
  const pillars = data.contentPillars ?? [];
  const series = data.series ?? [];
  const ideas = data.ideas ?? [];
  // Kalender dibuat aplikasi dari ide teratas + frekuensi profil.
  // Hasil lama yang masih punya calendar model tetap ditampilkan apa adanya.
  const derived = calendarContext
    ? buildDerivedUploadCalendar({
        ideas,
        postingFrequency: calendarContext.postingFrequency,
        customPostingFrequency: calendarContext.customPostingFrequency,
        platform: calendarContext.platform,
      })
    : null;
  const calendar =
    derived && derived.slots.length > 0
      ? derived.slots
      : resolveResearchCalendarSlots(data.calendar ?? []);
  const calendarIsDerived = Boolean(derived && derived.slots.length > 0);

  // Kalender terkelola: tandaan (sudah dibuat/batal) + geseran tanggal user,
  // tersimpan di browser. Kunci override memakai tanggal ASAL slot, supaya
  // tandaan tidak hilang saat tanggalnya digeser.
  const [overrides, setOverrides] = useState<CalendarSlotOverrides>(() =>
    loadCalendarOverrides()
  );
  useEffect(() => {
    saveCalendarOverrides(overrides);
  }, [overrides]);
  const managedCalendar: ManagedResearchCalendarSlot[] = useMemo(
    () => applyCalendarOverrides(calendar, overrides),
    [calendar, overrides]
  );
  const firstSlotDate = calendar.find((s) => s.dateISO)?.dateISO ?? null;
  const [viewYear, setViewYear] = useState<number>(() =>
    firstSlotDate ? Number(firstSlotDate.slice(0, 4)) : new Date().getFullYear()
  );
  const [viewMonth, setViewMonth] = useState<number>(() =>
    firstSlotDate ? Number(firstSlotDate.slice(5, 7)) - 1 : new Date().getMonth()
  );
  // Riset baru (slot pertama pindah bulan) → tampilkan bulan slot itu.
  useEffect(() => {
    if (!firstSlotDate) return;
    setViewYear(Number(firstSlotDate.slice(0, 4)));
    setViewMonth(Number(firstSlotDate.slice(5, 7)) - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSlotDate]);
  const shiftViewMonth = (delta: number) => {
    const date = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(date.getFullYear());
    setViewMonth(date.getMonth());
  };
  const jumpToFirstSlotMonth = () => {
    if (!firstSlotDate) return;
    setViewYear(Number(firstSlotDate.slice(0, 4)));
    setViewMonth(Number(firstSlotDate.slice(5, 7)) - 1);
  };

  const updateOverride = (
    slot: ManagedResearchCalendarSlot,
    patch: Partial<CalendarSlotOverride>
  ) => {
    const key = calendarSlotKey({
      dateISO: slot.originalDateISO,
      topic: slot.topic,
    });
    setOverrides((prev) => ({ ...prev, [key]: { ...(prev[key] ?? {}), ...patch } }));
  };
  const toggleSlotStatus = (slot: ManagedResearchCalendarSlot, status: CalendarSlotStatus) => {
    updateOverride(slot, { status: slot.status === status ? 'planned' : status });
  };
  const shiftSlot = (slot: ManagedResearchCalendarSlot, days: number) => {
    if (!slot.dateISO) return;
    updateOverride(slot, { dateISO: shiftDateISO(slot.dateISO, days) });
  };

  const slotsByDate = useMemo(() => {
    const map = new Map<string, ManagedResearchCalendarSlot[]>();
    for (const slot of managedCalendar) {
      if (!slot.dateISO) continue;
      const list = map.get(slot.dateISO) ?? [];
      list.push(slot);
      map.set(slot.dateISO, list);
    }
    return map;
  }, [managedCalendar]);
  const statusCounts = useMemo(() => {
    const counts: Record<CalendarSlotStatus, number> = {
      planned: 0,
      done: 0,
      cancelled: 0,
    };
    for (const slot of managedCalendar) counts[slot.status] += 1;
    return counts;
  }, [managedCalendar]);
  const monthCells = useMemo(() => {
    const firstDow = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7; // Senin = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateISO: string | null }> = [];
    for (let i = 0; i < firstDow; i += 1) cells.push({ day: null, dateISO: null });
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({ day, dateISO: toISODate(viewYear, viewMonth, day) });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const copySummary = [
    `Peta Niche:\n${formatNicheMap(data.nicheMap)}`,
    '',
    'Ide Teratas:',
    ...ideas.map((idea, idx) => `${idx + 1}. [${idea.score}/100] ${idea.title} — ${idea.reason}`),
    '',
    'Catatan: Skor ide (0-100) merupakan estimasi model AI, bukan data performa nyata.',
  ].join('\n');

  return (
    <div className="space-y-5">
      {/* Peta Niche */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">Peta Celah Niche</h4>
            <Tooltip
              text="Ringkasan peluang topik, sudut pembahasan yang belum jenuh, dan posisi pembeda channel Anda."
              label="Panduan Peta Celah Niche"
            />
          </div>
          <CopyButton text={copySummary} label="Salin Ringkasan Riset" />
        </div>
        <p className="text-sm leading-relaxed text-slate-300 whitespace-pre-line">
          {formatNicheMap(data.nicheMap)}
        </p>
      </div>

      {/* Pilar Konten */}
      {pillars.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">
              Pilar Konten ({pillars.length})
            </h4>
            <Tooltip
              text="Tema utama berkelanjutan yang membentuk identitas channel Anda agar audiens tahu apa yang diharapkan."
              label="Panduan Pilar Konten"
            />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {pillars.map((pillar, idx) => (
              <div
                key={`${pillar.name}-${idx}`}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
              >
                <p className="text-sm font-semibold text-slate-100">{pillar.name}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  {pillar.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Seri Konten */}
      {series.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">
              Format Seri Berulang ({series.length})
            </h4>
            <Tooltip
              text="Rangkaian episode dengan benang merah format yang memudahkan penonton kembali menonton episode selanjutnya."
              label="Panduan Format Seri"
            />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {series.map((s, idx) => (
              <div
                key={`${s.name}-${idx}`}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-100">{s.name}</p>
                  <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                    {label(s.platform)}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{s.format}</p>
              {s.pillarName && (
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Pilar: {s.pillarName}
                </p>
              )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ide Video Berperingkat */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-100">
              Daftar Ide Berperingkat ({ideas.length})
            </h4>
            <Tooltip
              text="Skor 0–100 adalah estimasi relevansi dari model AI berdasarkan profil channel dan pengetahuan aktif, bukan jaminan angka tayangan nyata."
              label="Panduan Skor Ide"
            />
          </div>
          <span className="text-[11px] text-slate-400">
            Catatan: Skor merupakan estimasi model AI, bukan data performa nyata.
          </span>
        </div>

        <div className="space-y-2.5">
          {ideas.map((idea, idx) => (
            <div
              key={`${idea.title}-${idx}`}
              className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    #{String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-300 tabular-nums">
                    Skor {idea.score}/100
                  </span>
                  <h5 className="text-sm font-semibold text-slate-100">{idea.title}</h5>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">{idea.reason}</p>
                {idea.pillarName && (
                  <p className="text-xs leading-relaxed text-slate-500">
                    Pilar: {idea.pillarName}
                    {idea.seriesName ? ` · Seri: ${idea.seriesName}` : ''}
                  </p>
                )}
                {idea.conflict && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Konflik: </span>
                    {idea.conflict}
                  </p>
                )}
                {idea.hook && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Hook 3-5 detik: </span>
                    {idea.hook}
                  </p>
                )}
                {idea.cliffhanger && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Cliffhanger: </span>
                    {idea.cliffhanger}
                  </p>
                )}
                {idea.actorFeasibility && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Kelayakan aktor: </span>
                    {idea.actorFeasibility}
                  </p>
                )}
                {idea.originalAngle && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Sudut orisinal: </span>
                    {idea.originalAngle}
                  </p>
                )}
                {idea.evidence && (
                  <p className="text-xs leading-relaxed text-slate-300">
                    <span className="font-medium text-slate-400">Bukti: </span>
                    {idea.evidence}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <CopyButton text={idea.title} label="Salin Judul" />
                {onSelectIdeaForVideo && (
                  <button
                    type="button"
                    onClick={() => onSelectIdeaForVideo(idea.title)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
                  >
                    <span>Jadikan Video</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Kalender Konten — kalender bulan sungguhan dari slot turunan aplikasi */}
      {calendar.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-sky-400" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-slate-100">
                Kalender Konten ({managedCalendar.length} slot)
                {calendarIsDerived ? ' — dibuat aplikasi' : ''}
              </h4>
              <Tooltip
                text="Slot unggah dibuat aplikasi secara deterministik dari ide teratas berperingkat dan frekuensi unggah profil, bukan karangan Periset. Hasil riset lama dengan kalender model ditampilkan apa adanya. Tandai slot yang sudah dibuat/dibatalkan dan geser tanggalnya — tersimpan di browser ini."
                label="Panduan Kalender Konten"
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {statusCounts.planned} direncanakan · {statusCounts.done} sudah dibuat ·{' '}
              {statusCounts.cancelled} batal
            </p>
          </div>

          {/* Grid bulan */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => shiftViewMonth(-1)}
                aria-label="Bulan sebelumnya"
                className="rounded-lg border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <p className="text-sm font-semibold text-slate-100">
                {monthLabelId(viewYear, viewMonth)}
              </p>
              <div className="flex items-center gap-1.5">
                {firstSlotDate && (
                  <button
                    type="button"
                    onClick={jumpToFirstSlotMonth}
                    className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                  >
                    Ke bulan slot pertama
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => shiftViewMonth(1)}
                  aria-label="Bulan berikutnya"
                  className="rounded-lg border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">
              {WEEKDAY_HEADER_ID.map((day) => (
                <div key={day} className="py-1">
                  {day}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((cell, idx) => {
                if (cell.day === null) {
                  return <div key={`blank-${idx}`} className="min-h-14 rounded-lg" />;
                }
                const daySlots = slotsByDate.get(cell.dateISO as string) ?? [];
                const isToday = cell.dateISO === todayISO();
                return (
                  <div
                    key={cell.dateISO}
                    className={`min-h-14 rounded-lg border p-1 ${
                      isToday
                        ? 'border-sky-500/60 bg-sky-950/30'
                        : 'border-slate-800 bg-slate-900/40'
                    }`}
                  >
                    <p
                      className={`text-[11px] font-semibold ${
                        isToday ? 'text-sky-300' : 'text-slate-400'
                      }`}
                    >
                      {cell.day}
                    </p>
                    <div className="mt-0.5 space-y-0.5">
                      {daySlots.map((slot) => (
                        <p
                          key={`${slot.originalDateISO}-${slot.topic}`}
                          title={`${slot.topic} — ${CALENDAR_SLOT_STATUS_LABELS[slot.status]}${slot.shifted ? ' (digeser)' : ''}`}
                          className={`truncate rounded px-1 py-0.5 text-[10px] leading-tight ${
                            slot.status === 'done'
                              ? 'bg-emerald-500/20 text-emerald-200 line-through'
                              : slot.status === 'cancelled'
                                ? 'bg-rose-500/15 text-rose-300 line-through'
                                : 'bg-sky-500/15 text-sky-200'
                          }`}
                        >
                          {slot.status === 'done' ? '✓ ' : slot.status === 'cancelled' ? '✕ ' : ''}
                          {slot.topic}
                          {slot.shifted ? ' ↷' : ''}
                        </p>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
              Slot dihitung dari {derived?.slotsPerWeek ?? '?'} unggahan/minggu (frekuensi
              profil) × ide teratas. Klik tombol di daftar bawah untuk menandai atau
              menggeser slot; tandaan tersimpan di browser ini.
            </p>
          </div>

          {/* Daftar slot terkelola */}
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900/70 text-slate-400">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium">Tanggal / Hari</th>
                  <th className="px-3.5 py-2.5 font-medium">Topik</th>
                  <th className="px-3.5 py-2.5 font-medium">Platform</th>
                  <th className="px-3.5 py-2.5 font-medium">Status</th>
                  <th className="px-3.5 py-2.5 font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {managedCalendar.map((slot, idx) => (
                  <tr
                    key={`${slot.originalDateISO}-${slot.topic}-${idx}`}
                    className={`hover:bg-slate-900/40 ${
                      slot.status === 'cancelled' ? 'opacity-60' : ''
                    }`}
                  >
                    <td className="px-3.5 py-2.5 font-medium whitespace-nowrap text-slate-300">
                      {slot.dateLabel}
                      {slot.shifted && (
                        <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          digeser
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5">{slot.topic}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-sky-300">
                      {label(slot.platform)}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          slot.status === 'done'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : slot.status === 'cancelled'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-slate-700/60 text-slate-300'
                        }`}
                      >
                        {CALENDAR_SLOT_STATUS_LABELS[slot.status]}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSlotStatus(slot, 'done')}
                          className="rounded-md border border-emerald-500/40 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/15"
                        >
                          {slot.status === 'done' ? '↩ Batalkan tanda' : '✓ Sudah dibuat'}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSlotStatus(slot, 'cancelled')}
                          className="rounded-md border border-rose-500/40 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/15"
                        >
                          {slot.status === 'cancelled' ? '↩ Urungkan batal' : '✕ Batal'}
                        </button>
                        <button
                          type="button"
                          disabled={!slot.dateISO}
                          title={slot.dateISO ? 'Geser 1 hari lebih awal' : 'Slot tanpa tanggal tidak bisa digeser'}
                          onClick={() => shiftSlot(slot, -1)}
                          className="rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                        >
                          ← −1 hari
                        </button>
                        <button
                          type="button"
                          disabled={!slot.dateISO}
                          title={slot.dateISO ? 'Geser 1 hari lebih lambat' : 'Slot tanpa tanggal tidak bisa digeser'}
                          onClick={() => shiftSlot(slot, 1)}
                          className="rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                        >
                          +1 hari →
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

    </div>
  );
};
