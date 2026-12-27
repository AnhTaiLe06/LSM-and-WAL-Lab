# LSM & WAL Lab

> **Note:** This is a **100% vibecoded project** created purely to experiment with and test AI coding agents and tools.

An interactive **Log-Structured Merge-tree (LSM) & Write-Ahead Log (WAL)** storage engine visualizer built with React, TypeScript, Vite, and Tailwind CSS.

## Features

- **Command Console**: Run `SET`, `GET`, and `DEL` (tombstones), insert random key batches, adjust the MemTable flush threshold (4–12 keys), force flushes, run compaction, simulate crashes (`SIGKILL`), recover from the WAL, or reset the engine.
- **In-Memory MemTable**: Live sorted map with fill-ratio bar and read-path highlighting (`HIT`, `TOMBSTONE HIT`, `MISS`).
- **Write-Ahead Log (WAL)**: Append-only tape with byte offsets, sequential IDs, and CRC32 checksums. Includes a **Corrupt last record** toggle to demonstrate partial crash recovery halting on checksum mismatches.
- **On-Disk SSTables & 4 KB Slotted-Page Map**: Visualizes L0 and L1 SSTables, a 64-cell (64 B each) 4096-byte page layout (`Header`, `Data`, `Tombstone`, `Index`, `Footer`), a 32-bit Bloom filter bit array inspector (showing probes and 0-I/O skips), and a binary hex dump modal.
- **Live Metrics Strip**: Tracks logical bytes written, disk bytes written, write amplification, active SSTables, and last recovery status.

## Running Locally

**Prerequisites:** Node.js (v18+ recommended)

```bash
npm install --legacy-peer-deps
npm run dev
```

Open `http://localhost:3000/` in your browser.

> **Why `--legacy-peer-deps`?** `vite` declares an optional peer dependency on `esbuild@^0.27.0 || ^0.28.0`, while `package.json` currently pins `esbuild@^0.25.0`.

## Checks & Tests

```bash
# TypeScript check
npm run lint

# Production build
npm run build

# Storage engine unit tests (node:test via tsx)
npx tsx --test src/engine/storage.test.ts
```

> **Windows tip:** If the project folder path contains `&` (like `LSM-&-WAL-Lab`), npm's `.cmd` shims can break in `cmd.exe`. Run the tools directly with Node instead:
>
> ```powershell
> node node_modules\typescript\bin\tsc --noEmit
> node node_modules\vite\bin\vite.js build
> node node_modules\tsx\dist\cli.mjs --test src/engine/storage.test.ts
> ```
