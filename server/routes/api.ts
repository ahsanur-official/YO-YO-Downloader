import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { DownloadRequestPayload } from '../types.ts';
import { downloadManager } from '../services/downloadManager.ts';
import { fetchMediaInfo } from '../services/mediaInfo.ts';
import { detectBinaries, ensureBinariesReady } from '../utils/binaries.ts';
import { classifyMediaError } from '../utils/errors.ts';
import { getYtDlpExtraArgs, normalizeYtDlpTargetUrl } from '../utils/ytdlpArgs.ts';
import {
  parseTimeToSeconds,
  sanitizeDownloadFilename,
  validateAudioBitrate,
  validateAudioFormat,
  validateFormatId,
  validateMediaUrl,
  validateMode,
  validatePlaylistItems,
  validateSubtitleLang,
  validateUuid,
  validateVideoContainer,
  ValidationError,
} from '../utils/validation.ts';

export const apiRouter = express.Router();

const infoRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many URL lookups from this network. Please wait a few minutes and try again.',
    code: 'RATE_LIMITED',
  },
});

const downloadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many downloads started recently. Please wait a few minutes before starting more.',
    code: 'RATE_LIMITED',
  },
});

const generalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

apiRouter.use(generalRateLimiter);

function sendApiError(res: Response, err: unknown): void {
  if (err instanceof ValidationError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  if (err && typeof err === 'object' && 'statusCode' in err && 'message' in err) {
    const typed = err as { statusCode: number; message: string; code?: string };
    res.status(typed.statusCode).json({
      error: typed.message,
      code: typed.code || 'SERVER_ERROR',
    });
    return;
  }
  res.status(500).json({
    error: 'An unexpected server error occurred. Please try again.',
    code: 'INTERNAL_ERROR',
  });
}

apiRouter.get('/health', (_req: Request, res: Response) => {
  const binaries = detectBinaries();
  res.json({
    ok: true,
    capabilities: {
      hasYtdlp: binaries.hasYtdlp,
      hasFfmpeg: binaries.hasFfmpeg,
      hasAria2c: binaries.hasAria2c,
      ffmpegUnavailableReason: binaries.ffmpegUnavailableReason,
    },
  });
});

apiRouter.post('/info', infoRateLimiter, async (req: Request, res: Response) => {
  try {
    const validatedUrl = await validateMediaUrl(req.body?.url);
    const info = await fetchMediaInfo(validatedUrl);
    res.json(info);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/download', downloadRateLimiter, async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as DownloadRequestPayload;
    const validatedUrl = await validateMediaUrl(body.url);
    const mode = validateMode(body.mode);
    const formatId = validateFormatId(body.formatId);
    const container = validateVideoContainer(body.container);
    const audioFormat = validateAudioFormat(body.audioFormat);
    const audioBitrate = validateAudioBitrate(body.audioBitrate);
    const subtitleLang = validateSubtitleLang(body.subtitleLang);
    const playlistItems = validatePlaylistItems(body.playlistItems);

    const trimStartSeconds = parseTimeToSeconds(body.trimStart);
    const trimEndSeconds = parseTimeToSeconds(body.trimEnd);

    if (
      trimStartSeconds !== null &&
      trimEndSeconds !== null &&
      trimEndSeconds <= trimStartSeconds
    ) {
      throw new ValidationError('Trim end time must be greater than the start time.', 400, 'INVALID_TRIM');
    }

    const height =
      typeof body.height === 'number' && Number.isInteger(body.height) && body.height >= 144 && body.height <= 8640
        ? body.height
        : undefined;

    const snapshot = await downloadManager.startJob({
      url: validatedUrl,
      mode,
      formatId,
      height,
      container,
      qualityLabel: typeof body.qualityLabel === 'string' ? body.qualityLabel.slice(0, 32) : undefined,
      audioFormat,
      audioBitrate,
      subtitleLang,
      embedMetadata: Boolean(body.embedMetadata),
      embedThumbnail: Boolean(body.embedThumbnail),
      trimStartSeconds,
      trimEndSeconds,
      playlistItems,
      downloadAsZip: Boolean(body.downloadAsZip),
      title: typeof body.title === 'string' ? body.title.slice(0, 180) : undefined,
    });

    res.status(202).json(snapshot);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.get('/progress/:jobId', (req: Request, res: Response) => {
  try {
    const jobId = validateUuid(req.params.jobId);
    const initial = downloadManager.getSnapshot(jobId);

    if (!initial) {
      res.status(404).json({ error: 'Download job not found or expired.', code: 'JOB_NOT_FOUND' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    writeEvent(initial);

    if (initial.status === 'completed' || initial.status === 'error' || initial.status === 'cancelled') {
      res.end();
      return;
    }

    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 15000);

    const unsubscribe = downloadManager.subscribe(jobId, (snapshot) => {
      writeEvent(snapshot);
      if (snapshot.status === 'completed' || snapshot.status === 'error' || snapshot.status === 'cancelled') {
        clearInterval(heartbeat);
        unsubscribe?.();
        res.end();
      }
    });

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe?.();
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/download/:jobId/pause', (req: Request, res: Response) => {
  try {
    const jobId = validateUuid(req.params.jobId);
    const snapshot = downloadManager.pauseJob(jobId);
    if (!snapshot) {
      res.status(404).json({ error: 'Download job not found.', code: 'JOB_NOT_FOUND' });
      return;
    }
    res.json(snapshot);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/download/:jobId/resume', (req: Request, res: Response) => {
  try {
    const jobId = validateUuid(req.params.jobId);
    const snapshot = downloadManager.resumeJob(jobId);
    if (!snapshot) {
      res.status(404).json({ error: 'Download job not found.', code: 'JOB_NOT_FOUND' });
      return;
    }
    res.json(snapshot);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/download/:jobId/cancel', async (req: Request, res: Response) => {
  try {
    const jobId = validateUuid(req.params.jobId);
    const snapshot = await downloadManager.cancelJob(jobId);
    if (!snapshot) {
      res.status(404).json({ error: 'Download job not found.', code: 'JOB_NOT_FOUND' });
      return;
    }
    res.json(snapshot);
  } catch (err) {
    sendApiError(res, err);
  }
});

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.zip': 'application/zip',
};

apiRouter.get('/file/:jobId', (req: Request, res: Response) => {
  try {
    const jobId = validateUuid(req.params.jobId);
    const fileInfo = downloadManager.getJobFile(jobId);

    if (!fileInfo || !fs.existsSync(fileInfo.filePath)) {
      res.status(404).json({
        error: 'This file has expired or is no longer available. Start a fresh download.',
        code: 'FILE_NOT_FOUND',
      });
      return;
    }

    const stat = fs.statSync(fileInfo.filePath);
    const ext = path.extname(fileInfo.filename).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const safeAscii = sanitizeDownloadFilename(fileInfo.filename).replace(/[^\x20-\x7E]/g, '_');
    const encodedUtf8 = encodeURIComponent(fileInfo.filename);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
    );
    res.setHeader('Cache-Control', 'no-store');

    const stream = fs.createReadStream(fileInfo.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed while streaming file.', code: 'STREAM_ERROR' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.get('/thumbnail', async (req: Request, res: Response) => {
  try {
    let currentUrl = await validateMediaUrl(req.query.url);
    const title = typeof req.query.title === 'string' ? req.query.title : 'thumbnail';

    let upstream: globalThis.Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      const response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'GrabIt/1.0',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = await validateMediaUrl(resolved);
        continue;
      }

      upstream = response;
      break;
    }

    if (!upstream || !upstream.ok) {
      res.status(502).json({ error: 'Could not download thumbnail image.', code: 'THUMBNAIL_FAILED' });
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      res.status(400).json({ error: 'Thumbnail URL did not return an image.', code: 'INVALID_THUMBNAIL' });
      return;
    }

    const arrayBuffer = await upstream.arrayBuffer();
    if (arrayBuffer.byteLength > 10 * 1024 * 1024) {
      res.status(413).json({ error: 'Thumbnail image is too large.', code: 'THUMBNAIL_TOO_LARGE' });
      return;
    }

    const ext = contentType.includes('png')
      ? '.png'
      : contentType.includes('webp')
        ? '.webp'
        : '.jpg';
    const safeName = `${sanitizeDownloadFilename(title)}-thumbnail${ext}`;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(Buffer.from(arrayBuffer));
  } catch (err) {
    sendApiError(res, err);
  }
});

const ALLOWED_STREAM_EXTS = new Set(['mp4', 'webm', 'mkv', 'mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg']);

function isValidMediaMime(ct: string): boolean {
  const lower = ct.toLowerCase();
  if (lower.includes('text/html') || lower.includes('application/json') || lower.includes('text/plain')) {
    return false;
  }
  return (
    lower.startsWith('video/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('application/octet-stream') ||
    lower.startsWith('binary/octet-stream') ||
    lower.startsWith('application/mp4') ||
    lower === ''
  );
}

async function fetchDirectMediaUpstream(targetUrl: string): Promise<globalThis.Response | null> {
  let currentUrl = await validateMediaUrl(targetUrl);
  for (let hop = 0; hop < 5; hop += 1) {
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    try {
      const h = new URL(currentUrl).hostname.toLowerCase();
      if (h.includes('vimeo.com') || h.includes('vimeocdn.com')) {
        headers.Referer = 'https://vimeo.com/';
      }
    } catch {
      // Ignore
    }

    const response = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(25000),
      headers,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return null;
      currentUrl = await validateMediaUrl(new URL(location, currentUrl).toString());
      continue;
    }

    return response;
  }
  return null;
}

function resolveDirectUrlViaYtDlp(ytdlpPath: string, sourceUrl: string): Promise<string | null> {
  const normalized = normalizeYtDlpTargetUrl(sourceUrl);
  return new Promise((resolve) => {
    execFile(
      ytdlpPath,
      [
        '--no-config',
        '--no-exec',
        '--no-warnings',
        '--no-playlist',
        '-f',
        'best[ext=mp4][protocol^=http]/best[protocol^=http]',
        '-g',
        ...getYtDlpExtraArgs(sourceUrl),
        ...normalized.extraArgs,
        '--',
        normalized.targetUrl,
      ],
      { timeout: 20000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const firstLine = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => /^https?:\/\//i.test(l) && !/\.m3u8(\?|$)/i.test(l) && !/\/drm\//i.test(l));
        resolve(firstLine || null);
      },
    );
  });
}

function sendAttachmentHeaders(
  res: Response,
  contentType: string,
  filename: string,
  contentLength?: string | null,
): void {
  const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_');
  const encodedUtf8 = encodeURIComponent(filename);
  res.setHeader('Content-Type', contentType || 'application/octet-stream');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
  );
  res.setHeader('Cache-Control', 'no-store');
}

apiRouter.get('/stream', async (req: Request, res: Response) => {
  try {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : 'yoyo-download';
    const rawExt = (typeof req.query.ext === 'string' ? req.query.ext : 'mp4').toLowerCase().replace(/^\./, '');
    const ext = ALLOWED_STREAM_EXTS.has(rawExt) ? rawExt : 'mp4';
    const baseName = sanitizeDownloadFilename(rawTitle);
    const filename = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;

    const initialUrl = await validateMediaUrl(req.query.url);
    const upstream = await fetchDirectMediaUpstream(initialUrl);

    if (upstream && upstream.ok && upstream.body) {
      const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      if (isValidMediaMime(contentType)) {
        sendAttachmentHeaders(res, contentType, filename, upstream.headers.get('content-length'));
        const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
        nodeStream.on('error', () => {
          if (!res.headersSent) {
            res.status(500).json({ error: 'Failed while streaming media.', code: 'STREAM_ERROR' });
          } else {
            res.end();
          }
        });
        nodeStream.pipe(res);
        return;
      }
      // Cancel non-media body (e.g. HTML player page) before falling back to yt-dlp
      await upstream.body.cancel().catch(() => {});
    }

    // Fallback: use yt-dlp to resolve a direct progressive MP4 URL first, then stream yt-dlp stdout
    let bins = detectBinaries();
    if (!bins.ytdlpPath) {
      bins = await ensureBinariesReady();
    }
    if (!bins.ytdlpPath) {
      res.status(400).json({
        error: 'Source did not return a downloadable media stream.',
        code: 'INVALID_MEDIA_STREAM',
      });
      return;
    }

    const directResolved = await resolveDirectUrlViaYtDlp(bins.ytdlpPath, initialUrl);
    if (directResolved) {
      const resolvedUpstream = await fetchDirectMediaUpstream(directResolved);
      if (resolvedUpstream && resolvedUpstream.ok && resolvedUpstream.body) {
        const resolvedCt = (resolvedUpstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
        if (isValidMediaMime(resolvedCt)) {
          sendAttachmentHeaders(res, resolvedCt, filename, resolvedUpstream.headers.get('content-length'));
          const nodeStream = Readable.fromWeb(resolvedUpstream.body as unknown as NodeWebReadableStream);
          nodeStream.on('error', () => {
            if (!res.headersSent) {
              res.status(500).json({ error: 'Failed while streaming media.', code: 'STREAM_ERROR' });
            } else {
              res.end();
            }
          });
          nodeStream.pipe(res);
          return;
        }
        await resolvedUpstream.body.cancel().catch(() => {});
      }
    }

    // Final fallback: stream yt-dlp output directly, buffering first chunk before sending 200 headers
    const normalized = normalizeYtDlpTargetUrl(initialUrl);
    const args = [
      '--no-config',
      '--no-exec',
      '--no-warnings',
      '--no-playlist',
      '-f',
      ext === 'mp3' || ext === 'm4a' ? 'bestaudio/best' : 'best[ext=mp4]/best',
      '-o',
      '-',
      ...getYtDlpExtraArgs(initialUrl),
      ...normalized.extraArgs,
    ];
    if (bins.ffmpegPath) {
      args.push('--ffmpeg-location', path.dirname(bins.ffmpegPath));
    }
    args.push('--', normalized.targetUrl);

    const child = spawn(bins.ytdlpPath, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stderrChunks: Buffer[] = [];
    let headersDispatched = false;

    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (!headersDispatched) {
        // Ensure we never send an HTML or JSON error payload as a media stream
        const head = chunk.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
        if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{"error"')) {
          child.kill('SIGTERM');
          if (!res.headersSent) {
            res.status(400).json({
              error: 'Source returned a webpage instead of a downloadable media stream.',
              code: 'INVALID_MEDIA_STREAM',
            });
          }
          return;
        }
        headersDispatched = true;
        sendAttachmentHeaders(res, MIME_BY_EXT[`.${ext}`] || 'video/mp4', filename);
      }
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.on('error', (err) => {
      if (!res.headersSent) {
        res.status(502).json({
          error: `Could not launch media downloader: ${err.message}`,
          code: 'STREAM_FAILED',
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    child.on('close', (code) => {
      if (!headersDispatched) {
        const stderrText = Buffer.concat(stderrChunks).toString('utf8');
        const classified = classifyMediaError(stderrText);
        if (!res.headersSent) {
          res.status(classified.statusCode).json({
            error: classified.message,
            code: classified.code,
          });
        }
      } else if (!res.writableEnded) {
        res.end();
      }
      if (code !== 0 && headersDispatched && !res.writableEnded) {
        res.end();
      }
    });

    req.on('close', () => {
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    });
  } catch (err) {
    sendApiError(res, err);
  }
});
