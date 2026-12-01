import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface BinaryStatus {
  ytdlpPath: string | null;
  ffmpegPath: string | null;
  aria2cPath: string | null;
  hasYtdlp: boolean;
  hasFfmpeg: boolean;
  hasAria2c: boolean;
}

let cachedStatus: BinaryStatus | null = null;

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
    const first = out.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

function resolveBinary(envVar: string, localRelative: string | null, systemName: string): string | null {
  const configured = process.env[envVar]?.trim();
  if (configured && isExecutable(configured)) {
    return configured;
  }

  if (localRelative) {
    const localAbs = path.resolve(process.cwd(), localRelative);
    if (isExecutable(localAbs)) {
      return localAbs;
    }
  }

  return findInPath(systemName);
}

export function detectBinaries(forceRefresh = false): BinaryStatus {
  if (cachedStatus && !forceRefresh) {
    return cachedStatus;
  }

  const localYtdlp = process.platform === 'win32' ? 'bin/yt-dlp.exe' : 'bin/yt-dlp';
  const ytdlpPath = resolveBinary('YTDLP_PATH', localYtdlp, 'yt-dlp');
  const ffmpegPath = resolveBinary('FFMPEG_PATH', null, 'ffmpeg');
  const aria2cPath = resolveBinary('ARIA2C_PATH', null, 'aria2c');

  cachedStatus = {
    ytdlpPath,
    ffmpegPath,
    aria2cPath,
    hasYtdlp: Boolean(ytdlpPath),
    hasFfmpeg: Boolean(ffmpegPath),
    hasAria2c: Boolean(aria2cPath),
  };

  return cachedStatus;
}
