export type DownloadMode = 'video' | 'audio';
export type VideoContainer = 'mp4' | 'webm' | 'mkv';
export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac' | 'opus';
export type AudioBitrate = '64' | '128' | '192' | '256' | '320';

export interface VideoFormatOption {
  id: string;
  formatId: string;
  height: number;
  qualityLabel: string;
  container: VideoContainer;
  fps: number;
  fileSizeBytes: number | null;
  vcodec: string | null;
  acodec: string | null;
  hasAudio: boolean;
  recommended: boolean;
  directUrl?: string;
}

export interface AudioFormatOption {
  id: string;
  format: AudioFormat;
  bitrate: AudioBitrate;
  label: string;
  estimatedBytes: number | null;
  lossless: boolean;
  recommended: boolean;
  directUrl?: string;
}

export interface SubtitleOption {
  lang: string;
  name: string;
  isAuto: boolean;
}

export interface PlaylistEntry {
  index: number;
  id: string;
  title: string;
  duration: number | null;
  thumbnail: string | null;
  url: string;
}

export interface MediaInfo {
  id: string;
  url: string;
  title: string;
  uploader: string;
  platform: string;
  duration: number | null;
  thumbnail: string | null;
  viewCount: number | null;
  uploadDate: string | null;
  isPlaylist: boolean;
  playlistCount: number;
  playlistEntries: PlaylistEntry[];
  videoFormats: VideoFormatOption[];
  audioFormats: AudioFormatOption[];
  subtitles: SubtitleOption[];
  engine?: 'ytdlp' | 'serverless';
  capabilities: {
    hasFfmpeg: boolean;
    hasAria2c: boolean;
    hasYtdlp: boolean;
    ffmpegUnavailableReason?: string | null;
  };
}

export interface DownloadRequest {
  url: string;
  mode: DownloadMode;
  formatId?: string;
  height?: number;
  container?: VideoContainer;
  qualityLabel?: string;
  audioFormat?: AudioFormat;
  audioBitrate?: AudioBitrate;
  subtitleLang?: string;
  embedMetadata?: boolean;
  embedThumbnail?: boolean;
  trimStart?: string;
  trimEnd?: string;
  playlistItems?: number[];
  downloadAsZip?: boolean;
  title?: string;
  thumbnail?: string | null;
  directUrl?: string;
}

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface JobProgress {
  jobId: string;
  status: JobStatus;
  percent: number;
  speed: string;
  eta: string;
  downloadedBytes: number | null;
  totalBytes: number | null;
  stage: string;
  filename: string | null;
  fileSize: number | null;
  error: string | null;
  errorCode: string | null;
  currentItem?: number;
  totalItems?: number;
}

export interface QueueItem {
  jobId: string;
  title: string;
  uploader: string;
  thumbnail: string | null;
  url: string;
  qualitySummary: string;
  mode: DownloadMode;
  request: DownloadRequest;
  progress: JobProgress;
  autoSaved: boolean;
  blobUrl?: string;
  createdAt: number;
}

export interface HistoryItem {
  id: string;
  url: string;
  title: string;
  uploader: string;
  thumbnail: string | null;
  mode: DownloadMode;
  qualitySummary: string;
  fileSize: number | null;
  completedAt: number;
  request: DownloadRequest;
}
