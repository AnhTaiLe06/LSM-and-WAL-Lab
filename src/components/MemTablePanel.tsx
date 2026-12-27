import React from 'react';
import { AlertTriangle, Cpu } from 'lucide-react';
import type { MemEntry, ReadStep } from '../engine/types';

interface MemTablePanelProps {
  entries: MemEntry[];
  threshold: number;
  crashed: boolean;
  lastWrittenKey: string | null;
  activeReadStep: ReadStep | null;
  readQueryKey: string | null;
  onSelectKey: (key: string) => void;
}

export const MemTablePanel: React.FC<MemTablePanelProps> = ({
  entries,
  threshold,
  crashed,
  lastWrittenKey,
  activeReadStep,
  readQueryKey,
  onSelectKey,
}) => {
  const fillPct = Math.min(100, Math.round((entries.length / threshold) * 100));
  const isNearFull = entries.length >= threshold - 1 && !crashed;
  const isHighlighted = activeReadStep?.targetType === 'memtable';

  const highlightRing = isHighlighted
    ? activeReadStep.outcome === 'hit'
      ? 'border-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.22)]'
      : activeReadStep.outcome === 'tombstone'
      ? 'border-rose-400 shadow-[0_0_24px_rgba(244,63,94,0.22)]'
      : 'border-sky-500/70 shadow-[0_0_18px_rgba(56,189,248,0.14)]'
    : crashed
    ? 'border-rose-500/60 shadow-[0_0_24px_rgba(244,63,94,0.16)]'
    : 'border-[#222736]';

  return (
    <section
      aria-label="In-Memory MemTable"
      data-testid="memtable-panel"
      className={`relative flex flex-col overflow-hidden rounded-lg border bg-[#11151e] transition-all duration-200 min-h-[240px] lg:h-full lg:min-h-0 ${highlightRing} ${
        crashed ? 'animate-crash' : ''
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#1d2331] px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Cpu
            className={`h-4 w-4 shrink-0 ${crashed ? 'text-rose-400' : 'text-sky-400'}`}
            aria-hidden="true"
          />
          <h2 className="text-[13px] font-semibold text-slate-100 truncate">
            In-Memory MemTable
          </h2>
          <span className="hidden text-[11px] text-slate-500 sm:inline whitespace-nowrap">
            · Sorted Map
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isHighlighted && (
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                activeReadStep.outcome === 'hit'
                  ? 'bg-sky-500/20 text-sky-300'
                  : activeReadStep.outcome === 'tombstone'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-slate-700/60 text-slate-300'
              }`}
            >
              {activeReadStep.outcome === 'hit'
                ? 'HIT (0 disk I/O)'
                : activeReadStep.outcome === 'tombstone'
                ? 'TOMBSTONE HIT'
                : 'STEP 1: MISS'}
            </span>
          )}
          <span
            data-testid="memtable-fill-text"
            className="font-mono text-[11px] font-medium text-sky-300 tabular-nums whitespace-nowrap"
          >
            {entries.length} / {threshold} entries
          </span>
        </div>
      </div>

      {/* Live Fill Bar */}
      <div className="border-b border-[#1a202c] bg-[#0d1017] px-4 py-2">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1f2534]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              crashed
                ? 'bg-rose-500'
                : isNearFull
                ? 'bg-amber-400'
                : 'bg-sky-400'
            }`}
            style={{ width: `${crashed ? 0 : fillPct}%` }}
          />
        </div>
      </div>

      {/* Content */}
      <div className="relative flex-1 overflow-y-auto p-3">
        {crashed ? (
          <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-rose-500/40 bg-rose-500/[0.05] px-4 py-6 text-center">
            <AlertTriangle className="mb-2 h-6 w-6 text-rose-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-rose-200">
              Process Terminated (SIGKILL)
            </p>
            <p className="mt-1 max-w-[300px] text-xs leading-relaxed text-slate-400">
              Volatile RAM cleared immediately. WAL tape and flushed SSTables remain intact on disk—click{' '}
              <span className="font-medium text-emerald-300">Recover from WAL</span> to replay unflushed writes.
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-400">MemTable is empty</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Writes append to the WAL first, then appear here in sorted key order.
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5" role="list">
            {entries.map((entry) => {
              const isTombstone = entry.op === 'TOMBSTONE';
              const isQueryMatch = isHighlighted && readQueryKey === entry.key;
              const isJustWritten = lastWrittenKey === entry.key;

              return (
                <li key={`${entry.key}-${entry.seq}`}>
                  <button
                    type="button"
                    onClick={() => onSelectKey(entry.key)}
                    title={`Click to load "${entry.key}" into the console`}
                    className={`flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      isQueryMatch
                        ? isTombstone
                          ? 'border-rose-400/70 bg-rose-500/15'
                          : 'border-sky-400/80 bg-sky-500/15'
                        : isTombstone
                        ? 'border-rose-500/25 bg-rose-500/[0.06] hover:border-rose-400/45'
                        : 'border-[#23293a] bg-[#161b26] hover:border-sky-500/40'
                    } ${isJustWritten ? 'animate-mem-in' : ''}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                        #{entry.seq}
                      </span>
                      <span className="font-mono text-xs font-semibold text-sky-200 truncate">
                        {entry.key}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isTombstone ? (
                        <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-300">
                          TOMBSTONE
                        </span>
                      ) : (
                        <span className="max-w-[180px] truncate font-mono text-xs text-slate-200">
                          {entry.value}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Subtle Read Path Order Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202c] bg-[#0d1017] px-4 py-1.5 text-[11px] text-slate-500">
        <span>Click any key to load into console</span>
        <span className="font-mono text-[10px] text-slate-400">
          GET: MemTable → L0 (newest→oldest) → L1
        </span>
      </div>
    </section>
  );
};
