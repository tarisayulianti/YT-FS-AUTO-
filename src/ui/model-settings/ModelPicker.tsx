import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  filterPickerOptions,
  type PickerOption,
} from './taskModel';

const MAX_SHOWN = 100;

/**
 * Layar pilih model bersama untuk semua tugas: cari di atas, daftar model
 * gratis dulu baru berbayar, klik = langsung kepakai.
 */
export const ModelPicker: React.FC<{
  taskLabel: string;
  currentModel: string;
  options: PickerOption[];
  emptyHint: string;
  onPick: (modelId: string) => void;
}> = ({ taskLabel, currentModel, options, emptyHint, onPick }) => {
  const [query, setQuery] = useState('');
  const matched = useMemo(() => filterPickerOptions(options, query), [options, query]);
  const shown = matched.slice(0, MAX_SHOWN);
  const free = shown.filter((o) => o.isFree);
  const paid = shown.filter((o) => !o.isFree);

  const renderOption = (o: PickerOption) => {
    const active = o.id === currentModel;
    return (
      <li key={o.id}>
        <button
          type="button"
          aria-label={`Pakai model ${o.id} untuk ${taskLabel}`}
          aria-pressed={active}
          onClick={() => onPick(o.id)}
          className={`flex w-full items-center gap-1.5 px-1 py-1 text-left hover:bg-slate-900/70 ${
            active ? 'bg-sky-500/10' : ''
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-slate-100">{o.name}</span>
            <span className="block truncate font-mono text-[10px] leading-3 text-slate-500">{o.id}</span>
          </span>
          <span
            className={`rounded border px-1 text-[9px] leading-4 font-medium ${
              o.isFree
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-600 bg-slate-800 text-slate-300'
            }`}
          >
            {o.isFree ? 'Gratis' : 'Berbayar'}
          </span>
          {o.thinksFirst && (
            <span className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-200">
              Mikir dulu
            </span>
          )}
          {active && <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />}
        </button>
      </li>
    );
  };

  return (
    <div>
      <input
        type="text"
        aria-label={`Cari model untuk ${taskLabel}`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Cari model… (${options.length} tersedia)`}
        className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
      />
      {options.length === 0 ? (
        <p className="py-2 text-xs text-slate-400">{emptyHint}</p>
      ) : matched.length === 0 ? (
        <p className="py-2 text-xs text-slate-400">
          Tidak ada model cocok dengan “{query}”. ID model bisa diketik manual di detail
          teknis di bawah.
        </p>
      ) : (
        <>
          {free.length > 0 && (
            <>
              <h4 className="pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Gratis
              </h4>
              <ul className="divide-y divide-slate-800/70">{free.map(renderOption)}</ul>
            </>
          )}
          {paid.length > 0 && (
            <>
              <h4 className="pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Berbayar
              </h4>
              <ul className="divide-y divide-slate-800/70">{paid.map(renderOption)}</ul>
            </>
          )}
          {matched.length > shown.length && (
            <p className="py-1.5 text-[11px] text-slate-400">
              {matched.length} model cocok, tampil {shown.length}. Persempit pencarian untuk
              melihat sisanya.
            </p>
          )}
        </>
      )}
    </div>
  );
};
