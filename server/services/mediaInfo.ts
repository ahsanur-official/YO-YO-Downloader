import { spawn } from 'node:child_process';
import type {
  AudioBitrate,
  AudioFormat,
  AudioFormatOption,
  MediaInfoResponse,
  PlaylistEntry,
  SubtitleOption,
  VideoContainer,
  VideoFormatOption,
} from '../types.ts';
import { detectBinaries, ensureBinariesReady } from '../utils/binaries.ts';
import { classifyMediaError } from '../utils/errors.ts';
import { getYtDlpExtraArgs, normalizeYtDlpTargetUrl } from '../utils/ytdlpArgs.ts';
import { extractMediaServerless } from './serverlessExtractor.ts';

interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  url?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  tbr?: number | null;
  abr?: number | null;
  vbr?: number | null;
  has_drm?: boolean | string | null;
  protocol?: string;
}

function isDrmFormat(f: RawYtDlpFormat): boolean {
  if (f.has_drm) return true;
  if (typeof f.url === 'string' && /\/(?:playlist\/drm|drm\/(?:cbcs|cenc|fairplay|widevine))\b/i.test(f.url)) {
    return true;
  }
  return false;
}

interface RawYtDlpEntry {
  id?: string;
  title?: string;
  duration?: number | null;
  thumbnail?: string | null;
  thumbnails?: Array<{ url?: string; width?: number }>;
  url?: string;
  webpage_url?: string;
  playlist_index?: number;
}

interface RawYtDlpInfo {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  extractor_key?: string;
  extractor?: string;
  webpage_url?: string;
  duration?: number | null;
  thumbnail?: string | null;
  thumbnails?: Array<{ url?: string; width?: number }>;
  view_count?: number | null;
  upload_date?: string | null;
  _type?: string;
  has_drm?: boolean | string | null;
  entries?: RawYtDlpEntry[];
  formats?: RawYtDlpFormat[];
  subtitles?: Record<string, Array<{ name?: string; ext?: string }>>;
  automatic_captions?: Record<string, Array<{ name?: string; ext?: string }>>;
}

const TARGET_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160, 4320];

function labelForHeight(height: number): string {
  if (height >= 4320) return '8K';
  if (height >= 2160) return '4K';
  if (height >= 1440) return '1440p (2K)';
  return `${height}p`;
}

function bucketHeight(height: number): number {
  let closest = TARGET_HEIGHTS[0];
  let bestDiff = Math.abs(height - closest);
  for (const h of TARGET_HEIGHTS) {
    const diff = Math.abs(height - h);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = h;
    }
  }
  // Only bucket if reasonably close (handles e.g. 1088 -> 1080 or 718 -> 720)
  return bestDiff <= closest * 0.12 ? closest : height;
}

function estimateSize(fmt: RawYtDlpFormat, duration: number | null): number | null {
  if (typeof fmt.filesize === 'number' && fmt.filesize > 0) return fmt.filesize;
  if (typeof fmt.filesize_approx === 'number' && fmt.filesize_approx > 0) return fmt.filesize_approx;
  const bitrateKbps = fmt.tbr || fmt.vbr || fmt.abr;
  if (bitrateKbps && duration && duration > 0) {
    return Math.round((bitrateKbps * 1000 * duration) / 8);
  }
  return null;
}

