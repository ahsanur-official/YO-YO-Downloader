import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface BinaryStatus {
  ytdlpPath: string | null;
  ffmpegPath: string | null;
  aria2cPath: string | null;
  hasYtdlp: boolean;
  hasFfmpeg: boolean;
  hasAria2c: boolean;
  ffmpegUnavailableReason: string | null;
}

let cachedStatus: BinaryStatus | null = null;
let bootstrapPromise: Promise<BinaryStatus> | null = null;
let lastFfmpegReason: string | null = null;

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findInPath(binaryName: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [binaryName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

function getWritableBinDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'bin'),
    path.join(os.tmpdir(), 'yoyo-bin'),
  ];

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try next writable directory
    }
  }
  return path.join(os.tmpdir(), 'yoyo-bin');
}

function resolveBinary(envVar: string, localFilename: string | null, systemName: string): string | null {
  const configured = process.env[envVar]?.trim();
  if (configured && isExecutable(configured)) {
    return configured;
  }

  if (localFilename) {
    const projectLocal = path.resolve(process.cwd(), 'bin', localFilename);
    if (isExecutable(projectLocal)) {
      return projectLocal;
    }
    const tmpLocal = path.join(os.tmpdir(), 'yoyo-bin', localFilename);
    if (isExecutable(tmpLocal)) {
      return tmpLocal;
    }
  }

  return findInPath(systemName);
}

async function downloadBinaryFile(url: string, targetPath: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(45000),
      headers: {
        'User-Agent': 'YO-YO-Downloader/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${url}`);
    }
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength < 100_000) {
      throw new Error(`Downloaded binary from ${url} was unexpectedly small (${arr.byteLength} bytes).`);
    }
    await fsp.writeFile(tmpPath, arr, { mode: 0o755 });
    await fsp.chmod(tmpPath, 0o755);
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function verifyBinaryRuns(filePath: string, versionArg: string): boolean {
  try {
    execFileSync(filePath, [versionArg], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 6000,
    });
    return true;
  } catch {
    return false;
  }
}

function getYtDlpDownloadUrl(): string {
  if (process.platform === 'win32') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  }
  if (process.platform === 'darwin') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos';
  }
  return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
}

function getStaticFfmpegDownloadUrl(): string | null {
  if (process.platform === 'linux' && process.arch === 'x64') {
    return 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-linux-x64';
  }
  if (process.platform === 'linux' && process.arch === 'arm64') {
    return 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-linux-arm64';
  }
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    return 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-darwin-arm64';
  }
  if (process.platform === 'darwin' && process.arch === 'x64') {
    return 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-darwin-x64';
  }
  return null;
}

export function detectBinaries(forceRefresh = false): BinaryStatus {
  if (cachedStatus && !forceRefresh) {
    return cachedStatus;
  }

  const ytdlpName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

  const ytdlpPath = resolveBinary('YTDLP_PATH', ytdlpName, 'yt-dlp');
  const ffmpegPath = resolveBinary('FFMPEG_PATH', ffmpegName, 'ffmpeg');
  const aria2cPath = resolveBinary('ARIA2C_PATH', null, 'aria2c');

  cachedStatus = {
    ytdlpPath,
    ffmpegPath,
    aria2cPath,
    hasYtdlp: Boolean(ytdlpPath),
    hasFfmpeg: Boolean(ffmpegPath),
    hasAria2c: Boolean(aria2cPath),
    ffmpegUnavailableReason: ffmpegPath ? null : lastFfmpegReason,
  };

  return cachedStatus;
}

export async function ensureBinariesReady(): Promise<BinaryStatus> {
  const current = detectBinaries(true);
  if (current.hasYtdlp && current.hasFfmpeg) {
    return current;
  }

  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      const binDir = getWritableBinDir();

      if (!current.hasYtdlp) {
        const ytdlpName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
        const target = path.join(binDir, ytdlpName);
        try {
          console.log(`[binaries] yt-dlp missing — downloading into ${target}...`);
          await downloadBinaryFile(getYtDlpDownloadUrl(), target);
          if (!verifyBinaryRuns(target, '--version')) {
            throw new Error('Downloaded yt-dlp binary could not execute in this environment.');
          }
          console.log(`[binaries] yt-dlp ready at ${target}`);
        } catch (err) {
          console.warn(
            `[binaries] Automatic yt-dlp download failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (!current.hasFfmpeg) {
        const ffmpegUrl = getStaticFfmpegDownloadUrl();
        if (!ffmpegUrl) {
          lastFfmpegReason = `No prebuilt static FFmpeg binary is available for ${process.platform}/${process.arch}; install FFmpeg via your system package manager.`;
        } else {
          const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
          const target = path.join(binDir, ffmpegName);
          try {
            console.log(`[binaries] ffmpeg missing — downloading static binary into ${target}...`);
            await downloadBinaryFile(ffmpegUrl, target);
            if (!verifyBinaryRuns(target, '-version')) {
              throw new Error('Downloaded static FFmpeg binary could not execute in this sandbox.');
            }
            lastFfmpegReason = null;
            console.log(`[binaries] ffmpeg ready at ${target}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            lastFfmpegReason = `FFmpeg is not installed on this host and automatic static binary installation failed (${msg}).`;
            console.warn(`[binaries] ${lastFfmpegReason}`);
          }
        }
      }

      return detectBinaries(true);
    })().finally(() => {
      bootstrapPromise = null;
    });
  }

  return bootstrapPromise;
}
