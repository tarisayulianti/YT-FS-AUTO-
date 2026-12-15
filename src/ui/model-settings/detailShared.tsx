import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, XCircle, Zap } from 'lucide-react';
import { label } from '../../config/labels';
import { SlidePanel } from './SlidePanel';
import type { ModelSettingsController } from './useModelSettings';

/** Panel geser satu tugas: judul, peringatan, Tes, isi, teknis dilipat. */
export const TaskScreen: React.FC<{
  title: string;
  subtitle?: string;
  warnings?: string[];
  onBack: () => void;
  testLabel?: string;
  testing?: boolean;
  onTest?: () => void;
  children: React.ReactNode;
  technical?: React.ReactNode;
}> = ({ title, subtitle, warnings, onBack, testLabel, testing, onTest, children, technical }) => (
  <SlidePanel
    title={title}
    subtitle={subtitle}
    closeLabel="Semua tugas"
    onClose={onBack}
    headerAction={
      onTest ? (
        <button
          type="button"
          disabled={testing}
          onClick={onTest}
          className="inline-flex shrink-0 items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-60"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {testLabel ?? 'Tes'}
        </button>
      ) : undefined
    }
  >
    {warnings && warnings.length > 0 && (
      <div
        role="alert"
        className="mb-2 flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-100"
      >
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
        <ul className="list-inside list-disc space-y-1">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      </div>
    )}
    <div>{children}</div>
    {technical && (
      <details className="mt-3 border-t border-slate-800 pt-2">
        <summary className="cursor-pointer text-xs font-semibold text-slate-200">
          Detail teknis
        </summary>
        <div className="space-y-2 pt-2">{technical}</div>
      </details>
    )}
  </SlidePanel>
);

/** Pilihan sebagai tombol chip yang kelihatan — bukan dropdown. */
export const ChoiceChips: React.FC<{
  fieldLabel: string;
  value: string;
  options: { value: string; text: string; disabled?: boolean }[];
  onChange: (value: string) => void;
}> = ({ fieldLabel, value, options, onChange }) => (
  <div>
    <span className="mb-1 block text-[11px] font-medium text-slate-200">{fieldLabel}</span>
    <div className="flex flex-wrap gap-1" role="group" aria-label={fieldLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium disabled:opacity-50 ${
            o.value === value
              ? 'border-sky-400 bg-sky-500/20 text-sky-100'
              : 'border-slate-700 text-slate-300 hover:bg-slate-800'
          }`}
        >
          {o.text}
        </button>
      ))}
    </div>
  </div>
);

/**
 * Pilihan provider sebagai chip yang kelihatan, dengan konfirmasi bila
 * ganti provider menghapus model/cadangan yang sekarang.
 */
export const ProviderField: React.FC<{
  c: ModelSettingsController;
  id: string;
  fieldLabel: string;
  value: string;
  options: string[];
  legacyValue?: string;
  confirmText: (nextProvider: string) => string | null;
  onChange: (nextProvider: string) => void;
}> = ({ c, fieldLabel, value, options, legacyValue, confirmText, onChange }) => {
  const [pending, setPending] = useState<string | null>(null);
  const unavailable = (pid: string) => {
    if (pid === 'elevenlabs') {
      return Boolean(c.statusData?.elevenLabs && !c.statusData.elevenLabs.keyConfigured);
    }
    const info = c.statusData?.providers.find((p) => p.id === pid);
    return Boolean(info && !info.available);
  };
  return (
    <div>
      <ChoiceChips
        fieldLabel={fieldLabel}
        // Provider lama tetap yang terpilih sampai user klik "Lanjut
        // ganti" — chip pending tidak boleh tampak sudah berganti.
        value={value}
        options={options.map((pid) => ({
          value: pid,
          text: `${label(pid)}${pid === legacyValue ? ' (data lama)' : ''}${unavailable(pid) ? ' (belum tersedia)' : ''}`,
        }))}
        onChange={(next) => {
          if (next === value) {
            setPending(null);
            return;
          }
          if (confirmText(next)) setPending(next);
          else onChange(next);
        }}
      />
      {pending && (
        <div
          role="alert"
          className="mt-1.5 rounded border border-amber-500/40 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-100"
        >
          <p>{confirmText(pending)}</p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                onChange(pending);
                setPending(null);
              }}
              className="rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              Lanjut ganti
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200 hover:bg-slate-800"
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/** ID model diketik manual (model di luar daftar pilihan). */
export const ManualModelField: React.FC<{
  id: string;
  fieldLabel: string;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
}> = ({ id, fieldLabel, value, disabled, placeholder, onChange, onBlur }) => (
  <div>
    <label htmlFor={id} className="mb-0.5 block text-[11px] font-medium text-slate-200">
      {fieldLabel}
    </label>
    <input
      id={id}
      type="text"
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => onBlur?.(e.target.value)}
      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-100 disabled:opacity-60"
    />
  </div>
);

/** Hasil tes model yang baru diganti — tampil di tempat, satu model satu tes. */
export const ModelTestBanner: React.FC<{
  c: ModelSettingsController;
  taskKey: string;
}> = ({ c, taskKey }) => {
  const t = c.modelTests[taskKey];
  if (!t) return null;
  const cls =
    t.state === 'ok'
      ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-100'
      : t.state === 'fail'
        ? 'border-rose-500/40 bg-rose-950/50 text-rose-100'
        : 'border-sky-500/40 bg-sky-950/40 text-sky-100';
  return (
    <div
      role={t.state === 'fail' ? 'alert' : 'status'}
      data-model-test={t.state}
      className={`mt-2 flex items-start gap-1.5 rounded border px-2 py-1.5 text-[11px] ${cls}`}
    >
      {t.state === 'testing' ? (
        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
      ) : t.state === 'ok' ? (
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>
        {t.message}
        {t.state === 'fail' && ' Pilih model lain, langsung dites lagi.'}
      </span>
    </div>
  );
};
