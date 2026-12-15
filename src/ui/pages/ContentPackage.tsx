import React, { useEffect, useState } from 'react';
import { CheckCircle2, Package } from 'lucide-react';
import { NICHE_VALIDATION_THRESHOLDS_CONFIG } from '../../../shared/nicheValidationConfig';
import {
  CONTENT_PACKAGE_OPTIONS,
  CONTENT_PACKAGE_STORAGE_KEY,
  readStoredContentPackageId,
  resolveContentPackage,
  type ContentPackageOption,
} from '../../../shared/contentPackages';
import { useStore } from '../../state/store';
import { PurposeBanner } from '../components/PurposeBanner';
import { TechDetails } from '../components/TechDetails';

// Re-export supaya impor lama (mis. tes) tetap jalan; sumber tunggal ada
// di shared/contentPackages.ts.
export { CONTENT_PACKAGE_OPTIONS, CONTENT_PACKAGE_STORAGE_KEY };
export type { ContentPackageOption } from '../../../shared/contentPackages';

/**
 * Langkah 1 Persiapan — pilih paket / jenis video yang mau dibuat.
 * Pilihan disimpan di localStorage browser dan DIBACA Rencana Video:
 * paket aktif ditampilkan di form run dan target durasinya dipakai
 * pipeline sebagai targetDuration run (menang atas durasi profil).
 * Halaman ini tidak mengubah logika pipeline, QC, atau EDL apa pun.
 */

export const ContentPackage: React.FC = () => {
  const { dispatch } = useStore();
  const [selectedId, setSelectedId] = useState<string>(() => readStoredContentPackageId());

  useEffect(() => {
    try {
      window.localStorage.setItem(CONTENT_PACKAGE_STORAGE_KEY, selectedId);
    } catch {
      // Abaikan bila penyimpanan browser tidak tersedia.
    }
  }, [selectedId]);

  const selected = resolveContentPackage(selectedId) ?? CONTENT_PACKAGE_OPTIONS[0];
  const thresholds = NICHE_VALIDATION_THRESHOLDS_CONFIG;

  return (
    <div className="space-y-6">
      <PurposeBanner
        step={1}
        tabLabel="Paket Konten"
        groupLabel="Persiapan · langkah 1 dari 5"
        title="Pilih paket / jenis video yang mau lo buat."
        doText={
          <>
            Lo cuma perlu <b className="text-slate-100">pilih satu kartu</b> di bawah. Paket
            itu yang nentuin bentuk videonya — durasi dan formatnya diatur otomatis, lo
            nggak perlu mikir teknisnya.
          </>
        }
        doneWhen="satu kartu kepilih (ada tanda ✓)."
        primaryAction={
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'setup' })}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-6 py-3 text-sm font-bold text-slate-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
          >
            Sudah pilih? Lanjut ke Setup Channel →
          </button>
        }
      />

      <p role="status" className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-300">
        Status paket: <strong>Paket terpilih: {selected?.title ?? '-'}</strong> — target
        durasi {selected?.targetDuration ?? '-'} dipakai sebagai durasi run di Studio
        Video (menang atas durasi profil).
      </p>

      <div className="grid gap-4 md:grid-cols-3" role="radiogroup" aria-label="Pilih paket konten">
        {CONTENT_PACKAGE_OPTIONS.map((option) => {
          const active = option.id === selectedId;
          return (
            <article
              key={option.id}
              className={`flex flex-col gap-3 rounded-2xl border p-5 ${
                active
                  ? 'border-sky-500/60 bg-sky-950/30 ring-1 ring-sky-500/40'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <Package className="h-5 w-5 shrink-0 text-sky-300" aria-hidden="true" />
                {option.badge && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    {option.badge}
                  </span>
                )}
              </div>
              <h3 className="text-base font-bold text-slate-50">{option.title}</h3>
              <div className="flex flex-wrap gap-1.5">
                {option.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{option.description}</p>
              <ul className="space-y-1 text-xs text-slate-300">
                {option.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedId(option.id)}
                className={`mt-auto inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors ${
                  active
                    ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                    : 'border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/50 hover:text-white'
                }`}
              >
                {active ? 'Paket ini dipilih ✓' : 'Pilih paket ini'}
              </button>
            </article>
          );
        })}
      </div>

      <TechDetails summary="Lihat detail teknis">
        <p className="text-xs leading-relaxed text-slate-400">
          Template paket menyimpan: format rasio, target durasi, jumlah adegan, kebutuhan
          pemeran, dan ambang QA
          {thresholds.minRetentionEarlyPct !== null && thresholds.minApvPct !== null ? (
            <>
              {' '}
              (retensi 3–5 detik ≥ {thresholds.minRetentionEarlyPct}%, APV ≥{' '}
              {thresholds.minApvPct}%).
            </>
          ) : (
            ' (ambang QA belum dikonfigurasi — jangan mengarang angka pengganti).'
          )}{' '}
          Angka ambang ini dari config dan bisa diubah di Pengaturan Model. Pilihan paket
          disimpan di server (dan di-cache di browser ini); Rencana Video membaca pilihan ini dan memakai
          target durasi paket ({selected?.targetDuration ?? '-'}) sebagai durasi run —
          rasio format akhir tetap ikut platform target run.
        </p>
      </TechDetails>
    </div>
  );
};
