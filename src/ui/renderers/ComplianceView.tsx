import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ComplianceOutput } from '../../../shared/agentSchemas';
import { KNOWLEDGE_STALE_DAYS } from '../../../shared/constants';
import { label } from '../../config/labels';
import { useOptionalStore } from '../../state/store';
import { StatusBadge } from '../components/StatusBadge';
import { Tooltip } from '../components/Tooltip';

export interface ComplianceViewProps {
  data: ComplianceOutput;
  searchUsed?: boolean;
  groundedSourceCount?: number;
  repairedWithoutGrounding?: boolean;
  staleKnowledgeCount?: number;
}

function countStaleKnowledgeBlocks(blocks: Array<{ verifiedAt: string }>): number {
  const now = Date.now();
  const staleMs = KNOWLEDGE_STALE_DAYS * 86_400_000;
  return blocks.filter((b) => {
    const parsed = Date.parse(b.verifiedAt);
    return !Number.isNaN(parsed) && now - parsed > staleMs;
  }).length;
}

export const ComplianceView: React.FC<ComplianceViewProps> = ({
  data,
  searchUsed = false,
  groundedSourceCount = 0,
  repairedWithoutGrounding = false,
  staleKnowledgeCount,
}) => {
  const store = useOptionalStore();
  const issues = data.issues ?? [];
  const similarityRisks = data.similarityRisks ?? [];

  const staleCount = staleKnowledgeCount;

  const isPass = data.verdict === 'pass';
  const unverifiedPass =
    isPass &&
    (!searchUsed || groundedSourceCount === 0 || staleCount === undefined || staleCount > 0 || repairedWithoutGrounding);
  const passTone: 'green' | 'amber' | undefined = isPass
    ? unverifiedPass
      ? 'amber'
      : 'green'
    : undefined;

  return (
    <div className="space-y-5">
      {/* Header Verdict & Disclaimer Wajib BP 7.2 */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {isPass && !unverifiedPass ? (
              <ShieldCheck
                data-verdict-icon="green"
                className="h-5 w-5 text-emerald-400"
                aria-hidden="true"
              />
            ) : (
              <ShieldAlert
                data-verdict-icon={isPass ? 'yellow' : 'alert'}
                className={`h-5 w-5 ${data.verdict === 'reject' ? 'text-rose-400' : 'text-amber-400'}`}
                aria-hidden="true"
              />
            )}
            <h4 className="text-sm font-semibold text-slate-100">Keputusan Pemeriksaan Kepatuhan</h4>
            <Tooltip
              text="Menilai keaslian konten, transparansi label AI/sintetis, keamanan hak cipta, topik sensitif, serta jarak kemiripan dari referensi gaya."
              label="Panduan Pemeriksaan Kepatuhan"
            />
          </div>
          <StatusBadge value={data.verdict} kind="verdict" toneOverride={passTone} />
        </div>

        {/* Chip Bukti Dasar Kepatuhan (W-02) */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]" data-compliance-evidence="">
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium ${
              searchUsed
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {searchUsed ? 'Pencarian web: aktif' : 'Pencarian web: tidak aktif'}
          </span>
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium tabular-nums ${
              groundedSourceCount > 0
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            Sumber grounding: {groundedSourceCount}
          </span>
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium tabular-nums ${
              staleCount === 0
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            Blok pengetahuan usang: {staleCount !== undefined ? staleCount : 'tidak diketahui'}
          </span>
          {repairedWithoutGrounding && (
            <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-medium text-amber-200">
              Diperbaiki tanpa data pencarian
            </span>
          )}
        </div>

        {unverifiedPass && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs font-medium text-amber-200"
          >
            Verdict ini belum didukung data pencarian terbaru
          </div>
        )}

        <p className="rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-2 text-xs text-amber-100">
          Catatan Penting: Penilaian ini adalah <strong>tinjauan heuristik otomatis</strong> sebagai panduan kreator, bukan keputusan resmi YouTube/TikTok dan bukan nasihat hukum/medis/keuangan.
        </p>

        {data.notes && (
          <p className="text-xs leading-relaxed text-slate-300 whitespace-pre-line">
            {data.notes}
          </p>
        )}

        {data.checks && (
          <div className="space-y-1.5" data-compliance-checks="">
            {(
              [
                ['Konsen aktor', data.checks.actorConsent],
                ['Label AI/disclosure', data.checks.aiDisclosure],
                ['Lisensi musik', data.checks.musicLicense],
              ] as const
            ).map(([labelText, check]) => (
              <p key={labelText} className="text-xs leading-relaxed text-slate-300">
                <span className="font-semibold text-slate-100">{labelText}: </span>
                <span
                  className={
                    check.status === 'pass'
                      ? 'text-emerald-300'
                      : check.status === 'fail'
                        ? 'text-rose-300'
                        : 'text-slate-400'
                  }
                >
                  {check.status === 'pass'
                    ? 'lolos'
                    : check.status === 'fail'
                      ? 'belum beres'
                      : 'tidak berlaku'}
                </span>
                {' — '}
                {check.evidence}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Daftar Issues */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold text-slate-100">
            Temuan & Saran Perbaikan ({issues.length})
          </h4>
          <Tooltip
            text="Setiap temuan mengarah langsung ke agent terkait (Penulis Naskah, Pengarah Visual, atau Packaging & SEO) agar revisi terarah."
            label="Panduan Temuan Kepatuhan"
          />
        </div>

        {issues.length === 0 ? (
          <div className={`rounded-xl border px-4 py-3 text-xs ${
            unverifiedPass
              ? 'border-slate-800 bg-slate-900/50 text-slate-300'
              : 'border-emerald-500/20 bg-emerald-950/20 text-emerald-200'
          }`}>
            {unverifiedPass
              ? 'Tidak ada temuan pada pemeriksaan heuristik ini'
              : 'Tidak ada pelanggaran atau catatan revisi yang ditemukan pada pemeriksaan ini.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {issues.map((issue, idx) => (
              <div
                key={`issue-${idx}`}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge value={issue.severity} kind="severity" />
                    <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs font-medium text-sky-300">
                      Agent Terkait: {label(issue.relatedAgent)}
                    </span>
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-slate-200">
                  <span className="font-semibold text-rose-200">Masalah: </span>
                  {issue.problem}
                </p>
                <p className="text-xs leading-relaxed text-slate-300">
                  <span className="font-semibold text-emerald-300">Saran Perbaikan: </span>
                  {issue.fix}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Risiko Kemiripan Gaya */}
      {similarityRisks.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold text-slate-100">
              Risiko Kemiripan terhadap Referensi ({similarityRisks.length})
            </h4>
            <Tooltip
              text="Mengukur apakah konsep terlalu meniru ciri khas referensi kreator lain sehingga berisiko dianggap tidak autentik."
              label="Panduan Risiko Kemiripan"
            />
          </div>
          <div className="space-y-2">
            {similarityRisks.map((risk, idx) => (
              <div
                key={`${risk.referenceId}-${idx}`}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-mono text-xs text-slate-400">
                    Referensi: {risk.referenceId}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-200">{risk.reason}</p>
                </div>
                <StatusBadge value={risk.level} kind="severity" />
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
};
