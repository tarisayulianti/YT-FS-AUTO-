import React from 'react';

/**
 * Banner besar "Tab ini buat apa" di atas tiap tab Persiapan & Ide.
 * Bahasa Indonesia biasa: apa gunanya tab ini, lo cuma perlu ngapain,
 * selesai kalau apa — plus satu tombol utama besar.
 * Data teknis TIDAK masuk ke sini; lipat di <TechDetails> di bawah.
 */
export interface PurposeBannerProps {
  /** Nomor langkah (1-5) sesuai urutan sidebar. */
  step: number;
  /** Nama tab, mis. "Paket Konten". */
  tabLabel: string;
  /** Kelompok + posisi, mis. "Persiapan · langkah 1 dari 5". */
  groupLabel: string;
  /** Judul besar, mis. "Pilih paket / jenis video yang mau lo buat." */
  title: string;
  /** Penjelasan "lo cuma perlu ngapain" (boleh berisi <b>). */
  doText: React.ReactNode;
  /** Kriteria selesai, mis. "satu kartu kepilih (ada tanda ✓)". */
  doneWhen: string;
  /** Satu tombol utama besar untuk tab ini. */
  primaryAction: React.ReactNode;
}

export const PurposeBanner: React.FC<PurposeBannerProps> = ({
  step,
  tabLabel,
  groupLabel,
  title,
  doText,
  doneWhen,
  primaryAction,
}) => {
  return (
    <section
      aria-label={`Tab ini buat apa: ${tabLabel}`}
      className="rounded-2xl border border-sky-500/30 bg-sky-950/40 px-5 py-5"
    >
      <p className="flex flex-wrap items-center gap-2 text-xs text-sky-300">
        <span
          aria-hidden="true"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-sky-500 text-xs font-bold text-slate-950"
        >
          {step}
        </span>
        <span className="font-semibold text-slate-100">{tabLabel}</span>
        <span className="text-slate-400">· {groupLabel} · Tab ini buat apa:</span>
      </p>
      <h2 className="mt-3 text-xl font-bold leading-snug text-slate-50 sm:text-2xl">
        {title}
      </h2>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">{doText}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {primaryAction}
        <p className="text-xs text-slate-400">
          <strong className="font-semibold text-slate-200">Selesai kalau:</strong> {doneWhen}
        </p>
      </div>
    </section>
  );
};
