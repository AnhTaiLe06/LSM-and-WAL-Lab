import React from 'react';
import { formatBytes } from '../engine/storage';
import type { EngineMetrics, RecoveryReport } from '../engine/types';

interface MetricsStripProps {
  metrics: EngineMetrics;
  lastRecovery: RecoveryReport;
}

export const MetricsStrip: React.FC<MetricsStripProps> = ({
  metrics,
  lastRecovery,
}) => {
  const recoveryColor =
    lastRecovery.status === 'partial'
      ? 'text-rose-300'
      : lastRecovery.status === 'ok'
      ? 'text-emerald-300'
      : 'text-slate-400';

  return (
    <footer
      aria-label="Storage Engine Metrics"
      data-testid="metrics-strip"
      className="border-t border-[#222736] bg-[#10131a]"
    >
      <div className="mx-auto grid max-w-[1600px] grid-cols-2 gap-x-6 gap-y-2 px-4 py-2.5 sm:grid-cols-3 lg:flex lg:items-center lg:justify-between">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] text-slate-400 whitespace-nowrap">
            Logical Bytes Written
          </span>
          <span
            data-testid="metric-logical-bytes"
            className="font-mono text-xs font-semibold text-slate-100 tabular-nums whitespace-nowrap"
          >
            {formatBytes(metrics.logicalBytesWritten)}
          </span>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-[11px] text-slate-400 whitespace-nowrap">
            Disk Bytes Written
          </span>
          <span
            data-testid="metric-disk-bytes"
            className="font-mono text-xs font-semibold text-amber-300 tabular-nums whitespace-nowrap"
          >
            {formatBytes(metrics.diskBytesWritten)}
          </span>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-[11px] text-slate-400 whitespace-nowrap">
            Write Amplification
          </span>
          <span
            data-testid="metric-write-amp"
            className="font-mono text-xs font-semibold text-sky-300 tabular-nums whitespace-nowrap"
          >
            {metrics.writeAmplification > 0
              ? `${metrics.writeAmplification.toFixed(1)}×`
              : '0.0×'}
          </span>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-[11px] text-slate-400 whitespace-nowrap">
            Active SSTables
          </span>
          <span
            data-testid="metric-active-sstables"
            className="font-mono text-xs font-semibold text-slate-100 tabular-nums whitespace-nowrap"
          >
            {metrics.activeSSTables}
          </span>
        </div>

        <div className="col-span-2 flex items-baseline gap-2 sm:col-span-3 lg:max-w-[440px]">
          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
            Last Recovery Status
          </span>
          <span
            data-testid="metric-recovery-status"
            className={`truncate font-mono text-[11px] font-medium ${recoveryColor}`}
            title={lastRecovery.summary}
          >
            {lastRecovery.summary}
          </span>
        </div>
      </div>
    </footer>
  );
};
