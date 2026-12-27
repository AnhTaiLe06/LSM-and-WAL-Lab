import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileCode2, X } from 'lucide-react';
import {
  formatHexDumpRows,
  hexDumpToText,
  serializeSSTablePage,
  type HexDumpRow,
} from '../engine/pageBinary';
import { PAGE_SIZE } from '../engine/storage';
import type { SSTable } from '../engine/types';

interface HexDumpModalProps {
  sstable: SSTable | null;
  initialOffset: number;
  onClose: () => void;
}

function rowToneClasses(row: HexDumpRow): { badge: string; rowBg: string; ascii: string } {
  switch (row.kind) {
    case 'header':
      return {
        badge: 'text-slate-300',
        rowBg: 'bg-slate-500/[0.06] hover:bg-slate-500/[0.12]',
        ascii: 'text-slate-200',
      };
    case 'record':
      return row.op === 'TOMBSTONE'
        ? {
            badge: 'text-rose-300',
            rowBg: 'bg-rose-500/[0.06] hover:bg-rose-500/[0.12]',
            ascii: 'text-rose-200',
          }
        : {
            badge: 'text-amber-300',
            rowBg: 'bg-amber-500/[0.06] hover:bg-amber-500/[0.12]',
            ascii: 'text-amber-100',
          };
    case 'index':
      return {
        badge: 'text-sky-300',
        rowBg: 'bg-sky-500/[0.06] hover:bg-sky-500/[0.12]',
        ascii: 'text-sky-200',
      };
    case 'footer':
      return {
        badge: 'text-emerald-300',
        rowBg: 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.12]',
        ascii: 'text-emerald-200',
      };
    case 'free':
    default:
      return {
        badge: 'text-slate-600',
        rowBg: 'hover:bg-white/[0.02]',
        ascii: 'text-slate-600',
      };
  }
}

