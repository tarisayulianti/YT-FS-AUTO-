import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AuditOutput } from '../../../shared/agentSchemas';
import { StatusBadge } from '../components/StatusBadge';
import { TechDetails } from '../components/TechDetails';
import { Tooltip } from '../components/Tooltip';

export interface AuditViewProps {
  data: AuditOutput;
}

export interface AuditVerdict {
  /** Lolos = tidak ada temuan serius dan tidak ada video berisiko tinggi. */
  passed: boolean;
  seriousCount: number;
  highRiskVideoCount: number;
}

export function auditVerdict(data: AuditOutput): AuditVerdict {
  const seriousCount = (data.findings ?? []).filter((f) => f.severity === 'high').length;
  const highRiskVideoCount = (data.perVideo ?? []).filter(
    (v) => v.riskLevel === 'high'
  ).length;
  return {
    passed: seriousCount === 0 && highRiskVideoCount === 0,
    seriousCount,
    highRiskVideoCount,
  };
}

const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
/** Arti tingkat masalah dalam bahasa biasa. */
const SEVERITY_PLAIN: Record<string, string> = {
  high: 'Perlu diperbaiki dulu sebelum tayang',
  medium: 'Sebaiknya diperbaiki',
  low: 'Tidak mendesak, bisa ditunda',
};

export const AuditView: React.FC<AuditViewProps> = ({ data }) => {
  const perVideo = data.perVideo ?? [];
  const findings = [...(data.findings ?? [])].sort(
    (a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9)
  );
  const score = Math.max(0, Math.min(100, Math.round(data.variationScore ?? 0)));
  const verdict = auditVerdict(data);

  const scoreColor =
    score >= 75 ? 'bg-emerald-500' : score >= 50 ? 'bg-amber-400' : 'bg-rose-500';

  return (
    <div className="space-y-5">
      {/* Hasil besar: lolos / belum lolos */}
      <div
        role="status"
        className={`rounded-xl border px-4 py-4 text-center ${
          verdict.passed
            ? 'border-emerald-500/40 bg-emerald-950/40'
            : 'border-rose-500/40 bg-rose-950/40'
        }`}
      >
        <p
          className={`text-lg font-bold ${
            verdict.passed ? 'text-emerald-200' : 'text-rose-200'
          }`}
        >
          {verdict.passed
            ? '✓ LOLOS (dari ringkasan teks) — Video siap tayang'
            : `✕ BELUM LOLOS (dari ringkasan teks) — Ada ${verdict.seriousCount + verdict.highRiskVideoCount} masalah serius`}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">
          {verdict.passed
            ? 'Tidak ada masalah serius ditemukan dari ringkasan teks yang dimasukkan. Ini bukan penilaian video sungguhan — tonton videonya sebelum tayang.'
            : 'Perbaiki masalah di bawah ini sebelum video ditayangkan.'}
        </p>
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-2 text-left text-[11px] leading-relaxed text-amber-100">
          Dinilai dari ringkasan teks, bukan video sungguhan — audit ini tidak
          menonton gambar, suara, atau gerakan video.
        </p>
      </div>

      {/* Keragaman pola antar video */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {score >= 70 ? (
              <ShieldCheck className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-amber-400" aria-hidden="true" />
            )}
            <h4 className="text-sm font-semibold text-slate-100">
              Keragaman pola video
            </h4>
            <Tooltip
              text="Seberapa beragam pembuka, topik, dan penyajian antar video. Makin tinggi makin bagus; skor rendah berarti polanya terlalu mirip."
              label="Panduan Keragaman Pola"
            />
          </div>
          <span className="font-mono text-lg font-bold text-slate-100 tabular-nums">
            {score}/100
          </span>
        </div>

        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all ${scoreColor}`}
            style={{ width: `${score}%` }}
          />
        </div>

        <p className="rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-2 text-xs text-amber-100">
          Catatan: ini tinjauan otomatis dari ringkasan teks video yang
          dimasukkan, bukan penilaian video sungguhan dan bukan penilaian
          resmi YouTube atau TikTok.
        </p>

        {data.notes && (
          <p className="text-xs leading-relaxed text-slate-300 whitespace-pre-line">
            {data.notes}
          </p>
        )}
      </div>

      {/* Penilaian per video — detail teknis, dilipat */}
      {perVideo.length > 0 && (
        <TechDetails summary={`Lihat penilaian tiap video (${perVideo.length})`}>
          <div className="space-y-2">
            {perVideo.map((item, idx) => (
              <div
                key={`${item.title}-${idx}`}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-100">{item.title}</p>
                  <StatusBadge value={item.riskLevel} kind="severity" />
                </div>
                {item.reasons && item.reasons.length > 0 && (
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-400">
                    {item.reasons.map((r, rIdx) => (
                      <li key={`reason-${rIdx}`}>{r}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </TechDetails>
      )}

      {/* Daftar masalah — bahasa biasa, yang paling penting dulu */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold text-slate-100">
            Masalah yang ditemukan ({findings.length})
          </h4>
          <Tooltip
            text="Saran perbaikan agar kumpulan video tidak terasa seperti template yang diulang-ulang."
            label="Panduan Temuan Audit"
          />
        </div>
        <p className="text-xs text-slate-400">
          Diurutkan dari yang paling penting. Perbaiki yang bertanda “Perlu diperbaiki dulu” sebelum tayang.
        </p>

        {findings.length === 0 ? (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200">
            Tidak ditemukan pola berulang yang mengkhawatirkan pada kumpulan video ini.
          </div>
        ) : (
          <div className="space-y-2.5">
            {findings.map((finding, idx) => (
              <div
                key={`finding-${idx}`}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={finding.severity} kind="severity" />
                  <span className="text-[11px] text-slate-400">
                    {SEVERITY_PLAIN[finding.severity] ?? ''}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-200">
                  <span className="font-semibold text-rose-200">Masalah: </span>
                  {finding.problem}
                </p>
                <p className="text-xs leading-relaxed text-slate-300">
                  <span className="font-semibold text-emerald-300">Cara memperbaiki: </span>
                  {finding.fix}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
