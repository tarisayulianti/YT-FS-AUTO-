import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { verifyAccessCode } from '../../api/client';

export interface AccessGateProps {
  onAuthenticated: () => void;
  initialError?: string | null;
}

export const AccessGate: React.FC<AccessGateProps> = ({
  onAuthenticated,
  initialError = null,
}) => {
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const trimmed = code.trim();
    if (!trimmed) {
      setError('Kode akses wajib diisi.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await verifyAccessCode(trimmed);
      setCode('');
      onAuthenticated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memverifikasi kode akses.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="access-gate"
      className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900/90 p-6 sm:p-8 shadow-xl space-y-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-100">
              Faceless Studio
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Masukkan kode akses studio (<code className="font-mono text-slate-300">APP_ACCESS_CODE</code>) untuk melanjutkan.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="access-code-input"
              className="block text-xs font-medium text-slate-200"
            >
              Kode Akses
            </label>
            <div className="relative">
              <input
                id="access-code-input"
                name="accessCode"
                type={showCode ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                value={code}
                disabled={submitting}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Masukkan kode akses..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                aria-label={showCode ? 'Sembunyikan kode akses' : 'Tampilkan kode akses'}
                className="absolute inset-y-0 right-1 my-auto flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {showCode ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs leading-relaxed text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || code.trim().length === 0}
            className="w-full inline-flex items-center justify-center rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors whitespace-nowrap"
          >
            {submitting ? 'Memeriksa...' : 'Masuk'}
          </button>
        </form>

        <p className="text-[11px] leading-relaxed text-slate-500">
          Verifikasi kode dilakukan di sisi server dengan masa sesi 24 jam.
        </p>
      </div>
    </div>
  );
};
