import type {
  AudioFormat,
  AudioFormatOption,
  MediaInfoResponse,
  VideoContainer,
  VideoFormatOption,
} from '../types.ts';
import { validateMediaUrl } from '../utils/validation.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function safeParseJson<T>(res: Response): Promise<T | null> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct && !ct.includes('json') && !ct.includes('text/plain') && !ct.includes('javascript')) {
    return null;
  }
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function isDownloadableMediaContentType(ct: string): boolean {
  const lower = ct.toLowerCase();
  if (lower.includes('text/html') || lower.includes('application/json') || lower.includes('text/plain')) {
    return false;
  }
  return (
    lower.startsWith('video/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('application/octet-stream') ||
    lower.startsWith('binary/octet-stream') ||
    lower.startsWith('application/mp4')
  );
}

async function safeFetch(
  initialUrl: string,
  init: RequestInit = {},
  maxHops = 4,
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = await validateMediaUrl(initialUrl);
  for (let hop = 0; hop < maxHops; hop += 1) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: init.signal ?? AbortSignal.timeout(15000),
      headers: {
        'User-Agent': UA,
        ...(init.headers || {}),
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return { response: res, finalUrl: currentUrl };
      currentUrl = await validateMediaUrl(new URL(loc, currentUrl).toString());
      continue;
    }
    return { response: res, finalUrl: currentUrl };
  }
  throw Object.assign(new Error('Too many redirects while loading URL.'), {
    statusCode: 502,
    code: 'NETWORK_ERROR',
  });
}

function qualityLabelForHeight(height: number): string {
  if (height >= 4320) return '8K';
  if (height >= 2160) return '4K';
  if (height >= 1440) return '1440p (2K)';
  return `${height}p`;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function extractMetaTag(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const p1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i',
  );
  const p2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i',
  );
  const match = p1.exec(html) || p2.exec(html);
  return match?.[1] ? decodeHtmlEntities(match[1]) : null;
}

