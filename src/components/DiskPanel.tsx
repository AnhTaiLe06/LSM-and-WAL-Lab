import React, { useMemo, useState } from 'react';
import { FileCode2, HardDrive, Layers } from 'lucide-react';
import { PAGE_SIZE, buildPageLayout } from '../engine/storage';
import type { PageSegment, ReadStep, SSTable } from '../engine/types';
import { HexDumpModal } from './HexDumpModal';

interface DiskPanelProps {
  sstables: SSTable[];
  selectedTableId: string | null;
  onSelectTable: (id: string) => void;
  onSelectKey: (key: string) => void;
  activeReadStep: ReadStep | null;
  completedReadSteps: ReadStep[];
  isCompacting: boolean;
  lastCompactedId: string | null;
}

const CELL_BYTES = 64; // 64 cells * 64 B = 4096 B (4 KB)
const TOTAL_CELLS = PAGE_SIZE / CELL_BYTES;

function segmentColors(seg: PageSegment, isSelected: boolean): string {
  const ring = isSelected ? 'ring-1 ring-white/80 z-10' : '';
  switch (seg.kind) {
    case 'header':
      return `bg-slate-500/50 hover:bg-slate-400/60 border-slate-400/40 text-slate-100 ${ring}`;
    case 'record':
      return seg.op === 'TOMBSTONE'
        ? `bg-rose-500/55 hover:bg-rose-400/70 border-rose-400/50 text-rose-50 ${ring}`
        : `bg-amber-500/55 hover:bg-amber-400/70 border-amber-400/50 text-amber-50 ${ring}`;
    case 'index':
      return `bg-sky-500/55 hover:bg-sky-400/70 border-sky-400/50 text-sky-50 ${ring}`;
    case 'footer':
      return `bg-emerald-500/55 hover:bg-emerald-400/70 border-emerald-400/50 text-emerald-50 ${ring}`;
    case 'free':
    default:
      return `bg-[#151923] hover:bg-[#1e2433] border-[#262d40] text-slate-500 ${ring}`;
  }
}

