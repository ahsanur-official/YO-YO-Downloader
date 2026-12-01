import * as archiverModule from 'archiver';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  AudioBitrate,
  AudioFormat,
  DownloadMode,
  JobProgressSnapshot,
  JobStatus,
  VideoContainer,
} from '../types.ts';
import { detectBinaries, ensureBinariesReady } from '../utils/binaries.ts';
import {
  createJobDirectory,
  removeJobDirectory,
  resolveConfinedPath,
  TEMP_TTL_MS,
} from '../utils/cleanup.ts';
import { classifyMediaError } from '../utils/errors.ts';
import { formatSecondsToTimestamp, sanitizeDownloadFilename } from '../utils/validation.ts';
import { extractVimeoVideoInfo, getYtDlpExtraArgs, normalizeYtDlpTargetUrl } from '../utils/ytdlpArgs.ts';

export interface ValidatedDownloadJobInput {
  url: string;
  mode: DownloadMode;
  formatId?: string;
  height?: number;
  container: VideoContainer;
  qualityLabel?: string;
  audioFormat: AudioFormat;
  audioBitrate: AudioBitrate;
  subtitleLang?: string;
  embedMetadata: boolean;
  embedThumbnail: boolean;
  trimStartSeconds: number | null;
  trimEndSeconds: number | null;
  playlistItems?: number[];
  downloadAsZip: boolean;
  title?: string;
}

interface InternalJob {
  jobId: string;
  input: ValidatedDownloadJobInput;
  jobDir: string;
  status: JobStatus;
  percent: number;
  speed: string;
  eta: string;
  downloadedBytes: number | null;
  totalBytes: number | null;
  stage: string;
  filePath: string | null;
  filename: string | null;
  fileSize: number | null;
  error: string | null;
  errorCode: string | null;
  currentItem?: number;
  totalItems?: number;
  process: ChildProcess | null;
  emitter: EventEmitter;
  cleanupTimer: NodeJS.Timeout | null;
  createdAt: number;
}

const MAX_CONCURRENT_JOBS = 6;
const PROGRESS_PREFIX = 'GRABIT_PROG|';

class DownloadManager {
  private jobs = new Map<string, InternalJob>();

