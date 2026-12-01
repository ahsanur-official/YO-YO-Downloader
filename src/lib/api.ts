import type { DownloadRequest, JobProgress, MediaInfo } from '../types/media';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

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
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new ApiError(
        'Backend API is not connected on this static host yet. Set VITE_API_BASE_URL in Vercel Environment Variables to your Docker backend URL (Railway, Render, or VPS).',
        'BACKEND_NOT_CONNECTED',
        res.status,
      );
    }
    throw new ApiError(
      `Unexpected server response (HTTP ${res.status}). Verify your backend service is running.`,
      'INVALID_RESPONSE',
      res.status,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed with status ${res.status}.`,
      data.code || 'REQUEST_FAILED',
      res.status,
    );
  }
  return data as T;
}

export async function fetchMediaInfoApi(url: string, signal?: AbortSignal): Promise<MediaInfo> {
  try {
    const res = await fetch(`${API_BASE}/api/info`, {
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
      'Unable to reach the GrabIt server. Check your internet connection and verify the backend is running.',
      'NETWORK_ERROR',
      0,
    );
  }
}

export async function startDownloadApi(payload: DownloadRequest): Promise<JobProgress> {
  try {
    const res = await fetch(`${API_BASE}/api/download`, {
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
  const res = await fetch(`${API_BASE}/api/download/${encodeURIComponent(jobId)}/${action}`, {
    method: 'POST',
  });
  return parseJsonResponse<JobProgress>(res);
}

export function getProgressStreamUrl(jobId: string): string {
  return `${API_BASE}/api/progress/${encodeURIComponent(jobId)}`;
}

export function getFileDownloadUrl(jobId: string): string {
  return `${API_BASE}/api/file/${encodeURIComponent(jobId)}`;
}

export function getThumbnailDownloadUrl(url: string, title: string): string {
  const params = new URLSearchParams({ url, title });
  return `${API_BASE}/api/thumbnail?${params.toString()}`;
}

export function getDirectStreamUrl(url: string, title: string, ext: string): string {
  const params = new URLSearchParams({ url, title, ext });
  return `${API_BASE}/api/stream?${params.toString()}`;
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
