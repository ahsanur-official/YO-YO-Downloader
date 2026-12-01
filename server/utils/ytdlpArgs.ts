import fs from 'node:fs';
import path from 'node:path';
import { getBaseTempDir } from './cleanup.ts';

let cachedCookiesFile: string | null = null;
let cachedSourceHash = '';

function resolveCookiesFile(): string | null {
  const explicitPath = process.env.YTDLP_COOKIES_PATH?.trim();
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }

  const rawOrB64 = (process.env.YTDLP_COOKIES || process.env.YTDLP_COOKIES_B64 || '').trim();
  if (!rawOrB64) {
    return null;
  }

  if (cachedCookiesFile && cachedSourceHash === rawOrB64 && fs.existsSync(cachedCookiesFile)) {
    return cachedCookiesFile;
  }

  try {
    const looksLikeNetscape =
      rawOrB64.includes('# Netscape') ||
      rawOrB64.includes('.youtube.com\t') ||
      rawOrB64.includes('\tTRUE\t') ||
      rawOrB64.includes('\tFALSE\t');

    const content = looksLikeNetscape
      ? rawOrB64
      : Buffer.from(rawOrB64, 'base64').toString('utf8');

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

export function getYtDlpExtraArgs(targetUrl: string): string[] {
  const args: string[] = [];
  const cookiesFile = resolveCookiesFile();

  if (isYouTubeUrl(targetUrl)) {
    args.push('--js-runtimes', 'node');
    // android_vr/ios clients ignore cookies; use web/tv when cookies are supplied
    args.push(
      '--extractor-args',
      cookiesFile ? 'youtube:player_client=web,tv' : 'youtube:player_client=android_vr,web',
    );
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
