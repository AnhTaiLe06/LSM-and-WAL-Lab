import React, { useEffect, useRef } from 'react';
import { ScrollText, ShieldAlert } from 'lucide-react';
import { formatTimestamp } from '../engine/storage';
import type { RecoveryReport, WalRecord } from '../engine/types';

interface WalPanelProps {
  records: WalRecord[];
  corruptLastEnabled: boolean;
  onToggleCorruptLast: () => void;
  lastRecovery: RecoveryReport;
  lastWrittenSeq: number | null;
}

export const WalPanel: React.FC<WalPanelProps> = ({
  records,
  corruptLastEnabled,
  onToggleCorruptLast,
  lastRecovery,
  lastWrittenSeq,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [records.length]);

  return (
    <section
      aria-label="Write-Ahead Log"
      data-testid="wal-panel"
      className="flex flex-col overflow-hidden rounded-lg border border-[#222736] bg-[#11151e] min-h-[240px] lg:h-full lg:min-h-0"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2331] px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <ScrollText className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <h2 className="text-[13px] font-semibold text-slate-100 truncate">
            Write-Ahead Log (WAL)
          </h2>
          <span className="hidden text-[11px] text-slate-500 sm:inline whitespace-nowrap">
            · Append-Only Tape
          </span>
          <span className="font-mono text-[11px] text-emerald-300/90 tabular-nums whitespace-nowrap">
            · {records.length} op{records.length === 1 ? '' : 's'}
          </span>
        </div>

        <label
          className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 ${
            corruptLastEnabled
              ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
              : 'border-[#2a3142] bg-[#161a24] text-slate-300 hover:border-rose-500/40'
          } ${records.length === 0 ? 'opacity-45 cursor-not-allowed' : ''}`}
        >
          <input
            type="checkbox"
            checked={corruptLastEnabled}
            onChange={onToggleCorruptLast}
            disabled={records.length === 0}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-[#0b0d12] accent-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          />
          <ShieldAlert
            className={`h-3 w-3 ${corruptLastEnabled ? 'text-rose-400' : 'text-slate-400'}`}
            aria-hidden="true"
          />
          Corrupt last record
        </label>
      </div>

      {/* Record Tape */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3">
        {records.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-400">WAL tape is empty</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Every SET and DEL is checksummed and fsynced here before touching RAM.
            </p>
          </div>
        ) : (
          <ol className="space-y-1.5" role="list">
            {records.map((rec) => {
              const isTombstone = rec.op === 'TOMBSTONE';
              const isCorrupt = rec.corrupted;
              const isStoppedHere = lastRecovery.corruptedSeq === rec.seq;
              const isNew = lastWrittenSeq === rec.seq;

              return (
                <li
                  key={rec.seq}
                  data-testid={isCorrupt ? 'wal-corrupted-record' : undefined}
                  className={`rounded-md border px-3 py-2 font-mono text-[11px] transition-colors ${
                    isCorrupt
                      ? 'border-rose-500/60 bg-rose-500/[0.09]'
                      : rec.flushed
                      ? 'border-[#1d2331] bg-[#0e121a] opacity-80'
                      : 'border-emerald-500/25 bg-emerald-500/[0.04]'
                  } ${isNew ? 'animate-wal-in' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-slate-500 tabular-nums shrink-0">
                        {rec.offset.toString().padStart(4, '0')} B
                      </span>
                      <span aria-hidden="true" className="text-slate-700">·</span>
                      <span
                        className={`tabular-nums shrink-0 ${
                          isCorrupt ? 'font-semibold text-rose-300 line-through decoration-rose-400' : 'text-emerald-300'
                        }`}
                        title={
                          isCorrupt
                            ? `Stored ${rec.storedCrc32} ≠ expected ${rec.crc32}`
                            : `CRC32 ${rec.storedCrc32} valid`
                        }
                      >
                        CRC:{rec.storedCrc32}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                          isCorrupt
                            ? 'bg-rose-500/25 text-rose-200'
                            : isTombstone
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {isCorrupt ? 'CRC BAD' : rec.op}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[10px] text-slate-500 tabular-nums shrink-0">
                      {rec.flushed && <span>checkpointed</span>}
                      {isStoppedHere && (
                        <span className="font-semibold text-rose-300">replay halted</span>
                      )}
                      <span>{formatTimestamp(rec.timestamp)}</span>
                    </div>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 min-w-0 truncate">
                      <span className="font-semibold text-slate-100">{rec.key}</span>
                      {!isTombstone && (
                        <>
                          <span className="text-slate-600">=</span>
                          <span className="truncate text-slate-300">{rec.value}</span>
                        </>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                      #{rec.seq} · {rec.sizeBytes}B
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
};
