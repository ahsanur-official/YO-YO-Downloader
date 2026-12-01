import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  sanitizeDownloadFilename,
  validateMediaUrl,
  ValidationError,
} from '../server/utils/validation.ts';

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
    let currentUrl = await validateMediaUrl(reqUrl.searchParams.get('url'));
    const title = reqUrl.searchParams.get('title') || 'thumbnail';

    let upstream: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      const response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'YO-YO-Downloader/1.0' },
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

    if (!upstream || !upstream.ok) {
      sendJson(res, 502, { error: 'Could not download thumbnail image.', code: 'THUMBNAIL_FAILED' });
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      sendJson(res, 400, { error: 'Thumbnail URL did not return an image.', code: 'INVALID_THUMBNAIL' });
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.byteLength > 10 * 1024 * 1024) {
      sendJson(res, 413, { error: 'Thumbnail image is too large.', code: 'THUMBNAIL_TOO_LARGE' });
      return;
    }

    const ext = contentType.includes('png')
      ? '.png'
      : contentType.includes('webp')
        ? '.webp'
        : '.jpg';
    const safeName = `${sanitizeDownloadFilename(title)}-thumbnail${ext}`;

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.end(buffer);
  } catch (err: unknown) {
    if (err instanceof ValidationError) {
      sendJson(res, err.statusCode, { error: err.message, code: err.code });
      return;
    }
    sendJson(res, 500, { error: 'Could not fetch thumbnail.', code: 'THUMBNAIL_ERROR' });
  }
}