async function tryDirectMedia(url: string): Promise<MediaInfoResponse | null> {
  const parsed = new URL(url);
  const extMatch = /\.(mp4|webm|mkv|mov|mp3|m4a|wav|flac|opus|ogg)$/i.exec(parsed.pathname);
  if (!extMatch) return null;

  const ext = extMatch[1].toLowerCase();
  const { response, finalUrl } = await safeFetch(url, { method: 'HEAD' });
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const lenHeader = response.headers.get('content-length');
  const sizeBytes = lenHeader ? Number(lenHeader) || null : null;

  const filename = decodeURIComponent(parsed.pathname.split('/').pop() || 'media-file');
  const title = filename.replace(/\.[^.]+$/, '') || 'Direct Media';
  const isAudio = ['mp3', 'm4a', 'wav', 'flac', 'opus', 'ogg'].includes(ext) || contentType.startsWith('audio/');

  const videoFormats: VideoFormatOption[] = [];
  const audioFormats: AudioFormatOption[] = [];

  if (isAudio) {
    const audioFmt: AudioFormat =
      ext === 'm4a' || ext === 'wav' || ext === 'flac' || ext === 'opus' ? ext : 'mp3';
    audioFormats.push({
      id: `direct-${audioFmt}`,
      format: audioFmt,
      bitrate: '320',
      label: `${audioFmt.toUpperCase()} Original`,
      estimatedBytes: sizeBytes,
      lossless: audioFmt === 'wav' || audioFmt === 'flac',
      recommended: true,
      directUrl: finalUrl,
    });
  } else {
    const container: VideoContainer = ext === 'webm' ? 'webm' : ext === 'mkv' ? 'mkv' : 'mp4';
    videoFormats.push({
      id: `direct-${container}`,
      formatId: 'direct',
      height: 1080,
      qualityLabel: 'Original',
      container,
      fps: 30,
      fileSizeBytes: sizeBytes,
      vcodec: null,
      acodec: null,
      hasAudio: true,
      recommended: true,
      directUrl: finalUrl,
    });
  }

  return {
    id: `direct-${Date.now()}`,
    url: finalUrl,
    title,
    uploader: parsed.hostname,
    platform: 'Direct Media',
    duration: null,
    thumbnail: null,
    viewCount: null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats,
    audioFormats,
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

async function tryTikTok(url: string): Promise<MediaInfoResponse | null> {
  const host = new URL(url).hostname.toLowerCase();
  if (!host.includes('tiktok.com')) return null;

  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;

  const json = await safeParseJson<{
    code?: number;
    data?: {
      id?: string;
      title?: string;
      cover?: string;
      duration?: number;
      play_count?: number;
      author?: { nickname?: string; unique_id?: string };
      hdplay?: string;
      hd_size?: number;
      play?: string;
      size?: number;
      wmplay?: string;
      wm_size?: number;
      music?: string;
    };
  }>(res);

  if (!json || json.code !== 0 || !json.data) return null;
  const d = json.data;
  const videoFormats: VideoFormatOption[] = [];

  if (d.hdplay && /^https?:\/\//i.test(d.hdplay)) {
    videoFormats.push({
      id: 'tiktok-hd-mp4',
      formatId: 'hdplay',
      height: 1080,
      qualityLabel: '1080p HD',
      container: 'mp4',
      fps: 30,
      fileSizeBytes: d.hd_size || null,
      vcodec: 'h264',
      acodec: 'aac',
      hasAudio: true,
      recommended: true,
      directUrl: d.hdplay,
    });
  }

  if (d.play && /^https?:\/\//i.test(d.play)) {
    videoFormats.push({
      id: 'tiktok-sd-mp4',
      formatId: 'play',
      height: 720,
      qualityLabel: '720p (No Watermark)',
      container: 'mp4',
      fps: 30,
      fileSizeBytes: d.size || null,
      vcodec: 'h264',
      acodec: 'aac',
      hasAudio: true,
      recommended: videoFormats.length === 0,
      directUrl: d.play,
    });
  }

  if (d.wmplay && /^https?:\/\//i.test(d.wmplay)) {
    videoFormats.push({
      id: 'tiktok-wm-mp4',
      formatId: 'wmplay',
      height: 540,
      qualityLabel: '540p (Original)',
      container: 'mp4',
      fps: 30,
      fileSizeBytes: d.wm_size || null,
      vcodec: 'h264',
      acodec: 'aac',
      hasAudio: true,
      recommended: false,
      directUrl: d.wmplay,
    });
  }

  const audioFormats: AudioFormatOption[] = [];
  if (d.music && /^https?:\/\//i.test(d.music)) {
    audioFormats.push({
      id: 'tiktok-mp3-192',
      format: 'mp3',
      bitrate: '192',
      label: 'MP3 · Original Audio',
      estimatedBytes: d.duration ? Math.round((192000 * d.duration) / 8) : null,
      lossless: false,
      recommended: true,
      directUrl: d.music,
    });
  }

  if (videoFormats.length === 0 && audioFormats.length === 0) return null;

  return {
    id: d.id || `tiktok-${Date.now()}`,
    url,
    title: d.title?.trim() || 'TikTok Video',
    uploader: d.author?.nickname || d.author?.unique_id || 'TikTok Creator',
    platform: 'TikTok',
    duration: typeof d.duration === 'number' ? d.duration : null,
    thumbnail: d.cover && /^https?:\/\//i.test(d.cover) ? d.cover : null,
    viewCount: typeof d.play_count === 'number' ? d.play_count : null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats,
    audioFormats,
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

async function tryVimeo(url: string): Promise<MediaInfoResponse | null> {
  const match = /vimeo\.com\/(?:video\/)?(\d+)/i.exec(url);
  if (!match) return null;
  const videoId = match[1];

  const res = await fetch(`https://player.vimeo.com/video/${videoId}/config`, {
    headers: { 'User-Agent': UA, Referer: 'https://vimeo.com/' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;

  const cfg = await safeParseJson<{
    video?: {
      id?: number;
      title?: string;
      duration?: number;
      owner?: { name?: string };
      thumbs?: Record<string, string>;
    };
    request?: {
      files?: {
        progressive?: Array<{
          url?: string;
          height?: number;
          fps?: number;
          mime?: string;
          quality?: string;
        }>;
        hls?: { cdns?: Record<string, { url?: string; avc_url?: string }> };
        dash?: { cdns?: Record<string, { url?: string; avc_url?: string }> };
      };
    };
  }>(res);
  if (!cfg) return null;

  const progressive = cfg.request?.files?.progressive || [];
  if (!progressive.length) {
    const adaptiveUrls = [
      ...Object.values(cfg.request?.files?.hls?.cdns || {}).flatMap((c) => [c.url, c.avc_url]),
      ...Object.values(cfg.request?.files?.dash?.cdns || {}).flatMap((c) => [c.url, c.avc_url]),
    ].filter((u): u is string => Boolean(u));
    if (adaptiveUrls.length > 0 && adaptiveUrls.every((u) => /\/(?:playlist\/drm|drm\/(?:cbcs|cenc))\b/i.test(u))) {
      throw Object.assign(
        new Error('This Vimeo video is DRM-protected (encrypted) by the uploader and cannot be downloaded.'),
        { statusCode: 403, code: 'DRM_PROTECTED' },
      );
    }
    return null;
  }

  const videoFormats: VideoFormatOption[] = progressive
    .filter((f) => f.url && /^https?:\/\//i.test(f.url) && f.height)
    .sort((a, b) => (b.height || 0) - (a.height || 0))
    .map((f, idx) => ({
      id: `vimeo-${f.height}-${idx}`,
      formatId: String(f.height),
      height: f.height!,
      qualityLabel: qualityLabelForHeight(f.height!),
      container: 'mp4',
      fps: Math.round(f.fps || 30),
      fileSizeBytes: null,
      vcodec: 'h264',
      acodec: 'aac',
      hasAudio: true,
      recommended: idx === 0,
      directUrl: f.url!,
    }));

  if (!videoFormats.length) return null;

  const thumb =
    cfg.video?.thumbs?.['1280'] ||
    cfg.video?.thumbs?.['960'] ||
    cfg.video?.thumbs?.['640'] ||
    cfg.video?.thumbs?.base ||
    null;

  return {
    id: String(cfg.video?.id || videoId),
    url,
    title: cfg.video?.title || `Vimeo Video ${videoId}`,
    uploader: cfg.video?.owner?.name || 'Vimeo Creator',
    platform: 'Vimeo',
    duration: typeof cfg.video?.duration === 'number' ? cfg.video.duration : null,
    thumbnail: thumb,
    viewCount: null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats,
    audioFormats: [],
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

async function tryTwitterX(url: string): Promise<MediaInfoResponse | null> {
  const match = /(?:twitter\.com|x\.com)\/[^/]+\/status\/(\d+)/i.exec(url);
  if (!match) return null;
  const tweetId = match[1];

  const token = ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const res = await fetch(
    `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${token}`,
    {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!res.ok) return null;

  const data = await safeParseJson<{
    text?: string;
    user?: { name?: string; screen_name?: string };
    mediaDetails?: Array<{
      media_url_https?: string;
      video_info?: {
        duration_millis?: number;
        variants?: Array<{ bitrate?: number; content_type?: string; url?: string }>;
      };
    }>;
  }>(res);

  const mediaWithVideo = data?.mediaDetails?.find((m) => m.video_info?.variants?.length);
  if (!mediaWithVideo?.video_info?.variants) return null;

  const mp4Variants = mediaWithVideo.video_info.variants
    .filter((v) => v.content_type === 'video/mp4' && v.url && /^https?:\/\//i.test(v.url))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

  if (!mp4Variants.length) return null;

  const durationSec = mediaWithVideo.video_info.duration_millis
    ? Math.round(mediaWithVideo.video_info.duration_millis / 1000)
    : null;

  const videoFormats: VideoFormatOption[] = mp4Variants.map((v, idx) => {
    const dimMatch = /\/(\d+)x(\d+)\//.exec(v.url!);
    const height = dimMatch ? Number(dimMatch[2]) : idx === 0 ? 720 : 480;
    const estBytes = v.bitrate && durationSec ? Math.round((v.bitrate * durationSec) / 8) : null;
    return {
      id: `x-${height}-${idx}`,
      formatId: `x-${idx}`,
      height,
      qualityLabel: qualityLabelForHeight(height),
      container: 'mp4',
      fps: 30,
      fileSizeBytes: estBytes,
      vcodec: 'h264',
      acodec: 'aac',
      hasAudio: true,
      recommended: idx === 0,
      directUrl: v.url!,
    };
  });

  return {
    id: tweetId,
    url,
    title: (data?.text || 'X Video').replace(/https?:\/\/t\.co\/\S+/g, '').trim() || 'X Video',
    uploader: data?.user?.name || data?.user?.screen_name || 'X User',
    platform: 'X / Twitter',
    duration: durationSec,
    thumbnail: mediaWithVideo.media_url_https || null,
    viewCount: null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats,
    audioFormats: [],
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

async function tryReddit(url: string): Promise<MediaInfoResponse | null> {
  const parsed = new URL(url);
  if (!parsed.hostname.toLowerCase().includes('reddit.com')) return null;

  const jsonUrl = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}.json`;
  const res = await fetch(jsonUrl, {
    headers: { 'User-Agent': 'YO-YO-Downloader/1.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;

  const payload = await safeParseJson<Array<{
    data?: {
      children?: Array<{
        data?: {
          id?: string;
          title?: string;
          author?: string;
          thumbnail?: string;
          secure_media?: {
            reddit_video?: { fallback_url?: string; height?: number; duration?: number };
          };
        };
      }>;
    };
  }>>(res);

  const post = payload?.[0]?.data?.children?.[0]?.data;
  const rv = post?.secure_media?.reddit_video;
  if (!rv?.fallback_url) return null;

  const height = rv.height || 720;
  return {
    id: post?.id || `reddit-${Date.now()}`,
    url,
    title: post?.title || 'Reddit Video',
    uploader: post?.author ? `u/${post.author}` : 'Reddit',
    platform: 'Reddit',
    duration: rv.duration ?? null,
    thumbnail: post?.thumbnail && /^https?:\/\//i.test(post.thumbnail) ? post.thumbnail : null,
    viewCount: null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats: [
      {
        id: `reddit-${height}`,
        formatId: 'reddit-mp4',
        height,
        qualityLabel: qualityLabelForHeight(height),
        container: 'mp4',
        fps: 30,
        fileSizeBytes: null,
        vcodec: 'h264',
        acodec: null,
        hasAudio: false,
        recommended: true,
        directUrl: rv.fallback_url,
      },
    ],
    audioFormats: [],
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

function extractYouTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
      return u.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = /\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/.exec(u.pathname);
      if (m) return m[1];
    }
  } catch {
    // Ignore
  }
  return null;
}

async function tryYouTubeServerless(url: string): Promise<MediaInfoResponse | null> {
  const videoId = extractYouTubeId(url);
  if (!videoId) return null;

  const cookieHeader = process.env.YOUTUBE_COOKIE?.trim() || '';
  const clients = [
    {
      ua: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.61.48',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12L',
        hl: 'en',
        gl: 'US',
      },
    },
    {
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'US',
      },
    },
  ];

  let sawBotCheck = false;

  for (const cfg of clients) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': cfg.ua,
      };
      if (cookieHeader) headers.Cookie = cookieHeader;

      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          videoId,
          context: { client: cfg.client },
        }),
        signal: AbortSignal.timeout(12000),
      });

      const data = await safeParseJson<{
        playabilityStatus?: { status?: string; reason?: string };
        videoDetails?: {
          title?: string;
          author?: string;
          lengthSeconds?: string;
          viewCount?: string;
          thumbnail?: { thumbnails?: Array<{ url?: string; width?: number }> };
        };
        streamingData?: {
          formats?: Array<{
            itag?: number;
            url?: string;
            mimeType?: string;
            height?: number;
            fps?: number;
            contentLength?: string;
          }>;
          adaptiveFormats?: Array<{
            itag?: number;
            url?: string;
            mimeType?: string;
            height?: number;
            fps?: number;
            bitrate?: number;
            contentLength?: string;
          }>;
        };
      }>(res);
      if (!data) {
        if (res.status === 403 || res.status === 429) sawBotCheck = true;
        continue;
      }

      const status = data.playabilityStatus?.status || '';
      const reason = (data.playabilityStatus?.reason || '').toLowerCase();
      if (
        res.status === 403 ||
        res.status === 429 ||
        reason.includes('not a bot') ||
        status === 'LOGIN_REQUIRED' ||
        status === 'UNPLAYABLE'
      ) {
        sawBotCheck = true;
        continue;
      }

      const combined = (data.streamingData?.formats || []).filter((f) => f.url);
      const adaptive = (data.streamingData?.adaptiveFormats || []).filter((f) => f.url);
      if (combined.length === 0 && adaptive.length === 0) continue;

      const videoFormats: VideoFormatOption[] = [];
      for (const f of combined) {
        if (!f.url || !f.height) continue;
        const container: VideoContainer = f.mimeType?.includes('webm') ? 'webm' : 'mp4';
        videoFormats.push({
          id: `yt-prog-${f.itag}`,
          formatId: String(f.itag),
          height: f.height,
          qualityLabel: qualityLabelForHeight(f.height),
          container,
          fps: Math.round(f.fps || 30),
          fileSizeBytes: f.contentLength ? Number(f.contentLength) || null : null,
          vcodec: null,
          acodec: null,
          hasAudio: true,
          recommended: false,
          directUrl: f.url,
        });
      }

      const audioFormats: AudioFormatOption[] = [];
      const audioStreams = adaptive
        .filter((f) => f.mimeType?.startsWith('audio/') && f.url)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

      for (const a of audioStreams.slice(0, 4)) {
        const isWebm = a.mimeType?.includes('webm');
        const fmt: AudioFormat = isWebm ? 'opus' : 'm4a';
        const kbps = a.bitrate ? Math.round(a.bitrate / 1000) : 128;
        const bitrate = kbps >= 220 ? '256' : kbps >= 160 ? '192' : kbps >= 96 ? '128' : '64';
        audioFormats.push({
          id: `yt-aud-${a.itag}`,
          format: fmt,
          bitrate,
          label: `${fmt.toUpperCase()} · ${bitrate} kbps`,
          estimatedBytes: a.contentLength ? Number(a.contentLength) || null : null,
          lossless: false,
          recommended: audioFormats.length === 0,
          directUrl: a.url!,
        });
      }

      videoFormats.sort((a, b) => b.height - a.height);
      if (videoFormats[0]) videoFormats[0].recommended = true;

      const thumbs = data.videoDetails?.thumbnail?.thumbnails || [];
      const bestThumb = thumbs.sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || null;

      return {
        id: videoId,
        url,
        title: data.videoDetails?.title || 'YouTube Video',
        uploader: data.videoDetails?.author || 'YouTube Creator',
        platform: 'YouTube',
        duration: data.videoDetails?.lengthSeconds ? Number(data.videoDetails.lengthSeconds) : null,
        thumbnail: bestThumb,
        viewCount: data.videoDetails?.viewCount ? Number(data.videoDetails.viewCount) : null,
        uploadDate: null,
        isPlaylist: false,
        playlistCount: 0,
        playlistEntries: [],
        videoFormats,
        audioFormats,
        subtitles: [],
        engine: 'serverless',
        capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
      };
    } catch {
      // Try next client
    }
  }

  throw Object.assign(
    new Error(
      sawBotCheck
        ? 'YouTube blocked this cloud server IP with a bot check. Add YTDLP_COOKIES_B64 on your Render backend (or YOUTUBE_COOKIE on Vercel) to unlock YouTube downloads. TikTok, Vimeo, X/Twitter, Reddit, and direct media links work right away.'
        : 'YouTube could not be fetched from this serverless endpoint. Refresh the page so your app connects to the Render backend (with YTDLP_COOKIES_B64 configured for YouTube).',
    ),
    { statusCode: 429, code: 'YOUTUBE_BOT_CHECK' },
  );
}

async function tryOpenGraphHtml(url: string): Promise<MediaInfoResponse | null> {
  const { response, finalUrl } = await safeFetch(url);
  if (!response.ok) return null;

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/html')) return null;

  const html = (await response.text()).slice(0, 400_000);
  const ogVideo =
    extractMetaTag(html, 'og:video:secure_url') ||
    extractMetaTag(html, 'og:video:url') ||
    extractMetaTag(html, 'og:video') ||
    extractMetaTag(html, 'twitter:player:stream');
  const ogAudio = extractMetaTag(html, 'og:audio:secure_url') || extractMetaTag(html, 'og:audio');

  let directMediaUrl = ogVideo || ogAudio;
  if (!directMediaUrl) {
    const sourceMatch = /<(?:video|source)[^>]+src=["'](https?:\/\/[^"']+\.(?:mp4|webm|m4a|mp3)(?:\?[^"']*)?)["']/i.exec(
      html,
    );
    directMediaUrl = sourceMatch?.[1] ? decodeHtmlEntities(sourceMatch[1]) : null;
  }

  if (!directMediaUrl || !/^https?:\/\//i.test(directMediaUrl)) return null;

  // Verify the extracted og:video / source URL actually resolves to a downloadable media stream (never an HTML embed page)
  let verifiedUrl = directMediaUrl;
  let verifiedSize: number | null = null;
  let verifiedContentType = '';
  try {
    let probe = await safeFetch(directMediaUrl, { method: 'HEAD' });
    if (probe.response.status === 405 || probe.response.status === 501) {
      probe = await safeFetch(directMediaUrl, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
      });
    }
    if (!probe.response.ok) return null;
    verifiedContentType = probe.response.headers.get('content-type') || '';
    if (!isDownloadableMediaContentType(verifiedContentType)) {
      return null;
    }
    verifiedUrl = probe.finalUrl;
    const len = probe.response.headers.get('content-length');
    verifiedSize = len ? Number(len) || null : null;
  } catch {
    return null;
  }

  const title =
    extractMetaTag(html, 'og:title') ||
    /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1]?.trim() ||
    'Web Media';
  const thumbnail = extractMetaTag(html, 'og:image');
  const siteName = extractMetaTag(html, 'og:site_name') || new URL(finalUrl).hostname;
  const isAudio =
    verifiedContentType.toLowerCase().startsWith('audio/') ||
    Boolean(!ogVideo && ogAudio) ||
    /\.(mp3|m4a|wav|flac|ogg)(\?|$)/i.test(verifiedUrl);

  return {
    id: `og-${Date.now()}`,
    url: finalUrl,
    title: decodeHtmlEntities(title),
    uploader: decodeHtmlEntities(siteName),
    platform: decodeHtmlEntities(siteName),
    duration: null,
    thumbnail: thumbnail && /^https?:\/\//i.test(thumbnail) ? thumbnail : null,
    viewCount: null,
    uploadDate: null,
    isPlaylist: false,
    playlistCount: 0,
    playlistEntries: [],
    videoFormats: isAudio
      ? []
      : [
          {
            id: 'og-mp4',
            formatId: 'og-mp4',
            height: 720,
            qualityLabel: 'Original',
            container: verifiedUrl.includes('.webm') ? 'webm' : 'mp4',
            fps: 30,
            fileSizeBytes: verifiedSize,
            vcodec: null,
            acodec: null,
            hasAudio: true,
            recommended: true,
            directUrl: verifiedUrl,
          },
        ],
    audioFormats: isAudio
      ? [
          {
            id: 'og-audio',
            format: 'mp3',
            bitrate: '192',
            label: 'MP3 · Original',
            estimatedBytes: verifiedSize,
            lossless: false,
            recommended: true,
            directUrl: verifiedUrl,
          },
        ]
      : [],
    subtitles: [],
    engine: 'serverless',
    capabilities: { hasFfmpeg: false, hasAria2c: false, hasYtdlp: false },
  };
}

export async function extractMediaServerless(validatedUrl: string): Promise<MediaInfoResponse> {
  const direct = await tryDirectMedia(validatedUrl);
  if (direct) return direct;

  const tiktok = await tryTikTok(validatedUrl);
  if (tiktok) return tiktok;

  const vimeo = await tryVimeo(validatedUrl);
  if (vimeo) return vimeo;

  const twitter = await tryTwitterX(validatedUrl);
  if (twitter) return twitter;

  const reddit = await tryReddit(validatedUrl);
  if (reddit) return reddit;

  const youtube = await tryYouTubeServerless(validatedUrl);
  if (youtube) return youtube;

  const og = await tryOpenGraphHtml(validatedUrl);
  if (og) return og;

  throw Object.assign(
    new Error(
      'This site requires the full yt-dlp + FFmpeg Docker backend. Supported directly on Vercel: TikTok, Vimeo, X/Twitter, Reddit, direct MP4/MP3 links, and HTML5 video pages. For 1,000+ sites (and 4K/8K merging), deploy the included Dockerfile on Railway/Render and set VITE_API_BASE_URL.',
    ),
    { statusCode: 422, code: 'UNSUPPORTED_SITE' },
  );
}
