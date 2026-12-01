import type { IncomingMessage, ServerResponse } from 'node:http';
import { extractMediaServerless } from '../server/services/serverlessExtractor.ts';
import { validateMediaUrl, ValidationError } from '../server/utils/validation.ts';

type VercelReq = IncomingMessage & { body?: unknown };

async function readJsonBody(req: VercelReq): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 64 * 1024) {
      throw new ValidationError('Request body is too large.', 413, 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req: VercelReq, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed. Use POST.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const validatedUrl = await validateMediaUrl(body?.url);
    const info = await extractMediaServerless(validatedUrl);
    sendJson(res, 200, info);
  } catch (err: unknown) {
    if (err instanceof ValidationError) {
      sendJson(res, err.statusCode, { error: err.message, code: err.code });
      return;
    }
    if (err && typeof err === 'object' && 'statusCode' in err && 'message' in err) {
      const typed = err as { statusCode: number; message: string; code?: string };
      sendJson(res, typed.statusCode, {
        error: typed.message,
        code: typed.code || 'EXTRACTION_FAILED',
      });
      return;
    }
    sendJson(res, 500, {
      error: 'Could not process this link right now. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  }
}
