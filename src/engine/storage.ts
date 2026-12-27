import { createBloomFilter, probeBloomFilter } from './bloom';
import { computeWalRecordCrc, corruptCrcHex } from './crc32';
import type {
  CompactionResult,
  EngineMetrics,
  EngineState,
  MemEntry,
  PageLayout,
  PageSegment,
  ReadResult,
  ReadStep,
  RecoveryReport,
  SSTable,
  SSTableEntry,
  WalOp,
  WalRecord,
  WriteResult,
} from './types';

export const PAGE_SIZE = 4096;
export const PAGE_HEADER_SIZE = 128;
export const PAGE_FOOTER_SIZE = 64;
export const WAL_HEADER_SIZE = 17; // 4B CRC + 8B ts + 1B op + 2B klen + 2B vlen
export const SST_RECORD_HEADER_SIZE = 16; // 8B seq/ts + 1B op + 3B len + 4B slot crc
export const SST_INDEX_ENTRY_SIZE = 16; // 8B key hash/prefix + 4B offset + 4B len
export const DEFAULT_THRESHOLD = 6;
export const MIN_THRESHOLD = 4;
export const MAX_THRESHOLD = 12;

// Realistic fixed-size disk framing multiplier so individual records occupy
// meaningful space in a 4 KB page during interactive demos while keeping
// exact deterministic byte-offset accounting.
export const PAGE_RECORD_ALIGNMENT = 256;

const encoder = new TextEncoder();

export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

export function walRecordSizeBytes(key: string, value: string): number {
  return WAL_HEADER_SIZE + utf8Length(key) + utf8Length(value);
}

export function logicalEntryBytes(key: string, value: string, op: WalOp): number {
  return utf8Length(key) + (op === 'TOMBSTONE' ? 0 : utf8Length(value));
}

export function sstEntryEncodedBytes(entry: SSTableEntry): number {
  const raw =
    SST_RECORD_HEADER_SIZE +
    utf8Length(entry.key) +
    (entry.op === 'TOMBSTONE' ? 0 : utf8Length(entry.value));
  // Align each slotted entry block so 4 KB pages show realistic slotted-page utilization
  return Math.max(PAGE_RECORD_ALIGNMENT, Math.ceil(raw / 64) * 64);
}

