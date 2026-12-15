import React from 'react';
import {
  isWorkflowV2FullyPassed,
  workflowV2PassCount,
  type WorkflowStepV2,
  type WorkflowStepStatusV2,
} from '../../../shared/workflowV2';
import { CheckCircle2, XCircle, Clock, Ban, SkipForward, AlertTriangle } from 'lucide-react';

interface WorkflowV2StatusProps {
  steps: readonly WorkflowStepV2[];
}

export const WorkflowV2Status: React.FC<WorkflowV2StatusProps> = ({ steps }) => {
  const getBadge = (status: WorkflowStepStatusV2) => {
    switch (status) {
      case 'pass':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
            <CheckCircle2 className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            <span>Pass</span>
          </span>
        );
      case 'fail':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
            <XCircle className="h-3 w-3 text-rose-400" aria-hidden="true" />
            <span>Fail</span>
          </span>
        );
      case 'blocked':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/60 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
            <Ban className="h-3 w-3 text-rose-400" aria-hidden="true" />
            <span>Blocked</span>
          </span>
        );
      case 'not-configured':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
            <AlertTriangle className="h-3 w-3 text-amber-400" aria-hidden="true" />
            <span>Belum Dikonfigurasi</span>
          </span>
        );
      case 'skipped':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-400">
            <SkipForward className="h-3 w-3 text-slate-500" aria-hidden="true" />
            <span>Skipped</span>
          </span>
        );
      case 'running':
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-200 animate-pulse">
            <Clock className="h-3 w-3 text-sky-400" aria-hidden="true" />
            <span>Berjalan</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-400">
            <Clock className="h-3 w-3 text-slate-600" aria-hidden="true" />
            <span>Pending</span>
          </span>
        );
    }
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Orkestrasi Workflow v2 ({steps.length} Langkah)
        </h3>
        <span className="text-[11px] font-mono text-slate-400">
          {workflowV2PassCount(steps)} / {steps.length} Pass
          {isWorkflowV2FullyPassed(steps) ? ' — semua langkah lulus' : ''}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {steps.map((step, idx) => (
          <div
            key={step.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5 text-xs"
          >
            <div className="min-w-0">
              <p className="font-mono text-[11px] text-slate-500">
                #{String(idx + 1).padStart(2, '0')} · {step.module}
              </p>
              <p className="font-medium text-slate-200 truncate" title={step.name}>
                {step.name}
              </p>
              {step.detail && (
                <p className="text-[11px] text-slate-400 truncate" title={step.detail}>
                  {step.detail}
                </p>
              )}
            </div>
            <div className="shrink-0">{getBadge(step.status)}</div>
          </div>
        ))}
      </div>
    </div>
  );
};
