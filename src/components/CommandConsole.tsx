import React from 'react';
import {
  Database,
  HardDriveDownload,
  Layers,
  RotateCcw,
  Search,
  Shuffle,
  Skull,
  Trash2,
  Plus,
  Wrench,
} from 'lucide-react';
import { MAX_THRESHOLD, MIN_THRESHOLD } from '../engine/storage';

interface CommandConsoleProps {
  keyInput: string;
  valueInput: string;
  onKeyChange: (v: string) => void;
  onValueChange: (v: string) => void;
  onSet: () => void;
  onGet: () => void;
  onDel: () => void;
  onInsertRandom: () => void;
  onForceFlush: () => void;
  onRunCompaction: () => void;
  onSimulateCrash: () => void;
  onRecoverFromWal: () => void;
  onReset: () => void;
  threshold: number;
  onThresholdChange: (value: number) => void;
  crashed: boolean;
  canFlush: boolean;
  canCompact: boolean;
  isCompacting: boolean;
  isTracingRead: boolean;
  inputError: string | null;
}

export const CommandConsole: React.FC<CommandConsoleProps> = ({
  keyInput,
  valueInput,
  onKeyChange,
  onValueChange,
  onSet,
  onGet,
  onDel,
  onInsertRandom,
  onForceFlush,
  onRunCompaction,
  onSimulateCrash,
  onRecoverFromWal,
  onReset,
  threshold,
  onThresholdChange,
  crashed,
  canFlush,
  canCompact,
  isCompacting,
  isTracingRead,
  inputError,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!crashed) onSet();
    }
  };

  return (
    <header className="border-b border-[#222736] bg-[#10131a]">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2.5 px-4 py-3">
        {/* Row 1: Brand + Primary KV Console + Threshold */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <Database className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-[16px] font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                LSM &amp; WAL Lab
              </h1>
              <span className="hidden text-xs text-slate-500 sm:inline whitespace-nowrap">
                4 KB Slotted-Page Engine
              </span>
            </div>
          </div>

          {/* Primary KV Controls */}
          <form
            className="flex flex-1 flex-wrap items-center justify-center gap-2 min-w-[280px]"
            onSubmit={(e) => {
              e.preventDefault();
              if (!crashed) onSet();
            }}
          >
            <div className="flex items-center gap-1.5 flex-1 max-w-[200px] min-w-[120px]">
              <label htmlFor="kv-key-input" className="sr-only">
                Key
              </label>
              <input
                id="kv-key-input"
                type="text"
                value={keyInput}
                onChange={(e) => onKeyChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Key (e.g. user:42)"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-[#2a3142] bg-[#0b0d12] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/40"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-1 max-w-[220px] min-w-[120px]">
              <label htmlFor="kv-value-input" className="sr-only">
                Value
              </label>
              <input
                id="kv-value-input"
                type="text"
                value={valueInput}
                onChange={(e) => onValueChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Value (e.g. alice@io)"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-[#2a3142] bg-[#0b0d12] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/40"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onSet}
                disabled={crashed}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                SET
              </button>
              <button
                type="button"
                onClick={onGet}
                disabled={crashed || isTracingRead}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                GET
              </button>
              <button
                type="button"
                onClick={onDel}
                disabled={crashed}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                DEL
              </button>
            </div>
          </form>

          {/* MemTable Threshold Slider */}
          <div className="flex items-center gap-2.5 shrink-0">
            <label
              htmlFor="memtable-threshold"
              className="text-[11px] font-medium text-slate-400 whitespace-nowrap"
            >
              Flush Threshold
            </label>
            <input
              id="memtable-threshold"
              type="range"
              min={MIN_THRESHOLD}
              max={MAX_THRESHOLD}
              step={1}
              value={threshold}
              onChange={(e) => onThresholdChange(Number(e.target.value))}
              className="h-1.5 w-24 cursor-pointer appearance-none rounded-lg bg-[#252b3b] accent-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            />
            <span className="w-14 text-right font-mono text-[11px] font-medium text-sky-300 tabular-nums whitespace-nowrap">
              {threshold} keys
            </span>
          </div>
        </div>

        {/* Row 2: Quick Lifecycle & Chaos Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1c212e] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onInsertRandom}
              disabled={crashed}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3142] bg-[#161a24] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:bg-[#1e2330] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              Insert 5 Random Keys
            </button>
            <button
              type="button"
              onClick={onForceFlush}
              disabled={crashed || !canFlush}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3142] bg-[#161a24] px-2.5 py-1 text-xs font-medium text-sky-200 transition-colors hover:border-sky-500/50 hover:bg-sky-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HardDriveDownload className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              Force Flush MemTable
            </button>
            <button
              type="button"
              onClick={onRunCompaction}
              disabled={crashed || !canCompact || isCompacting}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 transition-colors hover:border-amber-400/60 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              {isCompacting ? 'Compacting…' : 'Run Compaction'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {inputError && (
              <span
                role="alert"
                className="mr-1 font-mono text-[11px] font-medium text-rose-300"
              >
                {inputError}
              </span>
            )}
            <button
              type="button"
              onClick={onSimulateCrash}
              disabled={crashed}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/12 px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Skull className="h-3.5 w-3.5" aria-hidden="true" />
              Simulate Crash (SIGKILL)
            </button>
            <button
              type="button"
              onClick={onRecoverFromWal}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 whitespace-nowrap shrink-0 cursor-pointer ${
                crashed
                  ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.28)] hover:bg-emerald-500/35'
                  : 'border-[#2a3142] bg-[#161a24] text-emerald-300 hover:border-emerald-500/50 hover:bg-emerald-500/10'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Recover from WAL
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3142] bg-[#161a24] px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