export const HexDumpModal: React.FC<HexDumpModalProps> = ({
  sstable,
  initialOffset,
  onClose,
}) => {
  const [collapseZeros, setCollapseZeros] = useState(true);
  const [copied, setCopied] = useState(false);
  const [focusOffset, setFocusOffset] = useState(initialOffset);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { rows, layout } = useMemo(() => {
    if (!sstable) return { rows: [], layout: null };
    const serialized = serializeSSTablePage(sstable);
    return {
      rows: formatHexDumpRows(serialized.bytes, serialized.layout),
      layout: serialized.layout,
    };
  }, [sstable]);

  useEffect(() => {
    setFocusOffset(initialOffset);
  }, [initialOffset, sstable?.id]);

  useEffect(() => {
    if (!sstable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sstable, onClose]);

  useEffect(() => {
    if (!sstable || !scrollRef.current) return;
    const aligned = Math.floor(focusOffset / 16) * 16;
    const el = scrollRef.current.querySelector(`[data-hex-offset="${aligned}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center' });
    }
  }, [focusOffset, collapseZeros, sstable]);

  if (!sstable || !layout) return null;

  const displayItems: Array<
    | { type: 'row'; row: HexDumpRow }
    | { type: 'collapsed'; startOffset: number; endOffset: number; rowCount: number }
  > = [];

  if (collapseZeros) {
    let i = 0;
    while (i < rows.length) {
      if (rows[i].kind === 'free' && !rows[i].hasNonZero) {
        const start = i;
        while (i < rows.length && rows[i].kind === 'free' && !rows[i].hasNonZero) {
          i++;
        }
        const count = i - start;
        if (count > 2) {
          displayItems.push({
            type: 'collapsed',
            startOffset: rows[start].offset,
            endOffset: rows[i - 1].offset + 15,
            rowCount: count,
          });
        } else {
          for (let j = start; j < i; j++) {
            displayItems.push({ type: 'row', row: rows[j] });
          }
        }
      } else {
        displayItems.push({ type: 'row', row: rows[i] });
        i++;
      }
    }
  } else {
    for (const row of rows) {
      displayItems.push({ type: 'row', row });
    }
  }

  const indexSeg = layout.segments.find((s) => s.kind === 'index');
  const footerSeg = layout.segments.find((s) => s.kind === 'footer');

  const handleCopy = async () => {
    const text = hexDumpToText(rows);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const jumpTo = (offset: number) => {
    setFocusOffset(offset);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-[2px] sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hex-dump-title"
      data-testid="hex-dump-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-[960px] flex-col overflow-hidden rounded-lg border border-[#2c3448] bg-[#0e1118] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2535] bg-[#121620] px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileCode2 className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <h2
              id="hex-dump-title"
              className="font-mono text-sm font-semibold text-slate-100 truncate"
            >
              Hex Dump · Page 0 · {sstable.id} (L{sstable.level})
            </h2>
            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline tabular-nums">
              · {PAGE_SIZE} bytes (0x0000–0x0FFF)
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2c3448] bg-[#181d29] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-500 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Copy Hex
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close hex dump preview"
              className="inline-flex items-center gap-1 rounded-md border border-[#2c3448] bg-[#181d29] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Close
            </button>
          </div>
        </div>

        {/* Section Jump Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2231] bg-[#10141d] px-4 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 font-mono">
            <span className="mr-1 text-slate-500">Jump:</span>
            <button
              type="button"
              onClick={() => jumpTo(0)}
              className="rounded border border-slate-500/35 bg-slate-500/10 px-2 py-0.5 text-slate-200 hover:bg-slate-500/20 cursor-pointer"
            >
              Header (0x0000)
            </button>
            <button
              type="button"
              onClick={() => jumpTo(128)}
              className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-200 hover:bg-amber-500/20 cursor-pointer"
            >
              Data (0x0080)
            </button>
            {indexSeg && (
              <button
                type="button"
                onClick={() => jumpTo(indexSeg.startOffset)}
                className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-sky-200 hover:bg-sky-500/20 cursor-pointer"
              >
                Index (0x{indexSeg.startOffset.toString(16).toUpperCase().padStart(4, '0')})
              </button>
            )}
            {footerSeg && (
              <button
                type="button"
                onClick={() => jumpTo(footerSeg.startOffset)}
                className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
              >
                Footer (0x{footerSeg.startOffset.toString(16).toUpperCase().padStart(4, '0')})
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={collapseZeros}
              onChange={(e) => setCollapseZeros(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-400"
            />
            Collapse zero padding
          </label>
        </div>

        {/* Column Header */}
        <div className="grid grid-cols-[64px_1fr_140px_112px] gap-3 border-b border-[#1c2231] bg-[#0b0e14] px-4 py-1.5 font-mono text-[10px] font-semibold text-slate-500 tabular-nums max-md:grid-cols-[54px_1fr_104px]">
          <span>OFFSET</span>
          <span>00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
          <span>ASCII</span>
          <span className="hidden text-right md:block">SECTION</span>
        </div>

        {/* Hex Rows */}
        <div ref={scrollRef} className="flex-1 overflow-auto bg-[#0a0c12] px-4 py-1 font-mono text-[11px] leading-[1.65] tabular-nums">
          {displayItems.map((item) => {
            if (item.type === 'collapsed') {
              return (
                <button
                  key={`c-${item.startOffset}`}
                  type="button"
                  onClick={() => setCollapseZeros(false)}
                  className="my-1 flex w-full items-center justify-center rounded border border-dashed border-[#242b3d] bg-[#10131c] py-1 text-[10px] text-slate-400 hover:border-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  … {item.rowCount} zero-filled rows (0x
                  {item.startOffset.toString(16).toUpperCase().padStart(4, '0')}–0x
                  {item.endOffset.toString(16).toUpperCase().padStart(4, '0')}, {item.rowCount * 16} B) — click to expand …
                </button>
              );
            }

            const { row } = item;
            const tone = rowToneClasses(row);
            const isFocused = Math.floor(focusOffset / 16) * 16 === row.offset;

            return (
              <div
                key={row.offset}
                data-hex-offset={row.offset}
                className={`grid grid-cols-[64px_1fr_140px_112px] items-center gap-3 rounded-[2px] px-1 -mx-1 max-md:grid-cols-[54px_1fr_104px] ${
                  tone.rowBg
                } ${isFocused ? 'ring-1 ring-amber-400/70' : ''}`}
              >
                <span className="text-slate-500">0x{row.offsetHex}</span>
                <span className="whitespace-pre text-slate-200">
                  {row.hexLeft.map((hx, idx) => (
                    <span
                      key={`l-${idx}`}
                      className={hx === '00' ? 'text-slate-600' : 'text-slate-100'}
                    >
                      {hx}
                      {idx < 7 ? ' ' : ''}
                    </span>
                  ))}
                  <span className="inline-block w-3" />
                  {row.hexRight.map((hx, idx) => (
                    <span
                      key={`r-${idx}`}
                      className={hx === '00' ? 'text-slate-600' : 'text-slate-100'}
                    >
                      {hx}
                      {idx < 7 ? ' ' : ''}
                    </span>
                  ))}
                </span>
                <span className={`whitespace-pre truncate ${tone.ascii}`}>{row.ascii}</span>
                <span className={`hidden truncate text-right text-[10px] md:block ${tone.badge}`}>
                  {row.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Footer Info */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2535] bg-[#10141d] px-4 py-2 font-mono text-[10px] text-slate-400">
          <span>
            Magic <span className="text-slate-200">LSM1</span> (0x0000) · Records start at <span className="text-amber-300">0x0080</span> · Bloom bits packed in Footer (<span className="text-emerald-300">0x0FC8</span>) · End <span className="text-emerald-300">END1</span> (0x0FFC)
          </span>
          <span className="text-slate-500">Press Esc to close</span>
        </div>
      </div>
    </div>
  );
};
