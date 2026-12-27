import { crc32Hex } from './crc32';
import { PAGE_FOOTER_SIZE, PAGE_HEADER_SIZE, PAGE_SIZE, buildPageLayout } from './storage';
import type { PageLayout, PageSegment, SSTable, WalOp } from './types';

export const HEX_ROW_BYTES = 16;

export interface HexDumpRow {
  offset: number;
  offsetHex: string;
  hexLeft: string[];
  hexRight: string[];
  ascii: string;
  kind: PageSegment['kind'];
  op?: WalOp;
  label: string;
  hasNonZero: boolean;
}

const encoder = new TextEncoder();

function writeAscii(buf: Uint8Array, offset: number, text: string, maxLen: number): number {
  const bytes = encoder.encode(text);
  const len = Math.min(bytes.length, maxLen);
  if (offset + len <= buf.length) {
    buf.set(bytes.subarray(0, len), offset);
  }
  return len;
}

export function serializeSSTablePage(sstable: SSTable): {
  bytes: Uint8Array;
  layout: PageLayout;
} {
  const layout = buildPageLayout(sstable);
  const bytes = new Uint8Array(PAGE_SIZE);
  const view = new DataView(bytes.buffer);

  // 1. Page Header (0..127)
  // [0..3] Magic "LSM1", [4] version=1, [5] level, [6..7] entryCount, [8..9] pageSize, [10..13] ts
  writeAscii(bytes, 0, 'LSM1', 4);
  view.setUint8(4, 1);
  view.setUint8(5, sstable.level);
  view.setUint16(6, sstable.entries.length, false);
  view.setUint16(8, PAGE_SIZE, false);
  view.setUint32(10, Math.floor(sstable.createdAt / 1000) >>> 0, false);
  writeAscii(bytes, 16, sstable.id, 12);
  writeAscii(bytes, 32, sstable.minKey, 32);
  writeAscii(bytes, 64, sstable.maxKey, 32);
  const headerCrc = parseInt(crc32Hex(sstable.id + sstable.minKey + sstable.maxKey), 16) >>> 0;
  view.setUint32(PAGE_HEADER_SIZE - 4, headerCrc, false);

  // 2. Data Record Slots (matching layout segments)
  const recordOffsets: Array<{ key: string; startOffset: number; sizeBytes: number }> = [];
  for (const seg of layout.segments) {
    if (seg.kind !== 'record' || !seg.key) continue;
    const entry = sstable.entries.find((e) => e.key === seg.key);
    if (!entry) continue;

    recordOffsets.push({
      key: entry.key,
      startOffset: seg.startOffset,
      sizeBytes: seg.sizeBytes,
    });

    const keyBytes = encoder.encode(entry.key);
    const valBytes = entry.op === 'TOMBSTONE' ? new Uint8Array(0) : encoder.encode(entry.value);
    const recCrc = parseInt(crc32Hex(`${entry.key}:${entry.op}:${entry.value}`), 16) >>> 0;

    // Slotted record encoding:
    // [0..3] seq (u32), [4] op (1=PUT, 2=TOMBSTONE), [5..6] keyLen, [7..8] valLen,
    // [9..12] crc32, [13..] key UTF-8 bytes, then value UTF-8 bytes
    const base = seg.startOffset;
    if (base + 16 <= seg.endOffset + 1) {
      view.setUint32(base, entry.seq >>> 0, false);
      view.setUint8(base + 4, entry.op === 'TOMBSTONE' ? 0x02 : 0x01);
      view.setUint16(base + 5, keyBytes.length, false);
      view.setUint16(base + 7, valBytes.length, false);
      view.setUint32(base + 9, recCrc, false);

      let cursor = base + 13;
      const availForKey = Math.max(0, seg.endOffset + 1 - cursor);
      const kCopy = Math.min(keyBytes.length, availForKey);
      bytes.set(keyBytes.subarray(0, kCopy), cursor);
      cursor += kCopy;

      if (valBytes.length > 0 && cursor <= seg.endOffset) {
        const availForVal = Math.max(0, seg.endOffset + 1 - cursor);
        const vCopy = Math.min(valBytes.length, availForVal);
        bytes.set(valBytes.subarray(0, vCopy), cursor);
      }
    }
  }

  // 3. Index Block
  const indexSeg = layout.segments.find((s) => s.kind === 'index');
  if (indexSeg) {
    let cursor = indexSeg.startOffset;
    for (const rec of recordOffsets) {
      if (cursor + 12 > indexSeg.endOffset + 1) break;
      const prefixBytes = encoder.encode(rec.key.slice(0, 8));
      bytes.set(prefixBytes, cursor);
      view.setUint16(cursor + 8, rec.startOffset, false);
      view.setUint16(cursor + 10, rec.sizeBytes, false);
      cursor += 12;
    }
  }

  // 4. Footer (4032..4095)
  const footerStart = PAGE_SIZE - PAGE_FOOTER_SIZE;
  view.setUint16(footerStart, indexSeg?.startOffset ?? 0, false);
  view.setUint16(footerStart + 2, sstable.bloomFilter.bitSize, false);
  view.setUint8(footerStart + 4, sstable.bloomFilter.hashCount);
  view.setUint8(footerStart + 5, sstable.bloomFilter.setCount);

  // Pack 32-bit Bloom filter into 4 bytes at footerStart + 8
  for (let i = 0; i < Math.min(32, sstable.bloomFilter.bits.length); i++) {
    if (sstable.bloomFilter.bits[i]) {
      const byteIdx = footerStart + 8 + Math.floor(i / 8);
      bytes[byteIdx] |= 1 << (i % 8);
    }
  }

  // Footer CRC32 over header + records + index (simplified checksum string)
  const summaryPayload = `${sstable.id}|${sstable.level}|${sstable.entries.length}|${sstable.bloomFilter.setCount}`;
  view.setUint32(footerStart + 56, parseInt(crc32Hex(summaryPayload), 16) >>> 0, false);
  writeAscii(bytes, PAGE_SIZE - 4, 'END1', 4);

  return { bytes, layout };
}

export function formatHexDumpRows(bytes: Uint8Array, layout: PageLayout): HexDumpRow[] {
  const rows: HexDumpRow[] = [];

  for (let offset = 0; offset < bytes.length; offset += HEX_ROW_BYTES) {
    const seg =
      layout.segments.find((s) => offset >= s.startOffset && offset <= s.endOffset) ??
      layout.segments[layout.segments.length - 1];

    const hexLeft: string[] = [];
    const hexRight: string[] = [];
    let ascii = '';
    let hasNonZero = false;

    for (let i = 0; i < HEX_ROW_BYTES; i++) {
      const b = bytes[offset + i] ?? 0;
      if (b !== 0) hasNonZero = true;
      const hx = b.toString(16).toUpperCase().padStart(2, '0');
      if (i < 8) hexLeft.push(hx);
      else hexRight.push(hx);
      ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
    }

    rows.push({
      offset,
      offsetHex: offset.toString(16).toUpperCase().padStart(4, '0'),
      hexLeft,
      hexRight,
      ascii,
      kind: seg.kind,
      op: seg.op,
      label: seg.label,
      hasNonZero,
    });
  }

  return rows;
}

export function hexDumpToText(rows: HexDumpRow[]): string {
  return rows
    .map(
      (r) =>
        `0x${r.offsetHex}  ${r.hexLeft.join(' ')}  ${r.hexRight.join(' ')}  |${r.ascii}|`
    )
    .join('\n');
}