function pickBestThumbnail(info: RawYtDlpInfo | RawYtDlpEntry): string | null {
  if (info.thumbnail && /^https?:\/\//i.test(info.thumbnail)) {
    return info.thumbnail;
  }
  if (Array.isArray(info.thumbnails) && info.thumbnails.length > 0) {
    const valid = info.thumbnails
      .filter((t) => t.url && /^https?:\/\//i.test(t.url))
      .sort((a, b) => (b.width || 0) - (a.width || 0));
    if (valid[0]?.url) return valid[0].url;
  }
  return null;
}

function buildVideoFormats(
  formats: RawYtDlpFormat[],
  duration: number | null,
  hasFfmpeg: boolean,
): VideoFormatOption[] {
  const bestAudioSize = formats
    .filter((f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none')
    .reduce((max, f) => Math.max(max, estimateSize(f, duration) || 0), 0);

  const candidates = formats.filter((f) => {
    if (!f.format_id || !f.height || f.height < 100) return false;
    if (f.vcodec === 'none') return false;
    if (f.ext === 'mhtml' || f.ext === 'jpg' || f.ext === 'png') return false;
    if (!hasFfmpeg && (!f.acodec || f.acodec === 'none')) return false;
    return true;
  });

  // Group by bucketed height + normalized container + fps tier (30 vs 60)
  const grouped = new Map<string, { raw: RawYtDlpFormat; height: number; container: VideoContainer; fps: number }>();

  for (const fmt of candidates) {
    const height = bucketHeight(fmt.height!);
    const extLower = (fmt.ext || 'mp4').toLowerCase();
    const container: VideoContainer =
      extLower === 'webm' ? 'webm' : extLower === 'mkv' ? 'mkv' : 'mp4';
    const rawFps = Math.round(fmt.fps || 30);
    const fps = rawFps >= 50 ? 60 : rawFps >= 24 ? 30 : rawFps;
    const key = `${height}-${container}-${fps}`;

    const existing = grouped.get(key);
    const currentTbr = fmt.tbr || fmt.vbr || 0;
    const existingTbr = existing ? existing.raw.tbr || existing.raw.vbr || 0 : -1;
    // Prefer H.264/MP4 compatibility or higher bitrate within the same bucket
    if (!existing || currentTbr > existingTbr) {
      grouped.set(key, { raw: fmt, height, container, fps });
    }
  }

  // Also offer MKV remux option for top HD stream if FFmpeg is installed and no native MKV exists
  const options: VideoFormatOption[] = Array.from(grouped.values()).map(({ raw, height, container, fps }) => {
    const hasAudio = Boolean(raw.acodec && raw.acodec !== 'none');
    const videoBytes = estimateSize(raw, duration);
    const combinedBytes =
      videoBytes !== null ? videoBytes + (!hasAudio && bestAudioSize > 0 ? bestAudioSize : 0) : null;

    return {
      id: `${raw.format_id}-${container}-${height}-${fps}`,
      formatId: raw.format_id!,
      height,
      qualityLabel: labelForHeight(height),
      container,
      fps,
      fileSizeBytes: combinedBytes,
      vcodec: raw.vcodec || null,
      acodec: raw.acodec || null,
      hasAudio,
      recommended: false,
    };
  });

  // Sort highest resolution first, then 60fps before 30fps, then mp4 -> webm -> mkv
  const containerRank: Record<VideoContainer, number> = { mp4: 0, webm: 1, mkv: 2 };
  options.sort((a, b) => {
    if (b.height !== a.height) return b.height - a.height;
    if (b.fps !== a.fps) return b.fps - a.fps;
    return containerRank[a.container] - containerRank[b.container];
  });

  // Mark recommended: prefer 1080p MP4 (or highest MP4 <= 1080p, otherwise top option)
  const preferred =
    options.find((o) => o.height === 1080 && o.container === 'mp4') ||
    options.find((o) => o.height === 720 && o.container === 'mp4') ||
    options.find((o) => o.container === 'mp4') ||
    options[0];

  if (preferred) {
    preferred.recommended = true;
  }

  return options;
}

function buildAudioFormats(duration: number | null): AudioFormatOption[] {
  const formats: Array<{ format: AudioFormat; bitrates: AudioBitrate[]; lossless?: boolean }> = [
    { format: 'mp3', bitrates: ['320', '256', '192', '128', '64'] },
    { format: 'm4a', bitrates: ['256', '192', '128', '64'] },
    { format: 'opus', bitrates: ['192', '128', '64'] },
    { format: 'flac', bitrates: ['320'], lossless: true },
    { format: 'wav', bitrates: ['320'], lossless: true },
  ];

  const list: AudioFormatOption[] = [];
  for (const group of formats) {
    for (const bitrate of group.bitrates) {
      let estimatedBytes: number | null = null;
      if (duration && duration > 0) {
        if (group.format === 'wav') {
          estimatedBytes = Math.round(duration * 176400); // 44.1kHz 16-bit stereo
        } else if (group.format === 'flac') {
          estimatedBytes = Math.round(duration * 105000); // ~840 kbps avg lossless
        } else {
          estimatedBytes = Math.round((Number(bitrate) * 1000 * duration) / 8);
        }
      }

      list.push({
        id: `${group.format}-${bitrate}`,
        format: group.format,
        bitrate,
        label: group.lossless ? `${group.format.toUpperCase()} Lossless` : `${group.format.toUpperCase()} · ${bitrate} kbps`,
        estimatedBytes,
        lossless: Boolean(group.lossless),
        recommended: group.format === 'mp3' && bitrate === '320',
      });
    }
  }
  return list;
}

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  ar: 'Arabic',
  hi: 'Hindi',
  bn: 'Bengali',
  ru: 'Russian',
  tr: 'Turkish',
  nl: 'Dutch',
  pl: 'Polish',
  sv: 'Swedish',
  vi: 'Vietnamese',
  id: 'Indonesian',
};

function buildSubtitles(info: RawYtDlpInfo): SubtitleOption[] {
  const seen = new Map<string, SubtitleOption>();

  const addSource = (record: Record<string, Array<{ name?: string }>> | undefined, isAuto: boolean) => {
    if (!record) return;
    for (const [lang, tracks] of Object.entries(record)) {
      if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(lang)) continue;
      if (lang === 'live_chat') continue;
      if (seen.has(lang)) continue;
      const baseCode = lang.split('-')[0].toLowerCase();
      const trackName = tracks?.[0]?.name || LANGUAGE_LABELS[baseCode] || lang.toUpperCase();
      seen.set(lang, {
        lang,
        name: isAuto ? `${trackName} (Auto)` : trackName,
        isAuto,
      });
    }
  };

  addSource(info.subtitles, false);
  addSource(info.automatic_captions, true);

  return Array.from(seen.values())
    .sort((a, b) => {
      if (a.isAuto !== b.isAuto) return a.isAuto ? 1 : -1;
      if (a.lang.startsWith('en') && !b.lang.startsWith('en')) return -1;
      if (!a.lang.startsWith('en') && b.lang.startsWith('en')) return 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, 40);
}

function runYtDlpJson(ytdlpPath: string, args: string[], timeoutMs = 45000): Promise<RawYtDlpInfo> {
  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpPath, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalStdout = 0;
    const maxBytes = 25 * 1024 * 1024; // 25MB JSON cap

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Timed out while fetching media information.'));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      totalStdout += chunk.length;
      if (totalStdout <= maxBytes) {
        stdoutChunks.push(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        reject(new Error(stderr || `yt-dlp exited with code ${code}`));
        return;
      }
      try {
        const raw = Buffer.concat(stdoutChunks).toString('utf8').trim();
        const parsed = JSON.parse(raw) as RawYtDlpInfo;
        resolve(parsed);
      } catch {
        reject(new Error(stderr || 'Received invalid metadata response from yt-dlp.'));
      }
    });
  });
}

