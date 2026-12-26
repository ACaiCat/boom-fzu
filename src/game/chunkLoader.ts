import type { ChunkSpec } from './types';

const MAX_CONCURRENT_CHUNKS = 8;

let activeRequests = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeRequests < MAX_CONCURRENT_CHUNKS) {
    activeRequests += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeRequests += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  if (next) next();
}

async function fetchChunkWithRetry(url: string, retries = 3): Promise<ArrayBuffer> {
  let lastError: unknown;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    await acquireSlot();
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`Chunk HTTP ${resp.status}: ${url}`);
      return await resp.arrayBuffer();
    } catch (err) {
      lastError = err;
    } finally {
      releaseSlot();
    }
    if (attempt < retries - 1) {
      const delay = attempt === 0 ? 250 : 700;
      await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

export async function fetchChunkedBinary(
  baseUrl: string,
  spec: ChunkSpec,
  totalBytes: number,
  onProgress?: (ratio: number) => void,
): Promise<ArrayBuffer> {
  const ext = spec.ext ?? '.bin';
  const pad = spec.pad ?? 3;
  const parts: ArrayBuffer[] = new Array(spec.count);
  let loadedBytes = 0;
  const denom = Math.max(1, totalBytes);

  const tasks = Array.from({ length: spec.count }, async (_, i) => {
    const index = String(i).padStart(pad, '0');
    const url = `${baseUrl}models/${spec.prefix}${index}${ext}`;
    const buf = await fetchChunkWithRetry(url);
    parts[i] = buf;
    loadedBytes += buf.byteLength;
    onProgress?.(Math.min(1, loadedBytes / denom));
  });

  await Promise.all(tasks);

  let actualTotal = 0;
  for (const part of parts) actualTotal += part.byteLength;
  const merged = new Uint8Array(actualTotal);
  let offset = 0;
  for (const part of parts) {
    merged.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return merged.buffer;
}
