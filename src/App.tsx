import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, Search, X, AlertTriangle } from 'lucide-react';
import { CommandConsole } from './components/CommandConsole';
import { DiskPanel } from './components/DiskPanel';
import { MemTablePanel } from './components/MemTablePanel';
import { MetricsStrip } from './components/MetricsStrip';
import { WalPanel } from './components/WalPanel';
import {
  applyWrite,
  compactL0ToL1,
  computeMetrics,
  createEmptyState,
  createSeededState,
  flushMemTable,
  generateRandomKeyBatch,
  recoverFromWal,
  simulateCrash,
  toggleCorruptLastWal,
  traceGet,
} from './engine/storage';
import type { EngineState, ReadStep } from './engine/types';

interface ToastMessage {
  id: number;
  tone: 'emerald' | 'sky' | 'amber' | 'rose';
  title: string;
  detail: string;
}

export function App() {
  const [engine, setEngine] = useState<EngineState>(() => createSeededState());
  const engineRef = useRef<EngineState>(engine);
  engineRef.current = engine;
  const [keyInput, setKeyInput] = useState('acct:101');
  const [valueInput, setValueInput] = useState('balance=5120');
  const [inputError, setInputError] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(
    () => engine.sstables[0]?.id ?? null
  );

  const [lastWrittenKey, setLastWrittenKey] = useState<string | null>(null);
  const [lastWrittenSeq, setLastWrittenSeq] = useState<number | null>(null);
  const [lastCompactedId, setLastCompactedId] = useState<string | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);

  // Step-by-step GET read path animation state
  const [isTracingRead, setIsTracingRead] = useState(false);
  const [readQueryKey, setReadQueryKey] = useState<string | null>(null);
  const [activeReadStep, setActiveReadStep] = useState<ReadStep | null>(null);
  const [completedReadSteps, setCompletedReadSteps] = useState<ReadStep[]>([]);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const showToast = useCallback(
    (tone: ToastMessage['tone'], title: string, detail: string) => {
      const id = Date.now() + Math.random();
      setToast({ id, tone, title, detail });
    },
    []
  );

  const clearReadHighlight = useCallback(() => {
    setActiveReadStep(null);
    setCompletedReadSteps([]);
    setReadQueryKey(null);
  }, []);

  const handleSet = () => {
    const key = keyInput.trim();
    if (!key) {
      setInputError('Enter a key first');
      return;
    }
    setInputError(null);
    clearReadHighlight();
    const res = applyWrite(engine, key, valueInput, 'PUT');
    setEngine(res.nextState);
    setLastWrittenKey(key);
    setLastWrittenSeq(res.walRecord.seq);

    if (res.flushed && res.flushedTableId) {
      setSelectedTableId(res.flushedTableId);
      showToast(
        'amber',
        `SET ${key} → Auto-Flushed ${res.flushedTableId}`,
        `MemTable reached ${res.nextState.memtableThreshold} entries and flushed a 4 KB page to L0.`
      );
    } else {
      showToast(
        'emerald',
        `SET ${key}`,
        `Appended ${res.walRecord.sizeBytes} B to WAL (CRC ${res.walRecord.crc32}) and inserted into MemTable.`
      );
    }
  };

  const handleDel = () => {
    const key = keyInput.trim();
    if (!key) {
      setInputError('Enter a key to delete');
      return;
    }
    setInputError(null);
    clearReadHighlight();
    const res = applyWrite(engine, key, '', 'TOMBSTONE');
    setEngine(res.nextState);
    setLastWrittenKey(key);
    setLastWrittenSeq(res.walRecord.seq);

    if (res.flushed && res.flushedTableId) {
      setSelectedTableId(res.flushedTableId);
      showToast(
        'rose',
        `DEL ${key} → Tombstone Flushed to ${res.flushedTableId}`,
        'Tombstone persisted to L0 to shadow older values until compaction.'
      );
    } else {
      showToast(
        'rose',
        `DEL ${key} (Tombstone)`,
        `Wrote TOMBSTONE to WAL (offset ${res.walRecord.offset} B) and MemTable.`
      );
    }
  };

  const handleGet = () => {
    const key = keyInput.trim();
    if (!key) {
      setInputError('Enter a key to lookup');
      return;
    }
    setInputError(null);
    clearTimers();
    setCompletedReadSteps([]);
    setReadQueryKey(key);
    setIsTracingRead(true);

    const result = traceGet(engine, key);
    const stepDelay = 340;

    result.steps.forEach((step, idx) => {
      const tId = window.setTimeout(() => {
        setActiveReadStep(step);
        setCompletedReadSteps((prev) => [...prev, step]);
        if (step.targetType === 'sstable') {
          setSelectedTableId(step.targetId);
        }

        if (idx === result.steps.length - 1) {
          setIsTracingRead(false);
          const pagesText = `${result.totalDiskPagesRead} disk page${
            result.totalDiskPagesRead === 1 ? '' : 's'
          } read`;
          const bloomText =
            result.bloomSkippedCount > 0
              ? ` · ${result.bloomSkippedCount} skipped via Bloom filter`
              : '';
          if (result.status === 'found') {
            showToast(
              'sky',
              `GET ${key} → "${result.value}"`,
              `Found in ${result.foundInLabel} · ${pagesText}${bloomText}`
            );
          } else if (result.status === 'tombstone') {
            showToast(
              'rose',
              `GET ${key} → DELETED (Tombstone)`,
              `Stopped at tombstone in ${result.foundInLabel} · ${pagesText}${bloomText}`
            );
          } else {
            showToast(
              result.totalDiskPagesRead === 0 && result.bloomSkippedCount > 0 ? 'sky' : 'amber',
              `GET ${key} → Not Found`,
              `Scanned ${result.steps.length} tier${
                result.steps.length === 1 ? '' : 's'
              } · ${pagesText}${bloomText}`
            );
          }
        }
      }, idx * stepDelay);
      timersRef.current.push(tId);
    });
  };

  const handleInsertRandom = () => {
    setInputError(null);
    clearReadHighlight();
    const existingKeys = Array.from(
      new Set([
        ...engine.memtable.map((e) => e.key),
        ...engine.sstables.flatMap((t) => t.entries.map((e) => e.key)),
      ])
    );
    const batch = generateRandomKeyBatch(existingKeys, 5);
    let current = engine;
    let flushes = 0;
    let lastFlushId: string | undefined;
    let lastSeq = lastWrittenSeq;
    let lastKey = lastWrittenKey;
    const baseTs = Date.now();

    batch.forEach((item, i) => {
      const res = applyWrite(current, item.key, item.value, item.op, baseTs + i);
      current = res.nextState;
      lastSeq = res.walRecord.seq;
      lastKey = item.key;
      if (res.flushed && res.flushedTableId) {
        flushes += 1;
        lastFlushId = res.flushedTableId;
      }
    });

    setEngine(current);
    setLastWrittenKey(lastKey);
    setLastWrittenSeq(lastSeq);
    if (lastFlushId) setSelectedTableId(lastFlushId);

    showToast(
      flushes > 0 ? 'amber' : 'emerald',
      `Inserted 5 Random Keys`,
      flushes > 0
        ? `Triggered ${flushes} auto-flush${flushes === 1 ? '' : 'es'} to L0 (${lastFlushId}).`
        : `Appended 5 records to WAL and sorted MemTable.`
    );
  };

  const handleForceFlush = () => {
    clearReadHighlight();
    const res = flushMemTable(engine);
    if (!res.didFlush || !res.sstable) return;
    setEngine(res.nextState);
    setSelectedTableId(res.sstable.id);
    showToast(
      'amber',
      `Flushed MemTable → ${res.sstable.id}`,
      `Wrote ${res.sstable.entries.length} sorted keys into a ${res.sstable.diskBytes / 1024} KB page at L0.`
    );
  };

  const handleRunCompaction = () => {
    if (isCompacting) return;
    clearReadHighlight();
    setIsCompacting(true);
    const tId = window.setTimeout(() => {
      const res = compactL0ToL1(engineRef.current);
      setIsCompacting(false);
      if (!res.didCompact) return;
      setEngine(res.nextState);
      if (res.targetId) {
        setSelectedTableId(res.targetId);
        setLastCompactedId(res.targetId);
      }
      showToast(
        'emerald',
        res.targetId
          ? `Compacted ${res.sourceIds.join(' + ')} → ${res.targetId}`
          : `Compaction Complete (Level Empty)`,
        `Merged ${res.inputEntries} entries → ${res.outputEntries} live (${res.deduplicatedCount} deduplicated, ${res.droppedTombstones} tombstone${res.droppedTombstones === 1 ? '' : 's'} dropped).`
      );
    }, 380);
    timersRef.current.push(tId);
  };

  const handleSimulateCrash = () => {
    clearTimers();
    setIsCompacting(false);
    setIsTracingRead(false);
    clearReadHighlight();
    setEngine((prev) => simulateCrash(prev));
    showToast(
      'rose',
      'SIGKILL Simulated',
      'In-memory MemTable wiped. WAL tape and SSTables remain on disk — click Recover from WAL.'
    );
  };

  const handleRecoverFromWal = () => {
    clearReadHighlight();
    const { nextState, report } = recoverFromWal(engine);
    setEngine(nextState);
    if (report.status === 'partial') {
      showToast('rose', 'Partial Recovery — Checksum Mismatch', report.summary);
    } else {
      showToast('emerald', 'WAL Recovery Complete', report.summary);
    }
  };

  const handleToggleCorruptLast = () => {
    setEngine((prev) => toggleCorruptLastWal(prev));
  };

  const handleThresholdChange = (nextThreshold: number) => {
    setEngine((prev) => ({ ...prev, memtableThreshold: nextThreshold }));
  };

  const handleReset = () => {
    clearTimers();
    setIsCompacting(false);
    setIsTracingRead(false);
    clearReadHighlight();
    setInputError(null);
    setEngine(createEmptyState(engine.memtableThreshold));
    setSelectedTableId(null);
    setLastWrittenKey(null);
    setLastWrittenSeq(null);
    setLastCompactedId(null);
    setKeyInput('');
    setValueInput('');
    showToast('sky', 'Engine Reset', 'Cleared MemTable, WAL tape, SSTables, and metrics.');
  };

  const handleSelectKeyFromPanel = (key: string) => {
    setKeyInput(key);
    setInputError(null);
  };

  const metrics = useMemo(() => computeMetrics(engine), [engine]);
  const corruptLastEnabled =
    engine.wal.length > 0 && engine.wal[engine.wal.length - 1].corrupted;
  const canCompact = engine.sstables.some((t) => t.level === 0);

  const toastStyles: Record<ToastMessage['tone'], string> = {
    emerald: 'border-emerald-500/45 bg-[#11191a] text-emerald-100',
    sky: 'border-sky-500/45 bg-[#101722] text-sky-100',
    amber: 'border-amber-500/45 bg-[#1b1610] text-amber-100',
    rose: 'border-rose-500/50 bg-[#1d1216] text-rose-100',
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0b0d12] text-slate-100 lg:h-screen lg:overflow-hidden">
      {/* Panel 1: Command Console & Controls */}
      <CommandConsole
        keyInput={keyInput}
        valueInput={valueInput}
        onKeyChange={(v) => {
          setKeyInput(v);
          if (inputError) setInputError(null);
        }}
        onValueChange={setValueInput}
        onSet={handleSet}
        onGet={handleGet}
        onDel={handleDel}
        onInsertRandom={handleInsertRandom}
        onForceFlush={handleForceFlush}
        onRunCompaction={handleRunCompaction}
        onSimulateCrash={handleSimulateCrash}
        onRecoverFromWal={handleRecoverFromWal}
        onReset={handleReset}
        threshold={engine.memtableThreshold}
        onThresholdChange={handleThresholdChange}
        crashed={engine.crashed}
        canFlush={engine.memtable.length > 0}
        canCompact={canCompact}
        isCompacting={isCompacting}
        isTracingRead={isTracingRead}
        inputError={inputError}
      />

      {/* Non-overlapping Event / Read-Path Status Bar */}
      <div className="mx-auto w-full max-w-[1600px] px-3.5 pt-2.5">
        <div
          role="status"
          aria-live="polite"
          data-testid="status-toast"
          className={`flex min-h-[34px] items-center justify-between gap-3 rounded-md border px-3 py-1.5 text-xs transition-colors ${
            toast
              ? toastStyles[toast.tone]
              : 'border-[#1d2331] bg-[#0f131b] text-slate-400'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
            {toast ? (
              <>
                {toast.tone === 'rose' ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
                ) : toast.tone === 'sky' ? (
                  <Search className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                ) : toast.tone === 'emerald' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                )}
                <span className="font-mono text-[11px] font-semibold whitespace-nowrap">
                  {toast.title}
                </span>
                <span aria-hidden="true" className="hidden text-slate-600 sm:inline">·</span>
                <span className="truncate text-[11px] text-slate-300">{toast.detail}</span>
              </>
            ) : (
              <>
                <Info className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                <span className="text-[11px]">
                  Ready — run <span className="font-mono text-emerald-300">SET</span>, <span className="font-mono text-sky-300">GET</span>, or <span className="font-mono text-rose-300">DEL</span> to trace writes, WAL recovery, and 4 KB page reads.
                </span>
              </>
            )}
          </div>
          {toast && (
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-slate-100 cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Main Workspace (Panels 2, 3, and 4) */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 px-3.5 pb-3.5 pt-2.5 lg:min-h-0">
        {/* Top Row: MemTable (Panel 2) + WAL (Panel 3) */}
        <div className="grid flex-1 grid-cols-1 gap-3 lg:grid-cols-12 lg:min-h-0">
          <div className="flex flex-col lg:col-span-5 lg:min-h-0">
            <MemTablePanel
              entries={engine.memtable}
              threshold={engine.memtableThreshold}
              crashed={engine.crashed}
              lastWrittenKey={lastWrittenKey}
              activeReadStep={activeReadStep}
              readQueryKey={readQueryKey}
              onSelectKey={handleSelectKeyFromPanel}
            />
          </div>
          <div className="flex flex-col lg:col-span-7 lg:min-h-0">
            <WalPanel
              records={engine.wal}
              corruptLastEnabled={corruptLastEnabled}
              onToggleCorruptLast={handleToggleCorruptLast}
              lastRecovery={engine.lastRecovery}
              lastWrittenSeq={lastWrittenSeq}
            />
          </div>
        </div>

        {/* Bottom Row: SSTables & Raw 4 KB Page Grid (Panel 4) */}
        <div className="shrink-0">
          <DiskPanel
            sstables={engine.sstables}
            selectedTableId={selectedTableId}
            onSelectTable={setSelectedTableId}
            onSelectKey={handleSelectKeyFromPanel}
            activeReadStep={activeReadStep}
            completedReadSteps={completedReadSteps}
            isCompacting={isCompacting}
            lastCompactedId={lastCompactedId}
          />
        </div>
      </main>

      {/* Metrics Strip */}
      <MetricsStrip metrics={metrics} lastRecovery={engine.lastRecovery} />
    </div>
  );
}

export default App;