export async function fetchMediaInfo(validatedUrl: string): Promise<MediaInfoResponse> {
  let binaries = detectBinaries();
  if (!binaries.ytdlpPath || !binaries.hasFfmpeg) {
    binaries = await ensureBinariesReady();
  }
  if (!binaries.ytdlpPath) {
    const info = await extractMediaServerless(validatedUrl);
    info.capabilities.hasFfmpeg = binaries.hasFfmpeg;
    info.capabilities.ffmpegUnavailableReason = binaries.ffmpegUnavailableReason;
    return info;
  }

  const normalized = normalizeYtDlpTargetUrl(validatedUrl);

  try {
    const info = await runYtDlpJson(binaries.ytdlpPath, [
      '--dump-single-json',
      '--no-warnings',
      '--no-config',
      '--no-exec',
      '--flat-playlist',
      '--playlist-end',
      '50',
      '--socket-timeout',
      '20',
      ...getYtDlpExtraArgs(validatedUrl),
      ...normalized.extraArgs,
      '--',
      normalized.targetUrl,
    ]);

    if (
      info.has_drm ||
      (Array.isArray(info.formats) && info.formats.length > 0 && info.formats.every((f) => isDrmFormat(f)))
    ) {
      throw Object.assign(
        new Error('This video is DRM-protected (encrypted) by the platform and cannot be downloaded.'),
        {
          code: 'DRM_PROTECTED',
          statusCode: 403,
        },
      );
    }

    const isPlaylist = info._type === 'playlist' && Array.isArray(info.entries) && info.entries.length > 1;
    let formatSource: RawYtDlpInfo = info;
    let playlistEntries: PlaylistEntry[] = [];

    if (isPlaylist && info.entries) {
      playlistEntries = info.entries.slice(0, 50).map((entry, idx) => ({
        index: entry.playlist_index ?? idx + 1,
        id: entry.id || `item-${idx + 1}`,
        title: entry.title || `Item ${idx + 1}`,
        duration: typeof entry.duration === 'number' ? entry.duration : null,
        thumbnail: pickBestThumbnail(entry),
        url: entry.webpage_url || entry.url || validatedUrl,
      }));

      // Fetch real format list from the first playlist entry so user can pick real qualities
      const firstUrl = playlistEntries[0]?.url;
      if (firstUrl && /^https?:\/\//i.test(firstUrl)) {
        try {
          const normFirst = normalizeYtDlpTargetUrl(firstUrl);
          formatSource = await runYtDlpJson(
            binaries.ytdlpPath,
            [
              '--dump-single-json',
              '--no-warnings',
              '--no-config',
              '--no-exec',
              '--no-playlist',
              '--socket-timeout',
              '20',
              ...getYtDlpExtraArgs(firstUrl),
              ...normFirst.extraArgs,
              '--',
              normFirst.targetUrl,
            ],
            30000,
          );
        } catch {
          // Fall back to standard playlist resolutions if first item probe fails
        }
      }
    }

    const duration = typeof info.duration === 'number' ? info.duration : formatSource.duration ?? null;
    const rawFormats = Array.isArray(formatSource.formats)
      ? formatSource.formats.filter((f) => !isDrmFormat(f))
      : [];

    let videoFormats = buildVideoFormats(rawFormats, duration, binaries.hasFfmpeg);
    if (videoFormats.length === 0 && isPlaylist) {
      // Standard fallback quality options for playlists when flat probe didn't expose stream formats
      videoFormats = [
        { id: 'best-2160-mp4', formatId: 'bestvideo[height<=2160]+bestaudio/best', height: 2160, qualityLabel: '4K', container: 'mp4', fps: 60, fileSizeBytes: null, vcodec: null, acodec: null, hasAudio: true, recommended: false },
        { id: 'best-1080-mp4', formatId: 'bestvideo[height<=1080]+bestaudio/best', height: 1080, qualityLabel: '1080p', container: 'mp4', fps: 60, fileSizeBytes: null, vcodec: null, acodec: null, hasAudio: true, recommended: true },
        { id: 'best-720-mp4', formatId: 'bestvideo[height<=720]+bestaudio/best', height: 720, qualityLabel: '720p', container: 'mp4', fps: 30, fileSizeBytes: null, vcodec: null, acodec: null, hasAudio: true, recommended: false },
        { id: 'best-480-mp4', formatId: 'bestvideo[height<=480]+bestaudio/best', height: 480, qualityLabel: '480p', container: 'mp4', fps: 30, fileSizeBytes: null, vcodec: null, acodec: null, hasAudio: true, recommended: false },
      ];
    }

    const audioFormats = binaries.hasFfmpeg ? buildAudioFormats(duration) : [];
    const subtitles = buildSubtitles(formatSource);

    return {
      id: info.id || `media-${Date.now()}`,
      url: validatedUrl,
      title: info.title || 'Untitled Media',
      uploader: info.uploader || info.channel || 'Unknown Creator',
      platform: info.extractor_key || info.extractor || 'Web',
      duration,
      thumbnail: pickBestThumbnail(info) || pickBestThumbnail(formatSource) || playlistEntries[0]?.thumbnail || null,
      viewCount: typeof info.view_count === 'number' ? info.view_count : null,
      uploadDate: info.upload_date || null,
      isPlaylist,
      playlistCount: playlistEntries.length,
      playlistEntries,
      videoFormats,
      audioFormats,
      subtitles,
      engine: 'ytdlp',
      capabilities: {
        hasFfmpeg: binaries.hasFfmpeg,
        hasAria2c: binaries.hasAria2c,
        hasYtdlp: binaries.hasYtdlp,
        ffmpegUnavailableReason: binaries.ffmpegUnavailableReason,
      },
    };
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && 'statusCode' in err) {
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifyMediaError(rawMsg);

    const isYouTube = (() => {
      try {
        const h = new URL(validatedUrl).hostname.toLowerCase();
        return h === 'youtu.be' || h === 'youtube.com' || h.endsWith('.youtube.com');
      } catch {
        return false;
      }
    })();

    // Fallback to direct platform extractors (e.g. direct MP4/MP3 links) for non-YouTube, non-DRM URLs
    if (
      !isYouTube &&
      classified.code !== 'DRM_PROTECTED' &&
      classified.code !== 'YOUTUBE_BOT_CHECK' &&
      classified.code !== 'PRIVATE_VIDEO'
    ) {
      try {
        const fallback = await extractMediaServerless(validatedUrl);
        fallback.capabilities.hasFfmpeg = binaries.hasFfmpeg;
        fallback.capabilities.ffmpegUnavailableReason = binaries.ffmpegUnavailableReason;
        return fallback;
      } catch (fbErr) {
        if (fbErr && typeof fbErr === 'object' && 'code' in fbErr && (fbErr as { code?: string }).code === 'DRM_PROTECTED') {
          throw fbErr;
        }
        // Keep the original yt-dlp classified error
      }
    }

    throw Object.assign(new Error(classified.message), {
      code: classified.code,
      statusCode: classified.statusCode,
    });
  }
}
