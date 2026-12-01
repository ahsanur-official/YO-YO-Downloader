import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const TEMP_TTL_MS = 30 * 60 * 1000; // 30 minutes

const BASE_TEMP_DIR = path.resolve(
  process.env.TEMP_DIR?.trim() || path.join(os.tmpdir(), 'grabit-downloads'),
);

export function getBaseTempDir(): string {
  fs.mkdirSync(BASE_TEMP_DIR, { recursive: true });
  return BASE_TEMP_DIR;
}

export function resolveConfinedPath(...segments: string[]): string {
  const base = getBaseTempDir();
  const target = path.resolve(base, ...segments);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('Attempted to access a path outside the temporary workspace.');
  }
  return target;
}

export async function createJobDirectory(jobId: string): Promise<string> {
  const jobDir = resolveConfinedPath(jobId);
  await fsp.mkdir(jobDir, { recursive: true });
  return jobDir;
}

export async function removeJobDirectory(jobId: string): Promise<void> {
  try {
    const jobDir = resolveConfinedPath(jobId);
    await fsp.rm(jobDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors for already-removed directories
  }
}

export async function sweepExpiredDirectories(): Promise<void> {
  const base = getBaseTempDir();
  try {
    const entries = await fsp.readdir(base, { withFileTypes: true });
    const now = Date.now();
    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.isDirectory()) return;
        const fullPath = resolveConfinedPath(entry.name);
        try {
          const stat = await fsp.stat(fullPath);
          if (now - stat.mtimeMs > TEMP_TTL_MS) {
            await fsp.rm(fullPath, { recursive: true, force: true });
          }
        } catch {
          // Ignore race conditions
        }
      }),
    );
  } catch {
    // Ignore read errors
  }
}

let cleanupInterval: NodeJS.Timeout | null = null;

export function startCleanupScheduler(): void {
  getBaseTempDir();
  void sweepExpiredDirectories();
  if (cleanupInterval) return;
  cleanupInterval = setInterval(() => {
    void sweepExpiredDirectories();
  }, 5 * 60 * 1000);
  cleanupInterval.unref();
}
