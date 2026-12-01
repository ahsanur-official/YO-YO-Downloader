import type { DownloadRequest, JobProgress, MediaInfo } from '../types/media';

function normalizeApiBase(raw: string | undefined | null): string {
  if (!raw) return '';
  let value = raw.trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(value);
    value = `${isLocal ? 'http' : 'https'}://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const cleaned = `${parsed.origin}${parsed.pathname}`
      .replace(/\/api\/?$/i, '')
      .replace(/\/+$/, '');
    if (typeof window !== 'undefined' && cleaned === window.location.origin) {
      return '';
    }
    return cleaned;
  } catch {
    return '';
  }
}

let resolvedApiBase = normalizeApiBase(import.meta.env.VITE_API_BASE_URL);
let healthCheckPromise: Promise<string> | null = null;

function extractReadableErrorText(rawText: string, status: number): string {
  const cleaned = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return `Unexpected server response (HTTP ${status}). Verify your backend service is running.`;
  }
  const snippet = cleaned.length > 220 ? `${cleaned.slice(0, 220)}…` : cleaned;
  return `Server error (HTTP ${status}): ${snippet}`;
}

async function ensureApiBase(): Promise<string> {
  if (resolvedApiBase) return resolvedApiBase;
  if (!healthCheckPromise) {
    healthCheckPromise = (async () => {
      try {
        const res = await fetch('/api/health', {
          cache: 'no-store',
          signal: AbortSignal.timeout(4000),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          const text = await res.text();
          if (text.trim()) {
            const data = JSON.parse(text) as {
              engine?: string;
              backendUrl?: string | null;
            };
            if (data.engine === 'serverless' && data.backendUrl) {
              const discovered = normalizeApiBase(data.backendUrl);
              if (discovered) {
                resolvedApiBase = discovered;
              }
            }
          }
        }
      } catch {
        // Ignore health discovery errors; fall back to same-origin
      }
      return resolvedApiBase;
    })();
  }
  return healthCheckPromise;
}

function getApiBase(): string {
  return resolvedApiBase;
}

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(message: string, code = 'API_ERROR', status = 500) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text().catch(() => '');

  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new ApiError(
        'Backend API is not connected on this static host yet. Set VITE_API_BASE_URL in Vercel Environment Variables to your Docker backend URL (Railway, Render, or VPS).',
        'BACKEND_NOT_CONNECTED',
        res.status,
      );
    }
    throw new ApiError(extractReadableErrorText(rawText, res.status), 'INVALID_RESPONSE', res.status);
  }

  let data: Record<string, unknown> = {};
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ApiError(extractReadableErrorText(rawText, res.status), 'INVALID_JSON', res.status);
    }
  }

  if (!res.ok) {
    throw new ApiError(
      (typeof data.error === 'string' && data.error) || `Request failed with status ${res.status}.`,
      (typeof data.code === 'string' && data.code) || 'REQUEST_FAILED',
      res.status,
    );
  }
  return data as T;
}

export async function fetchMediaInfoApi(url: string, signal?: AbortSignal): Promise<MediaInfo> {
  const base = await ensureApiBase();
  try {
    const res = await fetch(`${base}/api/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal,
    });
    return await parseJsonResponse<MediaInfo>(res);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(
      base
        ? 'Unable to reach your backend server. If Render free tier is waking up from sleep, wait 30 seconds and try again.'
        : 'Unable to reach the YO YO Downloader server. Check your internet connection and verify the backend is running.',
      'NETWORK_ERROR',
      0,
    );
  }
}

export async function startDownloadApi(payload: DownloadRequest): Promise<JobProgress> {
  const base = await ensureApiBase();
  try {
    const res = await fetch(`${base}/api/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await parseJsonResponse<JobProgress>(res);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      'Could not start the download. Check your connection and try again.',
      'NETWORK_ERROR',
      0,
    );
  }
}

export async function controlDownloadApi(
  jobId: string,
  action: 'pause' | 'resume' | 'cancel',
): Promise<JobProgress> {
  const base = await ensureApiBase();
  const res = await fetch(`${base}/api/download/${encodeURIComponent(jobId)}/${action}`, {
    method: 'POST',
  });
  return parseJsonResponse<JobProgress>(res);
}

export function getProgressStreamUrl(jobId: string): string {
  return `${getApiBase()}/api/progress/${encodeURIComponent(jobId)}`;
}

export function getFileDownloadUrl(jobId: string): string {
  return `${getApiBase()}/api/file/${encodeURIComponent(jobId)}`;
}

export function getThumbnailDownloadUrl(url: string, title: string): string {
  const params = new URLSearchParams({ url, title });
  return `${getApiBase()}/api/thumbnail?${params.toString()}`;
}

export function getDirectStreamUrl(url: string, title: string, ext: string): string {
  const params = new URLSearchParams({ url, title, ext });
  return `${getApiBase()}/api/stream?${params.toString()}`;
}

export function triggerBrowserDownload(url: string, filename?: string): void {
  const link = document.createElement('a');
  link.href = url;
  if (filename) {
    link.download = filename;
  }
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