  public getActiveCount(): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued' || job.status === 'downloading' || job.status === 'processing' || job.status === 'paused') {
        count += 1;
      }
    }
    return count;
  }

  public getSnapshot(jobId: string): JobProgressSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return this.toSnapshot(job);
  }

  public getJobFile(jobId: string): { filePath: string; filename: string; fileSize: number } | null {
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'completed' || !job.filePath || !job.filename) {
      return null;
    }
    // Enforce strict confinement inside temp directory
    const confined = resolveConfinedPath(jobId, path.basename(job.filePath));
    if (confined !== path.resolve(job.filePath)) {
      return null;
    }
    return {
      filePath: confined,
      filename: job.filename,
      fileSize: job.fileSize ?? 0,
    };
  }

  public subscribe(jobId: string, listener: (snapshot: JobProgressSnapshot) => void): (() => void) | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    job.emitter.on('progress', listener);
    return () => {
      job.emitter.off('progress', listener);
    };
  }

  public async startJob(input: ValidatedDownloadJobInput): Promise<JobProgressSnapshot> {
    if (this.getActiveCount() >= MAX_CONCURRENT_JOBS) {
      throw Object.assign(
        new Error(`Maximum of ${MAX_CONCURRENT_JOBS} concurrent downloads reached. Wait for one to finish or cancel an active download.`),
        { statusCode: 429, code: 'QUEUE_FULL' },
      );
    }

    let binaries = detectBinaries();
    if (!binaries.ytdlpPath || !binaries.hasFfmpeg) {
      binaries = await ensureBinariesReady();
    }
    if (!binaries.ytdlpPath) {
      throw Object.assign(
        new Error('yt-dlp is not available on the server and automatic download failed.'),
        { statusCode: 503, code: 'YTDLP_MISSING' },
      );
    }

    const needsFfmpeg =
      input.mode === 'audio' ||
      input.trimStartSeconds !== null ||
      input.trimEndSeconds !== null ||
      input.embedMetadata ||
      input.embedThumbnail ||
      Boolean(input.subtitleLang);

    if (needsFfmpeg && !binaries.hasFfmpeg) {
      throw Object.assign(
        new Error(
          binaries.ffmpegUnavailableReason ||
            'FFmpeg is required for audio conversion, trimming, metadata, or subtitle embedding.',
        ),
        { statusCode: 503, code: 'FFMPEG_MISSING' },
      );
    }

    const jobId = crypto.randomUUID();
    const jobDir = await createJobDirectory(jobId);

    const job: InternalJob = {
      jobId,
      input,
      jobDir,
      status: 'queued',
      percent: 0,
      speed: '—',
      eta: '—',
      downloadedBytes: null,
      totalBytes: null,
      stage: 'Preparing download',
      filePath: null,
      filename: null,
      fileSize: null,
      error: null,
      errorCode: null,
      totalItems: input.playlistItems?.length,
      process: null,
      emitter: new EventEmitter(),
      cleanupTimer: null,
      createdAt: Date.now(),
    };

    this.jobs.set(jobId, job);
    this.scheduleCleanup(job);
    void this.executeJob(job, binaries.ytdlpPath, binaries.ffmpegPath, binaries.hasAria2c);

    return this.toSnapshot(job);
  }

  public pauseJob(jobId: string): JobProgressSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.status !== 'downloading' && job.status !== 'queued') {
      return this.toSnapshot(job);
    }

    if (job.process && job.process.pid) {
      if (process.platform !== 'win32') {
        try {
          process.kill(job.process.pid, 'SIGSTOP');
          job.status = 'paused';
          job.speed = '0 B/s';
          job.eta = 'Paused';
          job.stage = 'Paused';
          this.emit(job);
        } catch {
          // Process may have already exited
        }
      } else {
        // On Windows, stop child process and keep .part files for resume
        job.status = 'paused';
        job.speed = '0 B/s';
        job.eta = 'Paused';
        job.stage = 'Paused';
        job.process.kill('SIGTERM');
        job.process = null;
        this.emit(job);
      }
    }

    return this.toSnapshot(job);
  }

  public resumeJob(jobId: string): JobProgressSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (job.status !== 'paused') {
      return this.toSnapshot(job);
    }

    if (job.process && job.process.pid && process.platform !== 'win32') {
      try {
        process.kill(job.process.pid, 'SIGCONT');
        job.status = 'downloading';
        job.stage = 'Downloading';
        this.emit(job);
      } catch {
        // Fallback to restarting with --continue
        const binaries = detectBinaries();
        if (binaries.ytdlpPath) {
          void this.executeJob(job, binaries.ytdlpPath, binaries.ffmpegPath, binaries.hasAria2c);
        }
      }
    } else {
      const binaries = detectBinaries();
      if (binaries.ytdlpPath) {
        void this.executeJob(job, binaries.ytdlpPath, binaries.ffmpegPath, binaries.hasAria2c);
      }
    }

    return this.toSnapshot(job);
  }

  public async cancelJob(jobId: string): Promise<JobProgressSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job) return null;

    job.status = 'cancelled';
    job.stage = 'Cancelled';
    job.speed = '—';
    job.eta = '—';

    if (job.process && job.process.pid) {
      if (process.platform !== 'win32') {
        try {
          process.kill(job.process.pid, 'SIGCONT');
        } catch {
          // Ignore if not stopped
        }
      }
      try {
        job.process.kill('SIGTERM');
      } catch {
        // Ignore
      }
      const proc = job.process;
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }, 2000).unref();
      job.process = null;
    }

    this.emit(job);
    await removeJobDirectory(jobId);
    return this.toSnapshot(job);
  }

  private buildYtDlpArgs(
    job: InternalJob,
    ffmpegPath: string | null,
    hasAria2c: boolean,
  ): string[] {
    const { input, jobDir } = job;
    const isMultiPlaylist =
      (Array.isArray(input.playlistItems) && input.playlistItems.length > 1) || input.downloadAsZip;
    const isTrimming = input.trimStartSeconds !== null || input.trimEndSeconds !== null;

    const outputTemplate = isMultiPlaylist
      ? path.join(jobDir, '%(playlist_index,autonumber)02d - %(title).100B.%(ext)s')
      : path.join(jobDir, '%(title).120B.%(ext)s');

    const normalized = normalizeYtDlpTargetUrl(input.url);
    const isVimeo = Boolean(extractVimeoVideoInfo(input.url));

    const args: string[] = [
      '--no-config',
      '--no-exec',
      '--no-warnings',
      '--newline',
      '--continue',
      '--concurrent-fragments',
      '8',
      '--max-filesize',
      '4G',
      '--restrict-filenames',
      '--progress-template',
      `download:${PROGRESS_PREFIX}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s`,
      '-o',
      outputTemplate,
      ...getYtDlpExtraArgs(input.url),
      ...normalized.extraArgs,
    ];

    if (ffmpegPath) {
      args.push('--ffmpeg-location', path.dirname(ffmpegPath));
    }

    // Use aria2c for high-speed multi-connection fetching when available and compatible
    if (hasAria2c && !isTrimming && !isVimeo) {
      args.push('--downloader', 'aria2c', '--downloader-args', 'aria2c:-x 8 -s 8 -k 1M --summary-interval=1');
    }

    // Playlist handling
    if (Array.isArray(input.playlistItems) && input.playlistItems.length > 0) {
      args.push('--yes-playlist', '--playlist-items', input.playlistItems.join(','));
    } else if (input.downloadAsZip) {
      args.push('--yes-playlist', '--playlist-end', '50');
    } else {
      args.push('--no-playlist');
    }

    // Format selection
    if (input.mode === 'audio') {
      args.push(
        '-f',
        'bestaudio/best',
        '-x',
        '--audio-format',
        input.audioFormat,
      );
      if (input.audioFormat !== 'wav' && input.audioFormat !== 'flac') {
        args.push('--audio-quality', `${input.audioBitrate}K`);
      } else {
        args.push('--audio-quality', '0');
      }
    } else {
      // Video mode
      let selector: string;
      if (input.formatId && !input.formatId.includes('[')) {
        // Explicit format ID: pair with best compatible audio if FFmpeg is present
        if (ffmpegPath) {
          const audioFallback =
            input.container === 'webm'
              ? 'bestaudio[ext=webm]/bestaudio'
              : 'bestaudio[ext=m4a]/bestaudio';
          selector = `${input.formatId}+${audioFallback}/${input.formatId}/best`;
        } else {
          selector = `${input.formatId}/best`;
        }
      } else if (input.height) {
        if (ffmpegPath) {
          selector = `bestvideo[height<=${input.height}]+bestaudio/best[height<=${input.height}]/best`;
        } else {
          selector = `best[height<=${input.height}]/best`;
        }
      } else {
        selector = ffmpegPath ? 'bestvideo+bestaudio/best' : 'best';
      }

      args.push('-f', selector);
      if (ffmpegPath) {
        args.push('--merge-output-format', input.container);
      }
    }

    // Clip trimming
    if (isTrimming) {
      const startStr =
        input.trimStartSeconds !== null ? formatSecondsToTimestamp(input.trimStartSeconds) : '00:00:00';
      const endStr =
        input.trimEndSeconds !== null ? formatSecondsToTimestamp(input.trimEndSeconds) : 'inf';
      args.push('--download-sections', `*${startStr}-${endStr}`, '--force-keyframes-at-cuts');
    }

    // Subtitles (video mode)
    if (input.mode === 'video' && input.subtitleLang) {
      args.push(
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs',
        input.subtitleLang,
        '--embed-subs',
      );
    }

    // Metadata & Thumbnail embedding
    if (input.embedMetadata) {
      args.push('--embed-metadata');
    }
    if (input.embedThumbnail && input.audioFormat !== 'wav') {
      args.push('--embed-thumbnail');
    }

    args.push('--', normalized.targetUrl);
    return args;
  }

  private async executeJob(
    job: InternalJob,
    ytdlpPath: string,
    ffmpegPath: string | null,
    hasAria2c: boolean,
  ): Promise<void> {
    job.status = 'downloading';
    job.stage = 'Starting stream';
    job.error = null;
    job.errorCode = null;
    this.emit(job);

    const args = this.buildYtDlpArgs(job, ffmpegPath, hasAria2c);

    const child = spawn(ytdlpPath, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    job.process = child;

    const stderrLines: string[] = [];
    let stdoutBuffer = '';

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      // Track playlist progress e.g. "[download] Downloading item 2 of 5"
      const itemMatch = /Downloading item (\d+) of (\d+)/i.exec(trimmed);
      if (itemMatch) {
        job.currentItem = Number(itemMatch[1]);
        job.totalItems = Number(itemMatch[2]);
        job.stage = `Downloading item ${job.currentItem} of ${job.totalItems}`;
        this.emit(job);
        return;
      }

      if (trimmed.startsWith(PROGRESS_PREFIX)) {
        const parts = trimmed.slice(PROGRESS_PREFIX.length).split('|');
        const percentNum = parseFloat((parts[0] || '').replace('%', '').trim());
        const speedStr = (parts[1] || '').trim();
        const etaStr = (parts[2] || '').trim();
        const dlBytes = Number(parts[3]);
        const totalBytes = Number(parts[4]) || Number(parts[5]);

        if (Number.isFinite(percentNum)) {
          // If multi-item playlist, scale overall percentage across items
          if (job.totalItems && job.totalItems > 1 && job.currentItem) {
            const overall = ((job.currentItem - 1) * 100 + Math.min(100, percentNum)) / job.totalItems;
            job.percent = Math.min(99, Math.round(overall * 10) / 10);
          } else {
            job.percent = Math.min(99, Math.round(percentNum * 10) / 10);
          }
        }
        if (speedStr && speedStr !== 'NA' && speedStr !== 'Unknown B/s') {
          job.speed = speedStr;
        }
        if (etaStr && etaStr !== 'NA' && etaStr !== 'Unknown') {
          job.eta = etaStr;
        }
        if (Number.isFinite(dlBytes) && dlBytes > 0) {
          job.downloadedBytes = dlBytes;
        }
        if (Number.isFinite(totalBytes) && totalBytes > 0) {
          job.totalBytes = totalBytes;
        }
        job.status = 'downloading';
        job.stage =
          job.totalItems && job.totalItems > 1 && job.currentItem
            ? `Downloading item ${job.currentItem} of ${job.totalItems}`
            : 'Downloading';
        this.emit(job);
        return;
      }

      // Standard yt-dlp fallback progress line (e.g. when aria2c or post-processing runs)
      const fallbackPct = /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?([^\s]+)\s+at\s+([^\s]+)\s+ETA\s+([^\s]+)/i.exec(trimmed);
      if (fallbackPct) {
        const pct = parseFloat(fallbackPct[1]);
        if (Number.isFinite(pct)) {
          job.percent = Math.min(99, Math.round(pct * 10) / 10);
        }
        job.speed = fallbackPct[3];
        job.eta = fallbackPct[4];
        job.stage = 'Downloading';
        this.emit(job);
        return;
      }

      if (
        trimmed.startsWith('[Merger]') ||
        trimmed.startsWith('[ExtractAudio]') ||
        trimmed.startsWith('[EmbedSubtitle]') ||
        trimmed.startsWith('[Metadata]') ||
        trimmed.startsWith('[EmbedThumbnail]') ||
        trimmed.startsWith('[VideoRemuxer]')
      ) {
        job.status = 'processing';
        job.percent = Math.max(job.percent, 96);
        job.speed = '—';
        job.eta = 'Finishing';
        job.stage = trimmed.startsWith('[ExtractAudio]')
          ? 'Converting audio with FFmpeg'
          : trimmed.startsWith('[Merger]')
            ? 'Merging video & audio streams'
            : 'Finalizing media metadata';
        this.emit(job);
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrLines.push(text);
      for (const line of text.split(/\r?\n/)) {
        processLine(line);
      }
    });

    child.on('error', (err) => {
      if (job.status === 'cancelled' || job.status === 'paused') return;
      const classified = classifyMediaError(err.message);
      job.status = 'error';
      job.error = classified.message;
      job.errorCode = classified.code;
      job.stage = 'Failed';
      job.process = null;
      this.emit(job);
    });

    child.on('close', async (code) => {
      job.process = null;
      if (stdoutBuffer.trim()) {
        processLine(stdoutBuffer);
      }

      if (job.status === 'cancelled' || job.status === 'paused') {
        return;
      }

      if (code !== 0) {
        const classified = classifyMediaError(stderrLines.join('\n'));
        job.status = 'error';
        job.error = classified.message;
        job.errorCode = classified.code;
        job.stage = 'Failed';
        this.emit(job);
        return;
      }

      try {
        await this.finalizeOutputFile(job);
      } catch (err) {
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Failed to package downloaded file.';
        job.errorCode = 'FINALIZE_FAILED';
        job.stage = 'Failed';
        this.emit(job);
      }
    });
  }

  private async finalizeOutputFile(job: InternalJob): Promise<void> {
    const entries = await fsp.readdir(job.jobDir, { withFileTypes: true });
    const mediaFiles = entries
      .filter((e) => {
        if (!e.isFile()) return false;
        const lower = e.name.toLowerCase();
        // Exclude intermediate temp/part/subtitle/thumbnail sidecar files
        return (
          !lower.endsWith('.part') &&
          !lower.endsWith('.ytdl') &&
          !lower.endsWith('.temp') &&
          !lower.endsWith('.vtt') &&
          !lower.endsWith('.srt') &&
          !lower.endsWith('.webp') &&
          !lower.endsWith('.jpg') &&
          !lower.endsWith('.png')
        );
      })
      .map((e) => e.name);

    if (mediaFiles.length === 0) {
      throw new Error('Download finished, but no output media file was produced.');
    }

    if (mediaFiles.length > 1 || job.input.downloadAsZip) {
      job.status = 'processing';
      job.percent = 98;
      job.stage = `Creating ZIP archive (${mediaFiles.length} files)`;
      this.emit(job);

      const baseName = sanitizeDownloadFilename(job.input.title || 'grabit-playlist');
      const zipFilename = `${baseName}.zip`;
      const zipPath = resolveConfinedPath(job.jobId, zipFilename);

      await this.createZipArchive(job.jobDir, mediaFiles, zipPath);
      const stat = await fsp.stat(zipPath);

      job.filePath = zipPath;
      job.filename = zipFilename;
      job.fileSize = stat.size;
    } else {
      const targetName = mediaFiles[0];
      const fullPath = resolveConfinedPath(job.jobId, targetName);
      const stat = await fsp.stat(fullPath);

      job.filePath = fullPath;
      job.filename = sanitizeDownloadFilename(targetName);
      job.fileSize = stat.size;
    }

    job.status = 'completed';
    job.percent = 100;
    job.speed = '—';
    job.eta = 'Done';
    job.stage = 'Ready to save';
    this.scheduleCleanup(job);
    this.emit(job);
  }

  private createZipArchive(sourceDir: string, files: string[], zipPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      type ArchiverFactory = (
        format: 'zip',
        options?: { zlib?: { level?: number } },
      ) => archiverModule.Archiver;
      const mod = archiverModule as unknown as { default?: ArchiverFactory } & ArchiverFactory;
      const createArchiver: ArchiverFactory = typeof mod.default === 'function' ? mod.default : mod;
      const archive = createArchiver('zip', { zlib: { level: 5 } });

      output.on('close', () => resolve());
      output.on('error', (err: Error) => reject(err));
      archive.on('error', (err: Error) => reject(err));

      archive.pipe(output);
      for (const file of files) {
        const absFile = path.resolve(sourceDir, file);
        if (absFile.startsWith(path.resolve(sourceDir) + path.sep)) {
          archive.file(absFile, { name: file });
        }
      }
      void archive.finalize();
    });
  }

  private scheduleCleanup(job: InternalJob): void {
    if (job.cleanupTimer) {
      clearTimeout(job.cleanupTimer);
    }
    job.cleanupTimer = setTimeout(() => {
      void this.evictJob(job.jobId);
    }, TEMP_TTL_MS);
    job.cleanupTimer.unref();
  }

  private async evictJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    if (job.process && !job.process.killed) {
      try {
        job.process.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
    this.jobs.delete(jobId);
    await removeJobDirectory(jobId);
  }

  private emit(job: InternalJob): void {
    job.emitter.emit('progress', this.toSnapshot(job));
  }

  private toSnapshot(job: InternalJob): JobProgressSnapshot {
    return {
      jobId: job.jobId,
      status: job.status,
      percent: job.percent,
      speed: job.speed,
      eta: job.eta,
      downloadedBytes: job.downloadedBytes,
      totalBytes: job.totalBytes,
      stage: job.stage,
      filename: job.filename,
      fileSize: job.fileSize,
      error: job.error,
      errorCode: job.errorCode,
      currentItem: job.currentItem,
      totalItems: job.totalItems,
    };
  }
}

export const downloadManager = new DownloadManager();
