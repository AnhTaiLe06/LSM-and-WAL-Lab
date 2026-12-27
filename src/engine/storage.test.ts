import test from 'node:test';
import assert from 'node:assert/strict';
import { probeBloomFilter } from './bloom';
import { computeWalRecordCrc, crc32Hex } from './crc32';
import { formatHexDumpRows, serializeSSTablePage } from './pageBinary';
import {
  PAGE_SIZE,
  applyWrite,
  buildPageLayout,
  compactL0ToL1,
  computeMetrics,
  createEmptyState,
  createSeededState,
  flushMemTable,
  recoverFromWal,
  simulateCrash,
  toggleCorruptLastWal,
  traceGet,
} from './storage';

test('crc32Hex produces deterministic 8-char uppercase hex', () => {
  const a = crc32Hex('hello-lsm');
  const b = crc32Hex('hello-lsm');
  const c = crc32Hex('hello-wal');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9A-F]{8}$/);
});

test('applyWrite appends WAL before sorting MemTable and auto-flushes at threshold', () => {
  let state = createEmptyState(4);
  state = applyWrite(state, 'k:3', 'v3', 'PUT', 1000).nextState;
  state = applyWrite(state, 'k:1', 'v1', 'PUT', 1001).nextState;
  state = applyWrite(state, 'k:2', 'v2', 'PUT', 1002).nextState;

  assert.equal(state.wal.length, 3);
  assert.deepEqual(
    state.memtable.map((e) => e.key),
    ['k:1', 'k:2', 'k:3']
  );
  assert.equal(state.wal[0].offset, 0);
  assert.equal(state.wal[1].offset, state.wal[0].sizeBytes);
  assert.equal(state.wal[2].offset, state.wal[1].offset + state.wal[1].sizeBytes);

  // 4th write triggers auto-flush into L0 SSTable
  const res = applyWrite(state, 'k:4', 'v4', 'PUT', 1003);
  assert.equal(res.flushed, true);
  assert.equal(res.nextState.memtable.length, 0);
  assert.equal(res.nextState.sstables.length, 1);
  assert.equal(res.nextState.sstables[0].level, 0);
  assert.equal(res.nextState.sstables[0].diskBytes, PAGE_SIZE);
});

test('DEL records a tombstone in both WAL and MemTable', () => {
  let state = createEmptyState(6);
  state = applyWrite(state, 'user:1', 'alice', 'PUT', 1000).nextState;
  state = applyWrite(state, 'user:1', '', 'TOMBSTONE', 1001).nextState;

  assert.equal(state.wal[1].op, 'TOMBSTONE');
  assert.equal(state.memtable.length, 1);
  assert.equal(state.memtable[0].op, 'TOMBSTONE');

  const read = traceGet(state, 'user:1');
  assert.equal(read.status, 'tombstone');
  assert.equal(read.totalDiskPagesRead, 0);
});

test('simulateCrash wipes MemTable and recoverFromWal stops cleanly at corrupted CRC', () => {
  let state = createEmptyState(6);
  state = applyWrite(state, 'a', '1', 'PUT', 2000).nextState;
  state = applyWrite(state, 'b', '2', 'PUT', 2001).nextState;
  state = applyWrite(state, 'c', '3', 'PUT', 2002).nextState;

  state = toggleCorruptLastWal(state);
  const last = state.wal[state.wal.length - 1];
  const expected = computeWalRecordCrc(last.seq, last.op, last.key, last.value, last.timestamp);
  assert.notEqual(last.storedCrc32, expected);

  state = simulateCrash(state);
  assert.equal(state.crashed, true);
  assert.equal(state.memtable.length, 0);

  const { nextState, report } = recoverFromWal(state, 3000);
  assert.equal(nextState.crashed, false);
  assert.equal(report.status, 'partial');
  assert.equal(report.replayedCount, 2);
  assert.equal(report.stoppedAtOffset, last.offset);
  assert.deepEqual(
    nextState.memtable.map((e) => e.key),
    ['a', 'b']
  );
});

test('clean WAL recovery replays all unflushed records', () => {
  let state = createSeededState();
  const unflushedBefore = state.memtable.map((e) => e.key);
  state = simulateCrash(state);
  assert.equal(state.memtable.length, 0);

  const { nextState, report } = recoverFromWal(state, 5000);
  assert.equal(report.status, 'ok');
  assert.equal(report.replayedCount, unflushedBefore.length);
  assert.deepEqual(
    nextState.memtable.map((e) => e.key),
    unflushedBefore
  );
});

test('compactL0ToL1 deduplicates overwritten keys and drops tombstones', () => {
  let state = createSeededState();
  const preMetrics = computeMetrics(state);
  const compacted = compactL0ToL1(state, 9999);

  assert.equal(compacted.didCompact, true);
  assert.equal(compacted.deduplicatedCount, 2); // acct:101 and shadowed sess:a1 PUT across L0-001 and L0-002
  assert.equal(compacted.droppedTombstones, 1); // surviving sess:a1 tombstone in L0-002

  const l1 = compacted.nextState.sstables[0];
  assert.equal(l1.level, 1);
  assert.equal(l1.entries.some((e) => e.key === 'sess:a1'), false);
  const acct = l1.entries.find((e) => e.key === 'acct:101');
  assert.equal(acct?.value, 'balance=4850');

  const postMetrics = computeMetrics(compacted.nextState);
  assert.ok(postMetrics.diskBytesWritten > preMetrics.diskBytesWritten);
  assert.ok(postMetrics.writeAmplification > preMetrics.writeAmplification);
});

