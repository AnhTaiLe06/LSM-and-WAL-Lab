import type { WalOp } from './types';

const CRC_TABLE = new Uint32Array(256);

for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function computeWalRecordCrc(
  seq: number,
  op: WalOp,
  key: string,
  value: string,
  timestamp: number
): string {
  return crc32Hex(`${seq}|${op}|${key}|${value}|${timestamp}`);
}

export function corruptCrcHex(validCrc: string): string {
  const parsed = parseInt(validCrc, 16);
  const flipped = (parsed ^ 0x5a5a00ff) >>> 0;
  return flipped.toString(16).toUpperCase().padStart(8, '0');
}