export function sortEntries<T extends { key: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function buildSSTable(
  id: string,
  level: 0 | 1,
  entries: SSTableEntry[],
  createdSeq: number,
  createdAt: number
): SSTable {
  const sorted = sortEntries(entries);
  const dataBytes = sorted.reduce((acc, e) => acc + sstEntryEncodedBytes(e), 0);
  const indexBytes = Math.max(64, sorted.length * SST_INDEX_ENTRY_SIZE);
  const usablePerPage = PAGE_SIZE - PAGE_HEADER_SIZE - PAGE_FOOTER_SIZE;
  const pageCount = Math.max(1, Math.ceil((dataBytes + indexBytes) / usablePerPage));
  const diskBytes = pageCount * PAGE_SIZE;
  const logicalPayloadBytes = sorted.reduce(
    (acc, e) => acc + logicalEntryBytes(e.key, e.value, e.op),
    0
  );
  const tombstoneCount = sorted.filter((e) => e.op === 'TOMBSTONE').length;
  const bloomFilter = createBloomFilter(sorted.map((e) => e.key));

  return {
    id,
    level,
    createdSeq,
    createdAt,
    minKey: sorted[0]?.key ?? '',
    maxKey: sorted[sorted.length - 1]?.key ?? '',
    entries: sorted,
    bloomFilter,
    pageCount,
    logicalPayloadBytes,
    diskBytes,
    tombstoneCount,
  };
}

export function buildPageLayout(sstable: SSTable): PageLayout {
  const usableCapacity = PAGE_SIZE - PAGE_HEADER_SIZE - PAGE_FOOTER_SIZE;
  const segments: PageSegment[] = [];

  segments.push({
    kind: 'header',
    label: 'Page Header',
    detail: `Magic 0x4C534D31 · ${sstable.id} · L${sstable.level} · ${sstable.entries.length} keys`,
    startOffset: 0,
    endOffset: PAGE_HEADER_SIZE - 1,
    sizeBytes: PAGE_HEADER_SIZE,
  });

  let cursor = PAGE_HEADER_SIZE;
  const indexSize = Math.min(
    Math.max(64, sstable.entries.length * SST_INDEX_ENTRY_SIZE),
    Math.floor(usableCapacity * 0.22)
  );
  const maxDataEnd = PAGE_SIZE - PAGE_FOOTER_SIZE - indexSize;

  for (const entry of sstable.entries) {
    const rawSize = sstEntryEncodedBytes(entry);
    const remaining = maxDataEnd - cursor;
    if (remaining <= 0) break;
    const allocated = Math.min(rawSize, remaining);
    segments.push({
      kind: 'record',
      label: entry.key,
      detail:
        entry.op === 'TOMBSTONE'
          ? `TOMBSTONE · seq #${entry.seq} · ${allocated} B slot`
          : `"${entry.value}" · seq #${entry.seq} · ${allocated} B slot`,
      startOffset: cursor,
      endOffset: cursor + allocated - 1,
      sizeBytes: allocated,
      key: entry.key,
      op: entry.op,
    });
    cursor += allocated;
  }

  const indexStart = cursor;
  const indexEnd = Math.min(PAGE_SIZE - PAGE_FOOTER_SIZE, indexStart + indexSize);
  const actualIndexSize = indexEnd - indexStart;
  if (actualIndexSize > 0) {
    segments.push({
      kind: 'index',
      label: 'Index Block',
      detail: `${sstable.entries.length} sparse fence pointers · binary search range [${sstable.minKey}..${sstable.maxKey}]`,
      startOffset: indexStart,
      endOffset: indexEnd - 1,
      sizeBytes: actualIndexSize,
    });
    cursor = indexEnd;
  }

  const freeEnd = PAGE_SIZE - PAGE_FOOTER_SIZE;
  const freeBytes = Math.max(0, freeEnd - cursor);
  if (freeBytes > 0) {
    segments.push({
      kind: 'free',
      label: 'Free Space',
      detail: `Unallocated page padding · ${freeBytes} B available before 4 KB boundary`,
      startOffset: cursor,
      endOffset: freeEnd - 1,
      sizeBytes: freeBytes,
    });
  }

  segments.push({
    kind: 'footer',
    label: 'Footer',
    detail: `Index offset ${indexStart} · ${sstable.bloomFilter.bitSize}-bit Bloom (${sstable.bloomFilter.setCount} set) · Page CRC32`,
    startOffset: PAGE_SIZE - PAGE_FOOTER_SIZE,
    endOffset: PAGE_SIZE - 1,
    sizeBytes: PAGE_FOOTER_SIZE,
  });

  const usedBytes = PAGE_SIZE - freeBytes;
  return {
    pageNumber: 0,
    pageSize: PAGE_SIZE,
    usedBytes,
    freeBytes,
    utilizationPct: Math.round((usedBytes / PAGE_SIZE) * 100),
    segments,
  };
}

export function createEmptyState(threshold = DEFAULT_THRESHOLD): EngineState {
  return {
    memtable: [],
    memtableThreshold: threshold,
    wal: [],
    sstables: [],
    nextSeq: 1,
    nextSSTableNum: 1,
    checkpointSeq: 0,
    crashed: false,
    logicalBytesWritten: 0,
    diskBytesWritten: 0,
    totalFlushes: 0,
    totalCompactions: 0,
    lastRecovery: {
      status: 'none',
      replayedCount: 0,
      skippedFlushedCount: 0,
      stoppedAtOffset: null,
      corruptedSeq: null,
      summary: 'No crash recovery run',
      timestamp: 0,
    },
  };
}

export function applyWrite(
  state: EngineState,
  rawKey: string,
  rawValue: string,
  op: WalOp,
  timestamp = Date.now(),
  autoFlush = true
): WriteResult {
  const key = rawKey.trim();
  if (!key) {
    throw new Error('Key must not be empty');
  }
  const value = op === 'TOMBSTONE' ? '' : rawValue;
  const seq = state.nextSeq;
  const lastRecord = state.wal[state.wal.length - 1];
  const offset = lastRecord ? lastRecord.offset + lastRecord.sizeBytes : 0;
  const sizeBytes = walRecordSizeBytes(key, value);
  const crc32 = computeWalRecordCrc(seq, op, key, value, timestamp);

  const walRecord: WalRecord = {
    seq,
    offset,
    sizeBytes,
    crc32,
    storedCrc32: crc32,
    op,
    key,
    value,
    timestamp,
    corrupted: false,
    flushed: false,
  };

  const nextMemMap = new Map<string, MemEntry>();
  for (const entry of state.memtable) {
    nextMemMap.set(entry.key, entry);
  }
  nextMemMap.set(key, { key, value, op, seq, timestamp });
  const nextMemtable = sortEntries(Array.from(nextMemMap.values()));

  const addedLogical = logicalEntryBytes(key, value, op);

  let nextState: EngineState = {
    ...state,
    wal: [...state.wal, walRecord],
    memtable: nextMemtable,
    nextSeq: seq + 1,
    logicalBytesWritten: state.logicalBytesWritten + addedLogical,
    diskBytesWritten: state.diskBytesWritten + sizeBytes,
  };

  let flushed = false;
  let flushedTableId: string | undefined;

  if (autoFlush && nextState.memtable.length >= nextState.memtableThreshold) {
    const flushRes = flushMemTable(nextState, timestamp);
    nextState = flushRes.nextState;
    flushed = flushRes.didFlush;
    flushedTableId = flushRes.sstable?.id;
  }

  return { nextState, flushed, flushedTableId, walRecord };
}

export function flushMemTable(
  state: EngineState,
  timestamp = Date.now()
): { nextState: EngineState; didFlush: boolean; sstable?: SSTable } {
  if (state.memtable.length === 0) {
    return { nextState: state, didFlush: false };
  }

  const maxMemSeq = state.memtable.reduce((max, e) => Math.max(max, e.seq), state.checkpointSeq);
  const id = `L0-${String(state.nextSSTableNum).padStart(3, '0')}`;
  const sstable = buildSSTable(
    id,
    0,
    state.memtable.map((e) => ({ ...e })),
    maxMemSeq,
    timestamp
  );

  const nextWal = state.wal.map((rec) =>
    rec.seq <= maxMemSeq ? { ...rec, flushed: true } : rec
  );

  const nextState: EngineState = {
    ...state,
    memtable: [],
    wal: nextWal,
    sstables: [sstable, ...state.sstables],
    nextSSTableNum: state.nextSSTableNum + 1,
    checkpointSeq: maxMemSeq,
    diskBytesWritten: state.diskBytesWritten + sstable.diskBytes,
    totalFlushes: state.totalFlushes + 1,
  };

  return { nextState, didFlush: true, sstable };
}

export function compactL0ToL1(
  state: EngineState,
  timestamp = Date.now()
): CompactionResult {
  const l0Tables = state.sstables.filter((t) => t.level === 0);
  if (l0Tables.length === 0) {
    return {
      nextState: state,
      didCompact: false,
      sourceIds: [],
      inputEntries: 0,
      outputEntries: 0,
      deduplicatedCount: 0,
      droppedTombstones: 0,
      bytesWritten: 0,
    };
  }

  const l1Tables = state.sstables.filter((t) => t.level === 1);
  const sources = [...l0Tables, ...l1Tables];
  const sourceIds = sources.map((t) => t.id);

  const latestByKey = new Map<string, SSTableEntry>();
  let inputEntries = 0;

  for (const table of sources) {
    for (const entry of table.entries) {
      inputEntries += 1;
      const prev = latestByKey.get(entry.key);
      if (!prev || entry.seq > prev.seq) {
        latestByKey.set(entry.key, { ...entry });
      }
    }
  }

  const deduplicatedEntries = Array.from(latestByKey.values());
  const deduplicatedCount = Math.max(0, inputEntries - deduplicatedEntries.length);

  // Since L1 is the deepest level in this simulator, tombstones can be safely dropped
  const surviving = deduplicatedEntries.filter((e) => e.op !== 'TOMBSTONE');
  const droppedTombstones = deduplicatedEntries.length - surviving.length;

  const maxSeq = sources.reduce((max, t) => Math.max(max, t.createdSeq), 0);
  const targetId = `L1-${String(state.nextSSTableNum).padStart(3, '0')}`;
  const merged = surviving.length > 0 ? buildSSTable(targetId, 1, surviving, maxSeq, timestamp) : null;

  const nextState: EngineState = {
    ...state,
    sstables: merged ? [merged] : [],
    nextSSTableNum: merged ? state.nextSSTableNum + 1 : state.nextSSTableNum,
    diskBytesWritten: state.diskBytesWritten + (merged ? merged.diskBytes : 0),
    totalCompactions: state.totalCompactions + 1,
  };

  return {
    nextState,
    didCompact: true,
    sourceIds,
    targetId: merged?.id,
    inputEntries,
    outputEntries: surviving.length,
    deduplicatedCount,
    droppedTombstones,
    bytesWritten: merged?.diskBytes ?? 0,
  };
}

export function simulateCrash(state: EngineState): EngineState {
  return {
    ...state,
    memtable: [],
    crashed: true,
  };
}

export function toggleCorruptLastWal(state: EngineState): EngineState {
  if (state.wal.length === 0) return state;
  const idx = state.wal.length - 1;
  const target = state.wal[idx];
  const nextCorrupted = !target.corrupted;
  const nextStored = nextCorrupted ? corruptCrcHex(target.crc32) : target.crc32;

  const nextWal = state.wal.slice();
  nextWal[idx] = {
    ...target,
    corrupted: nextCorrupted,
    storedCrc32: nextStored,
  };

  return {
    ...state,
    wal: nextWal,
  };
}

export function recoverFromWal(
  state: EngineState,
  timestamp = Date.now()
): { nextState: EngineState; report: RecoveryReport } {
  const recoveredMap = new Map<string, MemEntry>();
  let replayedCount = 0;
  let skippedFlushedCount = 0;
  let stoppedAtOffset: number | null = null;
  let corruptedSeq: number | null = null;

  for (const rec of state.wal) {
    if (rec.seq <= state.checkpointSeq) {
      skippedFlushedCount += 1;
      continue;
    }

    const expectedCrc = computeWalRecordCrc(
      rec.seq,
      rec.op,
      rec.key,
      rec.value,
      rec.timestamp
    );

    if (rec.storedCrc32 !== expectedCrc || rec.corrupted) {
      stoppedAtOffset = rec.offset;
      corruptedSeq = rec.seq;
      break;
    }

    recoveredMap.set(rec.key, {
      key: rec.key,
      value: rec.value,
      op: rec.op,
      seq: rec.seq,
      timestamp: rec.timestamp,
    });
    replayedCount += 1;
  }

  const nextMemtable = sortEntries(Array.from(recoveredMap.values()));

  let report: RecoveryReport;
  if (corruptedSeq !== null) {
    report = {
      status: 'partial',
      replayedCount,
      skippedFlushedCount,
      stoppedAtOffset,
      corruptedSeq,
      summary: `Recovered ${replayedCount} op${replayedCount === 1 ? '' : 's'} · stopped at offset ${stoppedAtOffset} B (CRC mismatch on #${corruptedSeq})`,
      timestamp,
    };
  } else if (replayedCount === 0) {
    report = {
      status: 'empty',
      replayedCount: 0,
      skippedFlushedCount,
      stoppedAtOffset: null,
      corruptedSeq: null,
      summary: `Clean recovery · 0 unflushed WAL ops to replay`,
      timestamp,
    };
  } else {
    report = {
      status: 'ok',
      replayedCount,
      skippedFlushedCount,
      stoppedAtOffset: null,
      corruptedSeq: null,
      summary: `Clean recovery · replayed ${replayedCount} op${replayedCount === 1 ? '' : 's'} from WAL`,
      timestamp,
    };
  }

  return {
    nextState: {
      ...state,
      memtable: nextMemtable,
      crashed: false,
      lastRecovery: report,
    },
    report,
  };
}

export function traceGet(state: EngineState, rawKey: string): ReadResult {
  const key = rawKey.trim();
  const steps: ReadStep[] = [];
  let totalDiskPagesRead = 0;
  let bloomSkippedCount = 0;

  // 1. Check in-memory MemTable (0 disk pages read)
  const memMatch = state.memtable.find((e) => e.key === key);
  if (memMatch) {
    steps.push({
      targetType: 'memtable',
      targetId: 'memtable',
      label: 'MemTable',
      diskPagesRead: 0,
      outcome: memMatch.op === 'TOMBSTONE' ? 'tombstone' : 'hit',
      value: memMatch.op === 'PUT' ? memMatch.value : undefined,
      entrySeq: memMatch.seq,
    });
    return {
      key,
      status: memMatch.op === 'TOMBSTONE' ? 'tombstone' : 'found',
      value: memMatch.op === 'PUT' ? memMatch.value : undefined,
      foundInLabel: 'MemTable',
      foundInId: 'memtable',
      totalDiskPagesRead: 0,
      bloomSkippedCount: 0,
      steps,
    };
  }

  steps.push({
    targetType: 'memtable',
    targetId: 'memtable',
    label: 'MemTable',
    diskPagesRead: 0,
    outcome: 'miss',
  });

  // 2. Check L0 SSTables newest to oldest, then L1 — consulting each Bloom filter first
  const l0Tables = state.sstables
    .filter((t) => t.level === 0)
    .sort((a, b) => b.createdSeq - a.createdSeq);
  const l1Tables = state.sstables
    .filter((t) => t.level === 1)
    .sort((a, b) => b.createdSeq - a.createdSeq);

  for (const table of [...l0Tables, ...l1Tables]) {
    const bloomProbe = probeBloomFilter(table.bloomFilter, key);
    if (!bloomProbe.mightContain) {
      bloomSkippedCount += 1;
      steps.push({
        targetType: 'sstable',
        targetId: table.id,
        label: table.id,
        level: table.level,
        diskPagesRead: 0,
        outcome: 'bloom-skip',
        bloomProbe,
      });
      continue;
    }

    const inRange =
      table.entries.length > 0 && key >= table.minKey && key <= table.maxKey;
    const pagesRead = 1; // Reading footer/index + candidate 4 KB page
    totalDiskPagesRead += pagesRead;

    if (!inRange) {
      steps.push({
        targetType: 'sstable',
        targetId: table.id,
        label: table.id,
        level: table.level,
        diskPagesRead: pagesRead,
        outcome: 'skip-range',
        bloomProbe,
      });
      continue;
    }

    const match = table.entries.find((e) => e.key === key);
    if (match) {
      const isTombstone = match.op === 'TOMBSTONE';
      steps.push({
        targetType: 'sstable',
        targetId: table.id,
        label: table.id,
        level: table.level,
        diskPagesRead: pagesRead,
        outcome: isTombstone ? 'tombstone' : 'hit',
        bloomProbe,
        value: isTombstone ? undefined : match.value,
        entrySeq: match.seq,
      });
      return {
        key,
        status: isTombstone ? 'tombstone' : 'found',
        value: isTombstone ? undefined : match.value,
        foundInLabel: `${table.id} (L${table.level})`,
        foundInId: table.id,
        totalDiskPagesRead,
        bloomSkippedCount,
        steps,
      };
    }

    steps.push({
      targetType: 'sstable',
      targetId: table.id,
      label: table.id,
      level: table.level,
      diskPagesRead: pagesRead,
      outcome: 'miss',
      bloomProbe,
    });
  }

  return {
    key,
    status: 'miss',
    totalDiskPagesRead,
    bloomSkippedCount,
    steps,
  };
}

export function computeMetrics(state: EngineState): EngineMetrics {
  const writeAmplification =
    state.logicalBytesWritten > 0
      ? state.diskBytesWritten / state.logicalBytesWritten
      : 0;

  return {
    logicalBytesWritten: state.logicalBytesWritten,
    diskBytesWritten: state.diskBytesWritten,
    writeAmplification,
    activeSSTables: state.sstables.length,
    walRecordsTotal: state.wal.length,
    totalCompactions: state.totalCompactions,
    totalFlushes: state.totalFlushes,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function createSeededState(baseTimestamp = 1766798000000): EngineState {
  let state = createEmptyState(DEFAULT_THRESHOLD);
  let t = baseTimestamp;

  const writesBatch1: Array<[string, string, WalOp]> = [
    ['acct:101', 'balance=4200', 'PUT'],
    ['cfg:mode', 'strict', 'PUT'],
    ['sess:a1', 'active', 'PUT'],
    ['user:07', 'mia@lsm.io', 'PUT'],
  ];

  for (const [k, v, op] of writesBatch1) {
    t += 1200;
    state = applyWrite(state, k, v, op, t, false).nextState;
  }
  state = flushMemTable(state, t + 500).nextState;

  // Second L0 SSTable intentionally overwrites acct:101 and deletes sess:a1
  const writesBatch2: Array<[string, string, WalOp]> = [
    ['acct:101', 'balance=4850', 'PUT'],
    ['node:02', 'us-west-1b', 'PUT'],
    ['sess:a1', '', 'TOMBSTONE'],
    ['user:14', 'devon@lsm.io', 'PUT'],
  ];

  for (const [k, v, op] of writesBatch2) {
    t += 1400;
    state = applyWrite(state, k, v, op, t, false).nextState;
  }
  state = flushMemTable(state, t + 500).nextState;

  // Active MemTable entries (3 / 6)
  const activeWrites: Array<[string, string, WalOp]> = [
    ['cfg:ttl', '3600s', 'PUT'],
    ['user:07', 'mia+ops@lsm.io', 'PUT'],
    ['user:21', '', 'TOMBSTONE'],
  ];

  for (const [k, v, op] of activeWrites) {
    t += 1100;
    state = applyWrite(state, k, v, op, t, false).nextState;
  }

  return state;
}

const RANDOM_KEY_PREFIXES = ['user', 'acct', 'order', 'node', 'cfg', 'sess', 'idx'];
const RANDOM_VALUES = [
  'ready',
  'warm-cache',
  'eu-central-1',
  'plan=pro',
  'v2.1-idx',
  'region=us-w',
  'replica-ok',
  'ttl=900s',
  'tier=hot',
  'bal=9140',
];

export function generateRandomKeyBatch(
  existingKeys: string[],
  count = 5
): Array<{ key: string; value: string; op: WalOp }> {
  const batch: Array<{ key: string; value: string; op: WalOp }> = [];
  for (let i = 0; i < count; i++) {
    const reuseExisting = existingKeys.length > 0 && Math.random() < 0.25;
    let key: string;
    if (reuseExisting) {
      key = existingKeys[Math.floor(Math.random() * existingKeys.length)];
    } else {
      const prefix =
        RANDOM_KEY_PREFIXES[Math.floor(Math.random() * RANDOM_KEY_PREFIXES.length)];
      const num = String(Math.floor(10 + Math.random() * 89));
      key = `${prefix}:${num}`;
    }
    const isDelete = reuseExisting && Math.random() < 0.35;
    const value = isDelete
      ? ''
      : RANDOM_VALUES[Math.floor(Math.random() * RANDOM_VALUES.length)];
    batch.push({ key, value, op: isDelete ? 'TOMBSTONE' : 'PUT' });
  }
  return batch;
}