test('buildPageLayout sums byte segments exactly to 4096 bytes', () => {
  const state = createSeededState();
  const layout = buildPageLayout(state.sstables[0]);
  const totalBytes = layout.segments.reduce((sum, s) => sum + s.sizeBytes, 0);
  assert.equal(totalBytes, PAGE_SIZE);
  assert.equal(layout.segments[0].kind, 'header');
  assert.equal(layout.segments[layout.segments.length - 1].kind, 'footer');
});

test('traceGet searches MemTable -> L0 newest-to-oldest -> L1', () => {
  let state = createSeededState();
  // Active MemTable hit (0 disk pages)
  const memRead = traceGet(state, 'cfg:ttl');
  assert.equal(memRead.status, 'found');
  assert.equal(memRead.foundInLabel, 'MemTable');
  assert.equal(memRead.totalDiskPagesRead, 0);

  // Overwritten key in L0-002 shadows L0-001
  const l0Read = traceGet(state, 'acct:101');
  assert.equal(l0Read.status, 'found');
  assert.equal(l0Read.value, 'balance=4850');
  assert.equal(l0Read.foundInId, 'L0-002');
  assert.equal(l0Read.steps[0].targetType, 'memtable');
  assert.equal(l0Read.steps[1].targetId, 'L0-002');
  assert.equal(l0Read.totalDiskPagesRead, 1);

  // Tombstone in L0-002 stops lookup before L0-001
  const tombRead = traceGet(state, 'sess:a1');
  assert.equal(tombRead.status, 'tombstone');
  assert.equal(tombRead.foundInId, 'L0-002');

  // After compaction, read hits L1
  state = flushMemTable(state, 9000).nextState;
  state = compactL0ToL1(state, 9100).nextState;
  const l1Read = traceGet(state, 'node:02');
  assert.equal(l1Read.status, 'found');
  assert.equal(l1Read.steps[l1Read.steps.length - 1].level, 1);

  // Missing key scans all levels — Bloom filters skip tables with 0 disk page reads
  const miss = traceGet(state, 'does:not:exist');
  assert.equal(miss.status, 'miss');
  assert.ok(miss.bloomSkippedCount + miss.totalDiskPagesRead >= 1);
});

test('SSTable Bloom filter has zero false negatives and skips absent keys with 0 disk I/O', () => {
  const state = createSeededState();
  for (const table of state.sstables) {
    assert.equal(table.bloomFilter.bitSize, 32);
    assert.ok(table.bloomFilter.setCount > 0);
    for (const entry of table.entries) {
      const probe = probeBloomFilter(table.bloomFilter, entry.key);
      assert.equal(probe.mightContain, true);
    }
  }

  // Find a deterministic absent key rejected by at least one L0 SSTable Bloom filter
  let skippedKey = '';
  for (let i = 0; i < 100; i++) {
    const candidate = `ghost:${i}`;
    if (state.sstables.every((t) => !probeBloomFilter(t.bloomFilter, candidate).mightContain)) {
      skippedKey = candidate;
      break;
    }
  }
  assert.ok(skippedKey.length > 0);

  const trace = traceGet(state, skippedKey);
  assert.equal(trace.status, 'miss');
  assert.equal(trace.totalDiskPagesRead, 0);
  assert.equal(trace.bloomSkippedCount, state.sstables.length);
  assert.ok(
    trace.steps.filter((s) => s.targetType === 'sstable').every((s) => s.outcome === 'bloom-skip')
  );
});

test('compacted L1 SSTable rebuilds Bloom filter without dropped tombstones', () => {
  const state = createSeededState();
  const compacted = compactL0ToL1(state, 9500);
  const l1 = compacted.nextState.sstables[0];
  assert.equal(l1.bloomFilter.bitSize, 32);
  for (const entry of l1.entries) {
    assert.equal(probeBloomFilter(l1.bloomFilter, entry.key).mightContain, true);
  }
  assert.equal(l1.entries.some((e) => e.key === 'sess:a1'), false);
});

test('serializeSSTablePage builds 4096-byte binary buffer with LSM1/END1 magic and 256 hex rows', () => {
  const state = createSeededState();
  const table = state.sstables[0]; // L0-002
  const { bytes, layout } = serializeSSTablePage(table);

  assert.equal(bytes.length, PAGE_SIZE);
  const decoder = new TextDecoder();
  assert.equal(decoder.decode(bytes.subarray(0, 4)), 'LSM1');
  assert.equal(decoder.decode(bytes.subarray(PAGE_SIZE - 4, PAGE_SIZE)), 'END1');

  // Verify embedded key text appears inside the page data region
  const dataAscii = decoder.decode(bytes.subarray(128, 2048));
  assert.ok(dataAscii.includes('acct:101'));
  assert.ok(dataAscii.includes('balance=4850'));

  const rows = formatHexDumpRows(bytes, layout);
  assert.equal(rows.length, 256);
  assert.equal(rows[0].offsetHex, '0000');
  assert.equal(rows[255].offsetHex, '0FF0');
  assert.equal(rows[0].ascii.startsWith('LSM1'), true);
  assert.equal(rows[255].ascii.endsWith('END1'), true);
});
