import dns from 'node:dns/promises';
import net from 'node:net';
import type { AudioBitrate, AudioFormat, DownloadMode, VideoContainer } from '../types.ts';

const DRM_BLOCKED_DOMAINS = [
  'netflix.com',
  'disneyplus.com',
  'spotify.com',
  'hulu.com',
  'max.com',
  'hbomax.com',
  'primevideo.com',
  'peacocktv.com',
  'paramountplus.com',
  'tv.apple.com',
  'music.apple.com',
  'tidal.com',
  'deezer.com',
  'discoveryplus.com',
  'espnplus.com',
  'starz.com',
  'showtime.com',
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
]);

export class ValidationError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = 'INVALID_INPUT') {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isPrivateIpv4(mappedV4);
    }
  }
  // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast
  if (/^(fc|fd|fe[89ab]|ff)/i.test(normalized)) return true;
  return false;
}

function isDisallowedIp(ip: string): boolean {
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) return isPrivateIpv4(ip);
  if (ipVersion === 6) return isPrivateIpv6(ip);
  return true;
}

function matchesDomain(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
}

export function checkDrmDomain(hostname: string): boolean {
  return DRM_BLOCKED_DOMAINS.some((domain) => matchesDomain(hostname, domain));
}

export async function validateMediaUrl(rawUrl: unknown): Promise<string> {
  if (typeof rawUrl !== 'string') {
    throw new ValidationError('Please enter a valid video or audio URL.', 400, 'INVALID_URL');
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new ValidationError('Please enter a valid URL (up to 2,048 characters).', 400, 'INVALID_URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError(
      'That does not look like a valid URL. Make sure it starts with https:// or http://.',
      400,
      'INVALID_URL',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http:// and https:// URLs are supported.', 400, 'INVALID_URL');
  }

  if (parsed.username || parsed.password) {
    throw new ValidationError('URLs with embedded credentials are not allowed.', 400, 'INVALID_URL');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new ValidationError('Local or internal network addresses cannot be accessed.', 400, 'BLOCKED_HOST');
  }

  if (checkDrmDomain(hostname)) {
    throw new ValidationError(
      'This content is protected and cannot be downloaded.',
      403,
      'DRM_PROTECTED',
    );
  }

  if (net.isIP(hostname)) {
    if (isDisallowedIp(hostname)) {
      throw new ValidationError('Private or reserved IP addresses are not allowed.', 400, 'BLOCKED_HOST');
    }
    return parsed.toString();
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      throw new ValidationError(
        'Could not resolve that domain. Please check the URL or your internet connection.',
        400,
        'NETWORK_ERROR',
      );
    }
    for (const record of records) {
      if (isDisallowedIp(record.address)) {
        throw new ValidationError('Local or private network addresses cannot be accessed.', 400, 'BLOCKED_HOST');
      }
    }
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError(
      'Could not reach that site. Check the URL spelling and your internet connection.',
      502,
      'NETWORK_ERROR',
    );
  }

  return parsed.toString();
}

export function validateUuid(id: unknown): string {
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    throw new ValidationError('Invalid job identifier.', 400, 'INVALID_JOB_ID');
  }
  return id;
}

export function validateMode(mode: unknown): DownloadMode {
  if (mode === 'video' || mode === 'audio') return mode;
  throw new ValidationError('Download mode must be either "video" or "audio".', 400, 'INVALID_MODE');
}

export function validateVideoContainer(container: unknown): VideoContainer {
  if (container === 'mp4' || container === 'webm' || container === 'mkv') {
    return container;
  }
  return 'mp4';
}

export function validateAudioFormat(format: unknown): AudioFormat {
  if (
    format === 'mp3' ||
    format === 'm4a' ||
    format === 'wav' ||
    format === 'flac' ||
    format === 'opus'
  ) {
    return format;
  }
  return 'mp3';
}

export function validateAudioBitrate(bitrate: unknown): AudioBitrate {
  const str = String(bitrate ?? '192');
  if (str === '64' || str === '128' || str === '192' || str === '256' || str === '320') {
    return str;
  }
  return '192';
}

export function validateFormatId(formatId: unknown): string | undefined {
  if (formatId === undefined || formatId === null || formatId === '') return undefined;
  if (typeof formatId !== 'string' || !/^[a-zA-Z0-9._+-]{1,64}$/.test(formatId)) {
    throw new ValidationError('Invalid media format identifier.', 400, 'INVALID_FORMAT');
  }
  return formatId;
}

export function validateSubtitleLang(lang: unknown): string | undefined {
  if (lang === undefined || lang === null || lang === '' || lang === 'none') return undefined;
  if (typeof lang !== 'string' || !/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(lang)) {
    throw new ValidationError('Invalid subtitle language code.', 400, 'INVALID_SUBTITLE');
  }
  return lang;
}

export function parseTimeToSeconds(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  if (/^\d+(\.\d{1,2})?$/.test(raw)) {
    const secs = Number(raw);
    return Number.isFinite(secs) && secs >= 0 && secs <= 86400 ? Math.floor(secs) : null;
  }

  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!match) {
    throw new ValidationError(
      'Trim times must be in MM:SS or HH:MM:SS format (e.g. 00:30 or 01:15:00).',
      400,
      'INVALID_TRIM',
    );
  }

  if (match[3] !== undefined) {
    const h = Number(match[1]);
    const m = Number(match[2]);
    const s = Number(match[3]);
    if (m > 59 || s > 59) {
      throw new ValidationError('Minutes and seconds in trim times must be between 00 and 59.', 400, 'INVALID_TRIM');
    }
    return h * 3600 + m * 60 + s;
  }

  const m = Number(match[1]);
  const s = Number(match[2]);
  if (s > 59) {
    throw new ValidationError('Seconds in trim times must be between 00 and 59.', 400, 'INVALID_TRIM');
  }
  return m * 60 + s;
}

export function formatSecondsToTimestamp(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function validatePlaylistItems(items: unknown): number[] | undefined {
  if (items === undefined || items === null) return undefined;
  if (!Array.isArray(items)) {
    throw new ValidationError('Playlist selection must be a list of item numbers.', 400, 'INVALID_PLAYLIST');
  }
  const unique = new Set<number>();
  for (const item of items) {
    const num = Number(item);
    if (!Number.isInteger(num) || num < 1 || num > 500) {
      throw new ValidationError('Playlist item indexes must be whole numbers between 1 and 500.', 400, 'INVALID_PLAYLIST');
    }
    unique.add(num);
    if (unique.size > 50) {
      throw new ValidationError('You can download up to 50 playlist items per batch.', 400, 'PLAYLIST_LIMIT');
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n\t\0/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return cleaned || 'grabit-download';
}
