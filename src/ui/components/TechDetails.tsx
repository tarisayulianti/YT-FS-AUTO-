import React from 'react';

/**
 * Lipatan "Lihat detail teknis" — dipakai semua halaman Faceless Studio
 * supaya data teknis (tabel model, blok pengetahuan, riwayat mentah, JSON)
 * tertutup secara default dan tampilan utama tetap satu tujuan.
 * Isi tetap ada di DOM (tidak dihapus), jadi tes & pembaca layar tetap
 * bisa menemukannya; hanya visualnya yang dilipat.
 */
export const TechDetails: React.FC<{
  summary?: string;
  children: React.ReactNode;
  testId?: string;
  /** Buka secara default (mis. grup yang masih bermasalah/belum diatur). */
  defaultOpen?: boolean;
}> = ({ summary = 'Lihat detail teknis', children, testId, defaultOpen = false }) => {
  return (
    <details
      data-testid={testId ?? 'detail-teknis'}
      open={defaultOpen}
      className="rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-2"
    >
      <summary className="cursor-pointer rounded text-xs font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
        {summary}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
};
