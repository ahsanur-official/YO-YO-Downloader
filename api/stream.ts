import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  sanitizeDownloadFilename,
  validateMediaUrl,
  ValidationError,
} from '../server/utils/validation.ts';

const ALLOWED_EXTS = new Set(['mp4', 'webm', 'mkv', 'mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg']);

function isAllowedMediaContentType(ct: string): boolean {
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

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }

  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const rawTarget = reqUrl.searchParams.get('url');
    const rawTitle = reqUrl.searchParams.get('title') || 'yoyo-download';
    const rawExt = (reqUrl.searchParams.get('ext') || 'mp4').toLowerCase().replace(/^\./, '');
    const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : 'mp4';

    let currentUrl = await validateMediaUrl(rawTarget);
    let upstream: Response | null = null;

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
        if (!location) break;
        currentUrl = await validateMediaUrl(new URL(location, currentUrl).toString());
        continue;
      }

      upstream = response;
      break;
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      sendJson(res, 502, {
        error: 'Could not stream the media file from the source server.',
        code: 'STREAM_FAILED',
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (!isAllowedMediaContentType(contentType)) {
      sendJson(res, 400, {
        error: 'The resolved link did not return a downloadable video or audio stream.',
        code: 'INVALID_MEDIA_STREAM',
      });
      return;
    }

    const baseName = sanitizeDownloadFilename(rawTitle);
    const filename = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;
    const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_');
    const encodedUtf8 = encodeURIComponent(filename);

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
    );
    res.setHeader('Cache-Control', 'no-store');

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err: unknown) {
    if (err instanceof ValidationError) {
      sendJson(res, err.statusCode, { error: err.message, code: err.code });
      return;
    }
    sendJson(res, 500, {
      error: 'Failed while streaming media file.',
      code: 'STREAM_ERROR',
    });
  }
}
