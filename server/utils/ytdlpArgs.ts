import fs from 'node:fs';
import path from 'node:path';
import { getBaseTempDir } from './cleanup.ts';

let cachedCookiesFile: string | null = null;
let cachedSourceHash = '';

function convertCookieHeaderToNetscape(header: string): string {
  const cleaned = header.replace(/^cookie:\s*/i, '').trim();
  const pairs = cleaned
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p.includes('='));
  if (pairs.length === 0) return '';

  const expiry = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365;
  const lines = ['# Netscape HTTP Cookie File'];
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name || !value) continue;
    lines.push(`.youtube.com\tTRUE\t/\tTRUE\t${expiry}\t${name}\t${value}`);
  }
  return lines.length > 1 ? `${lines.join('\n')}\n` : '';
}

function normalizeCookiesContent(rawInput: string): string {
  // Handle single-line env vars where newlines or tabs were escaped as \n / \t
  const unescaped =
    !rawInput.includes('\n') && (rawInput.includes('\\n') || rawInput.includes('\\t'))
      ? rawInput.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\t/g, '\t')
      : rawInput;

  const looksLikeNetscape =
    unescaped.includes('# Netscape') ||
    unescaped.includes('.youtube.com\t') ||
    unescaped.includes('\tTRUE\t') ||
    unescaped.includes('\tFALSE\t');

  if (looksLikeNetscape) {
    return unescaped;
  }

  // Raw browser Cookie header (e.g. "SID=...; HSID=...; SAPISID=...")
  if (unescaped.includes('=') && unescaped.includes(';') && !/^[A-Za-z0-9+/=\s]+$/.test(unescaped)) {
    return convertCookieHeaderToNetscape(unescaped);
  }

  // Try Base64 decoding
  try {
    const decoded = Buffer.from(unescaped.replace(/\s+/g, ''), 'base64').toString('utf8');
    if (
      decoded.includes('# Netscape') ||
      decoded.includes('.youtube.com\t') ||
      decoded.includes('\tTRUE\t') ||
      decoded.includes('\tFALSE\t')
    ) {
      return decoded;
    }
    if (decoded.includes('=') && decoded.includes(';')) {
      return convertCookieHeaderToNetscape(decoded);
    }
  } catch {
    // Ignore invalid base64
  }

  return '';
}

function resolveCookiesFile(): string | null {
  const explicitPath = process.env.YTDLP_COOKIES_PATH?.trim();
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }

  const rawOrB64 = (
    process.env.YTDLP_COOKIES ||
    process.env.YTDLP_COOKIES_B64 ||
    process.env.YOUTUBE_COOKIE ||
    ''
  ).trim();
  if (!rawOrB64) {
    return null;
  }

  if (cachedCookiesFile && cachedSourceHash === rawOrB64 && fs.existsSync(cachedCookiesFile)) {
    return cachedCookiesFile;
  }

  try {
    const content = normalizeCookiesContent(rawOrB64);
    if (content.trim().length > 0) {
      const target = path.join(getBaseTempDir(), '.yt-cookies.txt');
      fs.writeFileSync(target, content, { encoding: 'utf8', mode: 0o600 });
      cachedCookiesFile = target;
      cachedSourceHash = rawOrB64;
      return target;
    }
  } catch {
    // Ignore malformed cookie secret
  }

  return null;
}

function isYouTubeUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com');
  } catch {
    return false;
  }
}

export function extractVimeoVideoInfo(url: string): { id: string; hash: string | null } | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'vimeo.com' && !host.endsWith('.vimeo.com')) {
      return null;
    }
    const hashParam = parsed.searchParams.get('h');
    const pathMatch = /\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/|ondemand\/[^/]+\/)?(\d+)(?:\/([a-f0-9]+))?/i.exec(
      parsed.pathname,
    );
    if (!pathMatch) return null;
    return {
      id: pathMatch[1],
      hash: hashParam || pathMatch[2] || null,
    };
  } catch {
    return null;
  }
}

export function normalizeYtDlpTargetUrl(url: string): { targetUrl: string; extraArgs: string[] } {
  const vimeo = extractVimeoVideoInfo(url);
  if (vimeo) {
    const playerUrl = vimeo.hash
      ? `https://player.vimeo.com/video/${vimeo.id}?h=${encodeURIComponent(vimeo.hash)}`
      : `https://player.vimeo.com/video/${vimeo.id}`;
    return {
      targetUrl: playerUrl,
      extraArgs: ['--referer', 'https://vimeo.com/'],
    };
  }
  return { targetUrl: url, extraArgs: [] };
}

export function getYtDlpExtraArgs(targetUrl: string): string[] {
  const args: string[] = ['--retries', '1', '--extractor-retries', '1'];
  const cookiesFile = resolveCookiesFile();

  if (isYouTubeUrl(targetUrl)) {
    if (cookiesFile) {
      args.push('--js-runtimes', 'node');
      args.push('--extractor-args', 'youtube:player_client=tv,web');
    } else {
      // Avoid slow JS challenge solving on low-CPU containers when unauthenticated
      args.push('--extractor-args', 'youtube:player_client=android_vr');
    }
  }

  if (cookiesFile) {
    args.push('--cookies', cookiesFile);
  }

  const proxy = process.env.YTDLP_PROXY?.trim();
  if (proxy && /^(https?|socks5h?):\/\//i.test(proxy)) {
    args.push('--proxy', proxy);
  }

  return args;
}
