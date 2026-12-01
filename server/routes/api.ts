import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { DownloadRequestPayload } from '../types.ts';
import { downloadManager } from '../services/downloadManager.ts';
import { fetchMediaInfo } from '../services/mediaInfo.ts';
import { detectBinaries } from '../utils/binaries.ts';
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

apiRouter.get('/stream', async (req: Request, res: Response) => {
  try {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : 'yoyo-download';
    const rawExt = (typeof req.query.ext === 'string' ? req.query.ext : 'mp4').toLowerCase().replace(/^\./, '');
    const ext = ALLOWED_STREAM_EXTS.has(rawExt) ? rawExt : 'mp4';

    let currentUrl = await validateMediaUrl(req.query.url);
    let upstream: globalThis.Response | null = null;

    for (let hop = 0; hop < 5; hop += 1) {
      const response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(25000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        currentUrl = await validateMediaUrl(new URL(location, currentUrl).toString());
        continue;
      }

      upstream = response;
      break;
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'Could not stream the media file.', code: 'STREAM_FAILED' });
      return;
    }

    const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
    const validType =
      contentType.startsWith('video/') ||
      contentType.startsWith('audio/') ||
      contentType.startsWith('application/octet-stream') ||
      contentType.startsWith('binary/octet-stream') ||
      contentType.startsWith('application/mp4') ||
      contentType === '';

    if (!validType) {
      res.status(400).json({ error: 'Source did not return a downloadable media stream.', code: 'INVALID_MEDIA_STREAM' });
      return;
    }

    const baseName = sanitizeDownloadFilename(rawTitle);
    const filename = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;
    const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_');
    const encodedUtf8 = encodeURIComponent(filename);

    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
    );
    res.setHeader('Cache-Control', 'no-store');

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed while streaming media.', code: 'STREAM_ERROR' });
      } else {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    sendApiError(res, err);
  }
});
