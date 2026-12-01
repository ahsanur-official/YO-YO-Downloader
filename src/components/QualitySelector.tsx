import {
  Check,
  ChevronDown,
  Download,
  FileAudio,
  FileVideo,
  Scissors,
  SlidersHorizontal,
  Subtitles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { memo, useMemo, useState } from 'react';
import { formatBytes, formatDuration } from '../lib/format';
import type {
  AudioFormat,
  DownloadMode,
  DownloadRequest,
  MediaInfo,
  VideoContainer,
} from '../types/media';
import { RippleButton } from './RippleButton';

interface QualitySelectorProps {
  media: MediaInfo;
  selectedPlaylistItems: number[];
  downloadAsZip: boolean;
  onStartDownload: (request: DownloadRequest, qualitySummary: string) => void;
  isSubmitting: boolean;
}

const listVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.035 },
  },
};

const cardVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
  },
};

export const QualitySelector: React.FC<QualitySelectorProps> = memo(
  ({ media, selectedPlaylistItems, downloadAsZip, onStartDownload, isSubmitting }) => {
    const [mode, setMode] = useState<DownloadMode>(
      media.videoFormats.length > 0 ? 'video' : 'audio',
    );
    const [selectedVideoId, setSelectedVideoId] = useState<string>(() => {
      const rec = media.videoFormats.find((f) => f.recommended) || media.videoFormats[0];
      return rec?.id || '';
    });
    const [outputContainer, setOutputContainer] = useState<VideoContainer>(() => {
      const rec = media.videoFormats.find((f) => f.recommended) || media.videoFormats[0];
      return rec?.container || 'mp4';
    });
    const [audioFilter, setAudioFilter] = useState<AudioFormat | 'all'>('all');
    const [selectedAudioId, setSelectedAudioId] = useState<string>(() => {
      const rec = media.audioFormats.find((f) => f.recommended) || media.audioFormats[0];
      return rec?.id || 'mp3-320';
    });

    // Extras state
    const [extrasOpen, setExtrasOpen] = useState(false);
    const [subtitleLang, setSubtitleLang] = useState<string>('none');
    const [embedMetadata, setEmbedMetadata] = useState<boolean>(true);
    const [embedThumbnail, setEmbedThumbnail] = useState<boolean>(true);
    const [trimStart, setTrimStart] = useState<string>('');
    const [trimEnd, setTrimEnd] = useState<string>('');

    const filteredAudioFormats = useMemo(() => {
      if (audioFilter === 'all') return media.audioFormats;
      return media.audioFormats.filter((a) => a.format === audioFilter);
    }, [audioFilter, media.audioFormats]);

    const selectedVideo = useMemo(
      () => media.videoFormats.find((f) => f.id === selectedVideoId) || media.videoFormats[0] || null,
      [media.videoFormats, selectedVideoId],
    );

    const selectedAudio = useMemo(
      () => media.audioFormats.find((f) => f.id === selectedAudioId) || media.audioFormats[0] || null,
      [media.audioFormats, selectedAudioId],
    );

    const handleSelectVideo = (id: string, container: VideoContainer) => {
      setSelectedVideoId(id);
      setOutputContainer(container);
    };

    const handleDownloadClick = () => {
      const playlistSelection =
        media.isPlaylist && selectedPlaylistItems.length > 0 ? selectedPlaylistItems : undefined;
      const shouldZip = Boolean(
        media.isPlaylist && (downloadAsZip || (playlistSelection && playlistSelection.length > 1)),
      );

      if (mode === 'video' && selectedVideo) {
        const container = media.capabilities.hasFfmpeg ? outputContainer : selectedVideo.container;
        const payload: DownloadRequest = {
          url: media.url,
          mode: 'video',
          formatId: media.isPlaylist ? undefined : selectedVideo.formatId,
          height: selectedVideo.height,
          container,
          qualityLabel: selectedVideo.qualityLabel,
          subtitleLang: subtitleLang !== 'none' ? subtitleLang : undefined,
          embedMetadata,
          embedThumbnail,
          trimStart: trimStart.trim() || undefined,
          trimEnd: trimEnd.trim() || undefined,
          playlistItems: playlistSelection,
          downloadAsZip: shouldZip,
          title: media.title,
          thumbnail: media.thumbnail,
          directUrl: selectedVideo.directUrl,
        };
        const summary = `${selectedVideo.qualityLabel} · ${container.toUpperCase()} · ${selectedVideo.fps}fps${shouldZip ? ' · ZIP' : ''}`;
        onStartDownload(payload, summary);
      } else if (selectedAudio) {
        const payload: DownloadRequest = {
          url: media.url,
          mode: 'audio',
          audioFormat: selectedAudio.format,
          audioBitrate: selectedAudio.bitrate,
          embedMetadata,
          embedThumbnail: embedThumbnail && selectedAudio.format !== 'wav',
          trimStart: trimStart.trim() || undefined,
          trimEnd: trimEnd.trim() || undefined,
          playlistItems: playlistSelection,
          downloadAsZip: shouldZip,
          title: media.title,
          thumbnail: media.thumbnail,
          directUrl: selectedAudio.directUrl,
        };
        const summary = `${selectedAudio.lossless ? `${selectedAudio.format.toUpperCase()} Lossless` : `${selectedAudio.format.toUpperCase()} ${selectedAudio.bitrate} kbps`}${shouldZip ? ' · ZIP' : ''}`;
        onStartDownload(payload, summary);
      }
    };

    const playlistInvalid = media.isPlaylist && selectedPlaylistItems.length === 0;
    const canDownload =
      !isSubmitting &&
      !playlistInvalid &&
      ((mode === 'video' && Boolean(selectedVideo)) || (mode === 'audio' && Boolean(selectedAudio)));

    const ctaLabel = media.isPlaylist
      ? selectedPlaylistItems.length > 1 || downloadAsZip
        ? `Download ${selectedPlaylistItems.length} Items as ZIP`
        : selectedPlaylistItems.length === 1
          ? 'Download Selected Item'
          : 'Select Playlist Items'
      : mode === 'video' && selectedVideo
        ? `Download ${selectedVideo.qualityLabel} ${outputContainer.toUpperCase()}`
        : selectedAudio
          ? `Download ${selectedAudio.format.toUpperCase()}`
          : 'Download';

    return (
      <section
        aria-label="Format and quality selection"
        className="rounded-2xl border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#11182E]/75 p-5 sm:p-6 backdrop-blur-xl shadow-[0_18px_50px_-28px_rgba(15,23,42,0.2)] dark:shadow-[0_24px_60px_-28px_rgba(0,0,0,0.65)]"
      >
        {/* Top Control Bar: Video/Audio segmented tabs + container selector */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200/75 dark:border-white/[0.07]">
          <div
            role="tablist"
            aria-label="Media type"
            className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-white/[0.05] p-1 border border-slate-200/70 dark:border-white/[0.06]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'video'}
              disabled={media.videoFormats.length === 0}
              onClick={() => setMode('video')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                mode === 'video'
                  ? 'bg-white dark:bg-[#1B2545] text-slate-950 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FileVideo className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <span>Video ({media.videoFormats.length})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === 'audio'}
              disabled={media.audioFormats.length === 0}
              onClick={() => setMode('audio')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                mode === 'audio'
                  ? 'bg-white dark:bg-[#1B2545] text-slate-950 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FileAudio className="h-4 w-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Audio ({media.audioFormats.length})</span>
            </button>
          </div>

          {mode === 'video' && media.capabilities.hasFfmpeg && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Output container:</span>
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-white/[0.05] p-0.5 border border-slate-200/70 dark:border-white/[0.06]">
                {(['mp4', 'webm', 'mkv'] as VideoContainer[]).map((ext) => (
                  <button
                    key={ext}
                    type="button"
                    onClick={() => setOutputContainer(ext)}
                    className={`min-h-[32px] px-2.5 rounded-md font-mono font-medium uppercase transition-colors cursor-pointer ${
                      outputContainer === ext
                        ? 'bg-white dark:bg-[#1B2545] text-slate-950 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {ext}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'audio' && (
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-white/[0.05] p-0.5 border border-slate-200/70 dark:border-white/[0.06] text-xs">
              {(['all', 'mp3', 'm4a', 'opus', 'flac', 'wav'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setAudioFilter(fmt)}
                  className={`min-h-[32px] px-2.5 rounded-md font-medium uppercase transition-colors cursor-pointer ${
                    audioFilter === fmt
                      ? 'bg-white dark:bg-[#1B2545] text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {fmt === 'all' ? 'All' : fmt}
                </button>
              ))}
            </div>
          )}
        </div>

        {!media.capabilities.hasFfmpeg && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
          >
            {media.capabilities.ffmpegUnavailableReason ||
              'FFmpeg is not installed on this server, so Audio extraction (MP3/M4A/FLAC/WAV), HD stream merging, and clip trimming are temporarily disabled.'}
          </div>
        )}

        {/* Quality Option Grid with Staggered Entrance */}
        {mode === 'video' ? (
          media.videoFormats.length > 0 ? (
            <motion.div
              key="video-grid"
              variants={listVariants}
              initial="hidden"
              animate="visible"
              className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            >
              {media.videoFormats.map((option) => {
                const isSelected = selectedVideo?.id === option.id;
                return (
                  <motion.button
                    key={option.id}
                    variants={cardVariants}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.985 }}
                    type="button"
                    onClick={() => handleSelectVideo(option.id, option.container)}
                    aria-pressed={isSelected}
                    className={`group relative flex min-h-[88px] flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                      isSelected
                        ? 'border-violet-500 dark:border-cyan-400 bg-violet-500/[0.07] dark:bg-violet-500/[0.14] shadow-[0_0_24px_-6px_rgba(124,58,237,0.45)]'
                        : 'border-slate-200/90 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] hover:border-violet-400/60 dark:hover:border-cyan-400/40 hover:shadow-[0_0_22px_-8px_rgba(6,182,212,0.35)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-bold tracking-tight text-slate-950 dark:text-white tabular-nums">
                          {option.qualityLabel}
                        </span>
                        <span className="font-mono text-xs font-medium uppercase text-slate-500 dark:text-slate-400">
                          {option.container}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {option.recommended && (
                          <span className="rounded-md bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] px-2 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap">
                            Recommended
                          </span>
                        )}
                        <span
                          aria-hidden="true"
                          className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                            isSelected
                              ? 'border-violet-600 dark:border-cyan-400 bg-violet-600 dark:bg-cyan-400 text-white dark:text-slate-950'
                              : 'border-slate-300 dark:border-white/20'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>
                        {option.fps} fps
                        <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                        {option.hasAudio ? 'Video + Audio' : 'Auto-merged Audio'}
                      </span>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {formatBytes(option.fileSizeBytes)}
                      </span>
                    </div>
                  </motion.button>
                );
              })}
            </motion.div>
          ) : (
            <p className="mt-5 text-sm text-slate-500 dark:text-slate-400">
              No video streams found for this link. Switch to the Audio tab to download audio tracks.
            </p>
          )
        ) : (
          <motion.div
            key={`audio-grid-${audioFilter}`}
            variants={listVariants}
            initial="hidden"
            animate="visible"
            className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
          >
            {filteredAudioFormats.map((option) => {
              const isSelected = selectedAudio?.id === option.id;
              return (
                <motion.button
                  key={option.id}
                  variants={cardVariants}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.985 }}
                  type="button"
                  onClick={() => setSelectedAudioId(option.id)}
                  aria-pressed={isSelected}
                  className={`group relative flex min-h-[82px] flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                    isSelected
                      ? 'border-violet-500 dark:border-cyan-400 bg-violet-500/[0.07] dark:bg-violet-500/[0.14] shadow-[0_0_24px_-6px_rgba(124,58,237,0.45)]'
                      : 'border-slate-200/90 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] hover:border-violet-400/60 dark:hover:border-cyan-400/40 hover:shadow-[0_0_22px_-8px_rgba(6,182,212,0.35)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-base font-bold uppercase tracking-tight text-slate-950 dark:text-white">
                        {option.format}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {option.lossless ? 'Lossless' : `${option.bitrate} kbps`}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {option.recommended && (
                        <span className="rounded-md bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] px-2 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap">
                          Recommended
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                          isSelected
                            ? 'border-violet-600 dark:border-cyan-400 bg-violet-600 dark:bg-cyan-400 text-white dark:text-slate-950'
                            : 'border-slate-300 dark:border-white/20'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>{option.lossless ? 'Uncompressed / Studio' : 'FFmpeg Transcode'}</span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      ~{formatBytes(option.estimatedBytes)}
                    </span>
                  </div>
                </motion.button>
              );
            })}
          </motion.div>
        )}

        {/* Extras Accordion: Subtitles, Trim, Metadata */}
        <div className="mt-6 border-t border-slate-200/75 dark:border-white/[0.07] pt-4">
          <button
            type="button"
            onClick={() => setExtrasOpen((prev) => !prev)}
            aria-expanded={extrasOpen}
            className="flex w-full min-h-[44px] items-center justify-between text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-violet-500 dark:text-cyan-400" aria-hidden="true" />
              <span>Extras: Subtitles, Trim Clip &amp; Metadata</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${extrasOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          <AnimatePresence initial={false}>
            {extrasOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22 }}
                className="overflow-hidden"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 pb-2">
                  {/* Subtitles selector */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="subtitle-select"
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      <Subtitles className="h-3.5 w-3.5 text-violet-500 dark:text-cyan-400" aria-hidden="true" />
                      <span>Embed subtitles {mode === 'audio' ? '(video only)' : ''}</span>
                    </label>
                    <select
                      id="subtitle-select"
                      value={subtitleLang}
                      disabled={mode === 'audio' || media.subtitles.length === 0}
                      onChange={(e) => setSubtitleLang(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1020] px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-violet-500 focus:outline-none disabled:opacity-50"
                    >
                      <option value="none">
                        {media.subtitles.length === 0 ? 'No subtitles available' : 'None'}
                      </option>
                      {media.subtitles.map((sub) => (
                        <option key={sub.lang} value={sub.lang}>
                          {sub.name} ({sub.lang})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Clip Trimming */}
                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <Scissors className="h-3.5 w-3.5 text-violet-500 dark:text-cyan-400" aria-hidden="true" />
                      <span>
                        Trim clip{' '}
                        {media.duration ? `(0:00 – ${formatDuration(media.duration)})` : '(MM:SS)'}
                      </span>
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={trimStart}
                        onChange={(e) => setTrimStart(e.target.value)}
                        placeholder="Start 00:00"
                        aria-label="Trim start time"
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1020] px-3 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={trimEnd}
                        onChange={(e) => setTrimEnd(e.target.value)}
                        placeholder={media.duration ? `End ${formatDuration(media.duration)}` : 'End 01:30'}
                        aria-label="Trim end time"
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1020] px-3 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Metadata & Thumbnail checkboxes */}
                  <div className="space-y-2.5">
                    <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                      File tags &amp; artwork
                    </span>
                    <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={embedMetadata}
                        onChange={(e) => setEmbedMetadata(e.target.checked)}
                        className="h-4 w-4 rounded accent-violet-600 cursor-pointer"
                      />
                      <span>Embed title &amp; artist metadata</span>
                    </label>
                    <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={embedThumbnail}
                        disabled={mode === 'audio' && selectedAudio?.format === 'wav'}
                        onChange={(e) => setEmbedThumbnail(e.target.checked)}
                        className="h-4 w-4 rounded accent-violet-600 cursor-pointer disabled:opacity-50"
                      />
                      <span>Embed cover thumbnail</span>
                    </label>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer CTA row */}
        <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 border-t border-slate-200/75 dark:border-white/[0.07] pt-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <span>High-speed 8-thread fragment transfer</span>
            {media.capabilities.hasAria2c && (
              <>
                <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                <span>aria2c accelerated</span>
              </>
            )}
            <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
            <span>Temp files auto-deleted after 30 min</span>
          </div>

          <RippleButton
            variant="primary"
            size="lg"
            disabled={!canDownload}
            onClick={handleDownloadClick}
            className="w-full sm:w-auto min-w-[220px]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{isSubmitting ? 'Starting...' : ctaLabel}</span>
          </RippleButton>
        </div>
      </section>
    );
  },
);

QualitySelector.displayName = 'QualitySelector';
