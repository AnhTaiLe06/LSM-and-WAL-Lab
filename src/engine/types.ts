export type WalOp = 'PUT' | 'TOMBSTONE';

export interface WalRecord {
  seq: number;
  offset: number;
  sizeBytes: number;
  crc32: string;
  storedCrc32: string;
  op: WalOp;
  key: string;
  value: string;
  timestamp: number;
  corrupted: boolean;
  flushed: boolean;
}

export interface MemEntry {
  key: string;
  value: string;
  op: WalOp;
  seq: number;
  timestamp: number;
}

export interface SSTableEntry {
  key: string;
  value: string;
  op: WalOp;
  seq: number;
  timestamp: number;
}

export interface BloomFilterData {
  bitSize: number;
  hashCount: number;
  bits: boolean[];
  setCount: number;
  fillPct: number;
}

export interface BloomProbeResult {
  key: string;
  positions: number[];
  matchedBits: boolean[];
  mightContain: boolean;
}

export interface SSTable {
  id: string;
  level: 0 | 1;
  createdSeq: number;
  createdAt: number;
  minKey: string;
  maxKey: string;
  entries: SSTableEntry[];
  bloomFilter: BloomFilterData;
  pageCount: number;
  logicalPayloadBytes: number;
  diskBytes: number;
  tombstoneCount: number;
}

export interface PageSegment {
  kind: 'header' | 'record' | 'index' | 'footer' | 'free';
  label: string;
  detail: string;
  startOffset: number;
  endOffset: number;
  sizeBytes: number;
  key?: string;
  op?: WalOp;
}

export interface PageLayout {
  pageNumber: number;
  pageSize: number;
  usedBytes: number;
  freeBytes: number;
  utilizationPct: number;
  segments: PageSegment[];
}

export interface RecoveryReport {
  status: 'ok' | 'partial' | 'empty' | 'none';
  replayedCount: number;
  skippedFlushedCount: number;
  stoppedAtOffset: number | null;
  corruptedSeq: number | null;
  summary: string;
  timestamp: number;
}

export interface EngineMetrics {
  logicalBytesWritten: number;
  diskBytesWritten: number;
  writeAmplification: number;
  activeSSTables: number;
  walRecordsTotal: number;
  totalCompactions: number;
  totalFlushes: number;
}

export interface EngineState {
  memtable: MemEntry[];
  memtableThreshold: number;
  wal: WalRecord[];
  sstables: SSTable[];
  nextSeq: number;
  nextSSTableNum: number;
  checkpointSeq: number;
  crashed: boolean;
  logicalBytesWritten: number;
  diskBytesWritten: number;
  totalFlushes: number;
  totalCompactions: number;
  lastRecovery: RecoveryReport;
}

export interface ReadStep {
  targetType: 'memtable' | 'sstable';
  targetId: string;
  label: string;
  level?: 0 | 1;
  diskPagesRead: number;
  outcome: 'hit' | 'tombstone' | 'miss' | 'skip-range' | 'bloom-skip';
  bloomProbe?: BloomProbeResult;
  value?: string;
  entrySeq?: number;
}

export interface ReadResult {
  key: string;
  status: 'found' | 'tombstone' | 'miss';
  value?: string;
  foundInLabel?: string;
  foundInId?: string;
  totalDiskPagesRead: number;
  bloomSkippedCount: number;
  steps: ReadStep[];
}

export interface CompactionResult {
  nextState: EngineState;
  didCompact: boolean;
  sourceIds: string[];
  targetId?: string;
  inputEntries: number;
  outputEntries: number;
  deduplicatedCount: number;
  droppedTombstones: number;
  bytesWritten: number;
}

export interface WriteResult {
  nextState: EngineState;
  flushed: boolean;
  flushedTableId?: string;
  walRecord: WalRecord;
}
