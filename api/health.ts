import type { IncomingMessage, ServerResponse } from 'node:http';

function normalizeBackendUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/api\/?$/i, '').replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const backendUrl = normalizeBackendUrl(
    process.env.VITE_API_BASE_URL || process.env.BACKEND_API_URL,
  );
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      engine: 'serverless',
      backendUrl,
      capabilities: {
        hasYtdlp: false,
        hasFfmpeg: false,
        hasAria2c: false,
      },
    }),
  );
}
