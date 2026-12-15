import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/**
 * Panel kecil dari kanan; di HP layar penuh.
 * Dipakai panel tugas di layar Model — daftar tetap di belakangnya.
 */
export const SlidePanel: React.FC<{
  title: string;
  subtitle?: string;
  closeLabel?: string;
  onClose: () => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, closeLabel, onClose, headerAction, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label="Tutup panel"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-slate-950/70"
      />
      <div className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-slate-800 bg-slate-950 shadow-2xl sm:w-[22rem] sm:max-w-[92vw]">
        <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            {closeLabel ?? 'Tutup'}
          </button>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold text-slate-50">{title}</h3>
            {subtitle && <p className="truncate text-[11px] text-slate-400">{subtitle}</p>}
          </div>
          {headerAction}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">{children}</div>
      </div>
    </div>
  );
};
