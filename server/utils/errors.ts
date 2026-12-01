export interface FriendlyError {
  code: string;
  message: string;
  statusCode: number;
}

export function classifyMediaError(rawStderr: string): FriendlyError {
  const text = (rawStderr || '').toLowerCase();

  if (
    text.includes('drm') ||
    text.includes('widevine') ||
    text.includes('playready') ||
    text.includes('fairplay') ||
    text.includes('this video is encrypted') ||
    text.includes('protected content')
  ) {
    return {
      code: 'DRM_PROTECTED',
      message: 'This content is protected and cannot be downloaded.',
      statusCode: 403,
    };
  }

  if (
    text.includes('ffmpeg is not installed') ||
    text.includes('ffprobe and ffmpeg not found') ||
    text.includes('postprocessing: ffmpeg')
  ) {
    return {
      code: 'FFMPEG_MISSING',
      message: 'FFmpeg is missing on the server. Install FFmpeg to merge HD streams, trim clips, or convert audio.',
      statusCode: 503,
    };
  }

  if (text.includes('enoent') && text.includes('yt-dlp')) {
    return {
      code: 'YTDLP_MISSING',
      message: 'yt-dlp is not installed on the server. Follow the setup guide to install yt-dlp.',
      statusCode: 503,
    };
  }

  if (
    text.includes('private video') ||
    text.includes('sign in if you') ||
    text.includes('members-only') ||
    text.includes('this video is private') ||
    text.includes('login required') ||
    text.includes('account required')
  ) {
    return {
      code: 'PRIVATE_VIDEO',
      message: 'This video is private or requires an account sign-in and cannot be downloaded.',
      statusCode: 403,
    };
  }

  if (
    text.includes('video unavailable') ||
    text.includes('has been removed') ||
    text.includes('this video is no longer available') ||
    text.includes('account associated with this video has been terminated') ||
    text.includes('404: not found') ||
    text.includes('does not exist')
  ) {
    return {
      code: 'UNAVAILABLE',
      message: 'This video is unavailable or has been removed by the uploader.',
      statusCode: 404,
    };
  }

  if (
    text.includes('unsupported url') ||
    text.includes('no video formats found') ||
    text.includes('unable to extract')
  ) {
    return {
      code: 'UNSUPPORTED_SITE',
      message: 'This link is not supported or does not contain a downloadable video or audio stream.',
      statusCode: 422,
    };
  }

  if (
    text.includes('getaddrinfo') ||
    text.includes('temporary failure in name resolution') ||
    text.includes('failed to establish a new connection') ||
    text.includes('network is unreachable') ||
    text.includes('timed out') ||
    text.includes('connection refused') ||
    text.includes('econnreset')
  ) {
    return {
      code: 'NETWORK_ERROR',
      message: 'Unable to connect to the media server. Check your internet connection and try again.',
      statusCode: 502,
    };
  }

  if (
    text.includes('sign in to confirm you’re not a bot') ||
    text.includes("sign in to confirm you're not a bot")
  ) {
    return {
      code: 'YOUTUBE_BOT_CHECK',
      message:
        'YouTube blocked this cloud server IP with a bot check. Configure YTDLP_COOKIES_B64 or YTDLP_PROXY on your backend server (or run locally) to unlock YouTube downloads. Other platforms like Vimeo, TikTok, SoundCloud, and direct media links work right away.',
      statusCode: 429,
    };
  }

  if (text.includes('http error 429') || text.includes('too many requests')) {
    return {
      code: 'RATE_LIMITED_UPSTREAM',
      message: 'The source platform temporarily rate-limited requests from this server. Please wait a moment and try again.',
      statusCode: 429,
    };
  }

  if (
    text.includes('geo-restricted') ||
    text.includes('geo restricted') ||
    text.includes('not available in your country') ||
    text.includes('blocked it in your country') ||
    text.includes('not made this video available in your country')
  ) {
    return {
      code: 'GEO_RESTRICTED',
      message: 'This video is geo-restricted in the server region and cannot be fetched.',
      statusCode: 403,
    };
  }

  return {
    code: 'EXTRACTION_FAILED',
    message: 'Could not process this link right now. Verify the URL is public and try again.',
    statusCode: 500,
  };
}
