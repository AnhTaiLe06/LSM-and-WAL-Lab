import { crc32Hex } from './crc32';
import type { BloomFilterData, BloomProbeResult } from './types';

export const BLOOM_BIT_SIZE = 32;
export const BLOOM_HASH_COUNT = 3;

export function getBloomPositions(
  key: string,
  bitSize = BLOOM_BIT_SIZE,
  hashCount = BLOOM_HASH_COUNT
): number[] {
  const h1 = parseInt(crc32Hex(`b1:${key}`), 16) >>> 0;
  const h2 = (parseInt(crc32Hex(`b2:${key}`), 16) | 1) >>> 0;
  const positions: number[] = [];

  for (let i = 0; i < hashCount; i++) {
    const pos = ((h1 + Math.imul(i, h2)) >>> 0) % bitSize;
    positions.push(pos);
  }
  return positions;
}

export function createBloomFilter(
  keys: string[],
  bitSize = BLOOM_BIT_SIZE,
  hashCount = BLOOM_HASH_COUNT
): BloomFilterData {
  const bits = Array<boolean>(bitSize).fill(false);

  for (const key of keys) {
    const positions = getBloomPositions(key, bitSize, hashCount);
    for (const pos of positions) {
      bits[pos] = true;
    }
  }

  const setCount = bits.reduce((acc, b) => acc + (b ? 1 : 0), 0);

  return {
    bitSize,
    hashCount,
    bits,
    setCount,
    fillPct: Math.round((setCount / bitSize) * 100),
  };
}

export function probeBloomFilter(
  filter: BloomFilterData,
  key: string
): BloomProbeResult {
  const positions = getBloomPositions(key, filter.bitSize, filter.hashCount);
  const matchedBits = positions.map((pos) => Boolean(filter.bits[pos]));
  const mightContain = matchedBits.every(Boolean);

  return {
    key,
    positions,
    matchedBits,
    mightContain,
  };
}