export const DiskPanel: React.FC<DiskPanelProps> = ({
  sstables,
  selectedTableId,
  onSelectTable,
  onSelectKey,
  activeReadStep,
  completedReadSteps,
  isCompacting,
  lastCompactedId,
}) => {
  const [hoveredSegment, setHoveredSegment] = useState<PageSegment | null>(null);
  const [hexDumpOpen, setHexDumpOpen] = useState(false);
  const [hexDumpOffset, setHexDumpOffset] = useState(0);

  const openHexDump = (offset: number) => {
    setHexDumpOffset(offset);
    setHexDumpOpen(true);
  };

  const l0Tables = useMemo(
    () =>
      sstables
        .filter((t) => t.level === 0)
        .sort((a, b) => b.createdSeq - a.createdSeq),
    [sstables]
  );

  const l1Tables = useMemo(
    () =>
      sstables
        .filter((t) => t.level === 1)
        .sort((a, b) => b.createdSeq - a.createdSeq),
    [sstables]
  );

  const selectedTable =
    sstables.find((t) => t.id === selectedTableId) ?? l0Tables[0] ?? l1Tables[0] ?? null;

  const pageLayout = useMemo(
    () => (selectedTable ? buildPageLayout(selectedTable) : null),
    [selectedTable]
  );

  const cells = useMemo(() => {
    if (!pageLayout) return [];
    const arr: Array<{ cellIndex: number; byteStart: number; segment: PageSegment }> = [];
    for (let i = 0; i < TOTAL_CELLS; i++) {
      const byteStart = i * CELL_BYTES;
      const seg =
        pageLayout.segments.find(
          (s) => byteStart >= s.startOffset && byteStart <= s.endOffset
        ) ?? pageLayout.segments[pageLayout.segments.length - 1];
      arr.push({ cellIndex: i, byteStart, segment: seg });
    }
    return arr;
  }, [pageLayout]);

  const getStepForTable = (id: string): ReadStep | undefined => {
    if (activeReadStep?.targetId === id) return activeReadStep;
    return completedReadSteps.find((s) => s.targetId === id);
  };

  const renderTableCard = (table: SSTable) => {
    const isSelected = selectedTable?.id === table.id;
    const step = getStepForTable(table.id);
    const isActiveRead = activeReadStep?.targetId === table.id;
    const isNew = lastCompactedId === table.id;
    const isL0Merging = isCompacting && table.level === 0;

    let borderClass = 'border-[#252c3e] hover:border-amber-500/40';
    if (isActiveRead) {
      borderClass =
        step?.outcome === 'hit'
          ? 'border-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.28)] bg-sky-500/[0.09]'
          : step?.outcome === 'tombstone'
          ? 'border-rose-400 shadow-[0_0_20px_rgba(244,63,94,0.26)] bg-rose-500/[0.09]'
          : step?.outcome === 'bloom-skip'
          ? 'border-violet-400 shadow-[0_0_18px_rgba(167,139,250,0.24)] bg-violet-500/[0.09]'
          : 'border-amber-400 shadow-[0_0_16px_rgba(245,158,11,0.22)] bg-amber-500/[0.08]';
    } else if (isSelected) {
      borderClass =
        table.level === 1
          ? 'border-emerald-400/70 bg-emerald-500/[0.07]'
          : 'border-amber-400/75 bg-amber-500/[0.08]';
    }

    const probedSet = new Set(step?.bloomProbe?.positions ?? []);

    return (
      <button
        key={table.id}
        type="button"
        onClick={() => onSelectTable(table.id)}
        data-testid={`sstable-${table.id}`}
        className={`group flex flex-col gap-1.5 rounded-md border p-2.5 text-left transition-all duration-200 min-w-[186px] shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${borderClass} ${
          isL0Merging ? 'scale-95 opacity-55 translate-y-2' : ''
        } ${isNew ? 'animate-sst-in' : ''}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-slate-100">
              {table.id}
            </span>
            <span
              className={`rounded px-1 py-0.5 font-mono text-[9px] font-semibold ${
                table.level === 1
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              L{table.level}
            </span>
          </div>
          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
            {table.diskBytes / 1024} KB
          </span>
        </div>

        <div className="font-mono text-[10px] text-slate-400 truncate">
          [{table.minKey} … {table.maxKey}]
        </div>

        {/* Compact 32-bit Bloom Filter Bit Strip */}
        <div
          className="flex items-center gap-[1.5px]"
          aria-label={`Bloom filter bit array for ${table.id}: ${table.bloomFilter.setCount} of ${table.bloomFilter.bitSize} bits set`}
          data-testid={`bloom-strip-${table.id}`}
        >
          {table.bloomFilter.bits.map((bit, idx) => {
            const isProbed = probedSet.has(idx);
            let cls = bit ? 'bg-violet-400/75' : 'bg-[#1c2231]';
            if (isProbed) {
              cls = bit
                ? 'bg-emerald-300 ring-1 ring-white/80'
                : 'bg-rose-400 ring-1 ring-rose-200';
            }
            return (
              <span
                key={idx}
                className={`h-2 flex-1 rounded-[1px] transition-colors ${cls}`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className="text-slate-400 tabular-nums">
            {table.entries.length} keys
            {table.tombstoneCount > 0 && (
              <span className="text-rose-300"> · {table.tombstoneCount} del</span>
            )}
          </span>
          {step ? (
            <span
              className={`font-mono font-semibold ${
                step.outcome === 'hit'
                  ? 'text-sky-300'
                  : step.outcome === 'tombstone'
                  ? 'text-rose-300'
                  : step.outcome === 'bloom-skip'
                  ? 'text-violet-300'
                  : step.outcome === 'skip-range'
                  ? 'text-slate-400'
                  : 'text-amber-300'
              }`}
            >
              {step.outcome === 'hit'
                ? 'FOUND'
                : step.outcome === 'tombstone'
                ? 'TOMB'
                : step.outcome === 'bloom-skip'
                ? 'BLOOM SKIP'
                : step.outcome === 'skip-range'
                ? 'SKIP'
                : 'MISS'}
            </span>
          ) : (
            <span className="font-mono text-[9px] text-violet-300/75 tabular-nums">
              BF {table.bloomFilter.fillPct}%
            </span>
          )}
        </div>
      </button>
    );
  };

  const inspected = hoveredSegment ?? pageLayout?.segments[1] ?? pageLayout?.segments[0] ?? null;
  const selectedStep = selectedTable ? getStepForTable(selectedTable.id) : undefined;
  const selectedBloomProbe = selectedStep?.bloomProbe;

  return (
    <section
      aria-label="Raw 4 KB Page Disk View and SSTables"
      data-testid="disk-panel"
      className="flex flex-col overflow-hidden rounded-lg border border-[#222736] bg-[#11151e]"
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2331] px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <HardDrive className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <h2 className="text-[13px] font-semibold text-slate-100 truncate">
            On-Disk SSTables &amp; Raw 4 KB Page Map
          </h2>
          <span className="hidden text-[11px] text-slate-500 sm:inline whitespace-nowrap">
            · Immutable Sorted String Tables
          </span>
        </div>

        {/* Compact Color Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-slate-500/70" aria-hidden="true" />
            Header
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-amber-500/75" aria-hidden="true" />
            Data
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-rose-500/75" aria-hidden="true" />
            Tombstone
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-sky-500/75" aria-hidden="true" />
            Index
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-emerald-500/75" aria-hidden="true" />
            Footer
          </span>
        </div>
      </div>

      {/* Body Split: Left = Levels & SSTables, Right = 4 KB Page Grid */}
      <div className="grid flex-1 grid-cols-1 gap-0 lg:grid-cols-12">
        {/* Left: SSTable Levels */}
        <div className="flex flex-col gap-3 border-b border-[#1d2331] p-3 lg:col-span-6 lg:border-b-0 lg:border-r">
          {sstables.length === 0 ? (
            <div className="flex h-full min-h-[160px] flex-col items-center justify-center text-center">
              <Layers className="mb-2 h-5 w-5 text-slate-600" aria-hidden="true" />
              <p className="text-xs font-medium text-slate-400">No SSTables flushed yet</p>
              <p className="mt-1 max-w-[280px] text-[11px] text-slate-500">
                Fill the MemTable to its threshold or click Force Flush MemTable to write a 4 KB page to disk.
              </p>
            </div>
          ) : (
            <>
              {/* L0 */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-amber-300">
                    Level 0 (L0)
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {l0Tables.length} table{l0Tables.length === 1 ? '' : 's'} · newest → oldest
                  </span>
                </div>
                {l0Tables.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#222938] px-3 py-2 text-[11px] text-slate-500">
                    Empty — compacted down to L1
                  </div>
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {l0Tables.map(renderTableCard)}
                  </div>
                )}
              </div>

              {/* L1 */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-emerald-300">
                    Level 1 (L1)
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {l1Tables.length} table{l1Tables.length === 1 ? '' : 's'} · compacted &amp; deduplicated
                  </span>
                </div>
                {l1Tables.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#222938] px-3 py-2 text-[11px] text-slate-500">
                    {l0Tables.length > 0
                      ? 'Click Run Compaction to merge L0 tables into L1'
                      : 'No compacted tables yet'}
                  </div>
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {l1Tables.map(renderTableCard)}
                  </div>
                )}
              </div>

              {isCompacting && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-200">
                  Merging L0 SSTables → sorting keys, deduplicating overwrites, dropping tombstones…
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Raw 4 KB Page Grid */}
        <div className="flex flex-col gap-2.5 p-3 lg:col-span-6">
          {!selectedTable || !pageLayout ? (
            <div className="flex h-full min-h-[160px] flex-col items-center justify-center rounded-md border border-dashed border-[#222938] text-center">
              <p className="text-xs font-medium text-slate-400">4096-byte page inspector</p>
              <p className="mt-1 text-[11px] text-slate-500">
                Flush an SSTable to inspect its Header, Data Records, Index Block, and Footer offsets.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 font-mono">
                  <span className="font-semibold text-slate-100">
                    Page 0 · {selectedTable.id}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-amber-300 tabular-nums">
                    {pageLayout.usedBytes} / {PAGE_SIZE} B ({pageLayout.utilizationPct}%)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {pageLayout.freeBytes} B free
                  </span>
                  <button
                    type="button"
                    onClick={() => openHexDump(0)}
                    data-testid="open-hex-dump-btn"
                    className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200 transition-colors hover:border-amber-400/60 hover:bg-amber-500/20 cursor-pointer"
                  >
                    <FileCode2 className="h-3 w-3" aria-hidden="true" />
                    Hex Dump
                  </button>
                </div>
              </div>

              {/* Proportional Byte-Offset Strip */}
              <div
                className="flex h-7 w-full overflow-hidden rounded-md border border-[#283044] bg-[#0b0d12]"
                role="group"
                aria-label={`Proportional 4 KB byte layout for ${selectedTable.id}`}
              >
                {pageLayout.segments.map((seg) => {
                  const widthPct = (seg.sizeBytes / PAGE_SIZE) * 100;
                  const isSel = inspected?.startOffset === seg.startOffset;
                  return (
                    <button
                      key={`${seg.kind}-${seg.startOffset}`}
                      type="button"
                      onMouseEnter={() => setHoveredSegment(seg)}
                      onFocus={() => setHoveredSegment(seg)}
                      onClick={() => {
                        setHoveredSegment(seg);
                        if (seg.key) onSelectKey(seg.key);
                        openHexDump(seg.startOffset);
                      }}
                      title={`${seg.label} · ${seg.startOffset}–${seg.endOffset} B (${seg.sizeBytes} B) — click to view hex dump`}
                      style={{ width: `${widthPct}%` }}
                      className={`h-full border-r border-[#0b0d12]/70 last:border-r-0 text-[9px] font-mono font-medium transition-colors overflow-hidden truncate px-0.5 cursor-pointer ${segmentColors(
                        seg,
                        isSel
                      )}`}
                    >
                      {widthPct >= 10 ? seg.label : ''}
                    </button>
                  );
                })}
              </div>

              {/* Byte-offset Ruler */}
              <div
                className="flex items-center justify-between px-0.5 font-mono text-[9px] text-slate-500 tabular-nums select-none"
                aria-hidden="true"
              >
                <span>0 B</span>
                <span>1024 B</span>
                <span>2048 B</span>
                <span>3072 B</span>
                <span>4096 B</span>
              </div>

              {/* 64-Cell 4 KB Block Grid (64 B per cell = 4096 B) */}
              <div
                className="grid grid-cols-16 gap-1"
                data-testid="page-4kb-grid"
                aria-label="64-block 4 KB page grid where each cell represents 64 bytes"
              >
                {cells.map(({ cellIndex, byteStart, segment }) => {
                  const isSel = inspected?.startOffset === segment.startOffset;
                  return (
                    <button
                      key={cellIndex}
                      type="button"
                      onMouseEnter={() => setHoveredSegment(segment)}
                      onFocus={() => setHoveredSegment(segment)}
                      onClick={() => {
                        setHoveredSegment(segment);
                        if (segment.key) onSelectKey(segment.key);
                        openHexDump(byteStart);
                      }}
                      title={`Offset ${byteStart}–${byteStart + CELL_BYTES - 1} B · ${segment.label} — click for hex dump`}
                      className={`h-3.5 rounded-[2px] border transition-colors cursor-pointer ${segmentColors(
                        segment,
                        isSel
                      )}`}
                    />
                  );
                })}
              </div>

              {/* Inspected Segment Details */}
              {inspected && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#222938] bg-[#0d1017] px-3 py-1.5 font-mono text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-slate-100 whitespace-nowrap">
                      {inspected.label}
                    </span>
                    <span className="text-slate-500 tabular-nums whitespace-nowrap">
                      {inspected.startOffset}–{inspected.endOffset} B
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="truncate text-slate-300">{inspected.detail}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                    {inspected.sizeBytes} B
                  </span>
                </div>
              )}

              {/* Bloom Filter Bit Array Inspector */}
              <div
                className="flex flex-col gap-1.5 rounded-md border border-violet-500/25 bg-[#0d1017] px-3 py-2"
                data-testid="bloom-inspector"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-violet-300">
                      Bloom Filter ({selectedTable.bloomFilter.bitSize} bits · k={selectedTable.bloomFilter.hashCount})
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {selectedTable.bloomFilter.setCount}/{selectedTable.bloomFilter.bitSize} set ({selectedTable.bloomFilter.fillPct}%)
                    </span>
                  </div>
                  {selectedBloomProbe ? (
                    <span
                      className={`font-semibold ${
                        selectedBloomProbe.mightContain ? 'text-emerald-300' : 'text-violet-300'
                      }`}
                    >
                      {selectedBloomProbe.mightContain
                        ? `GET "${selectedBloomProbe.key}" → ALL 1s (read page)`
                        : `GET "${selectedBloomProbe.key}" → HIT 0 (skipped, 0 I/O)`}
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Probed before disk I/O on GET
                    </span>
                  )}
                </div>

                <div
                  className="grid gap-[2px]"
                  style={{ gridTemplateColumns: `repeat(${selectedTable.bloomFilter.bitSize}, minmax(0, 1fr))` }}
                  aria-label={`Detailed Bloom filter bit array for ${selectedTable.id}`}
                >
                  {selectedTable.bloomFilter.bits.map((bit, idx) => {
                    const isProbed = selectedBloomProbe?.positions.includes(idx) ?? false;
                    let cls = bit
                      ? 'border-violet-400/50 bg-violet-500/45 text-violet-100'
                      : 'border-[#202636] bg-[#131722] text-slate-600';
                    if (isProbed) {
                      cls = bit
                        ? 'border-emerald-300 bg-emerald-500/60 text-white font-bold ring-1 ring-emerald-200/70'
                        : 'border-rose-300 bg-rose-500/65 text-white font-bold ring-1 ring-rose-200/80';
                    }
                    return (
                      <div
                        key={idx}
                        title={`Bit ${idx}: ${bit ? '1' : '0'}${isProbed ? ' (probed by last GET)' : ''}`}
                        className={`flex h-5 items-center justify-center rounded-[2px] border font-mono text-[9px] tabular-nums ${cls}`}
                      >
                        {bit ? '1' : '0'}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <HexDumpModal
        sstable={hexDumpOpen ? selectedTable : null}
        initialOffset={hexDumpOffset}
        onClose={() => setHexDumpOpen(false)}
      />
    </section>
  );
};
