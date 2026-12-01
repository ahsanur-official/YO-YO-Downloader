import { CheckSquare, Film, ImageDown, ListVideo, Square } from 'lucide-react';
import { motion } from 'motion/react';
import React, { useState } from 'react';
import { getThumbnailDownloadUrl, triggerBrowserDownload } from '../lib/api';
import { formatDuration, formatViewCount, isSafeHttpUrl } from '../lib/format';
import type { MediaInfo } from '../types/media';
import { RippleButton } from './RippleButton';

interface MediaPreviewProps {
  media: MediaInfo;
  selectedPlaylistItems: number[];
  onChangePlaylistItems: (items: number[]) => void;
  downloadAsZip: boolean;
  onChangeDownloadAsZip: (zip: boolean) => void;
}

export const MediaPreview: React.FC<MediaPreviewProps> = ({
  media,
  selectedPlaylistItems,
  onChangePlaylistItems,
  downloadAsZip,
  onChangeDownloadAsZip,
}) => {
  const [thumbFailed, setThumbFailed] = useState(false);
  const safeThumb = isSafeHttpUrl(media.thumbnail) && !thumbFailed ? media.thumbnail : null;
  const viewsText = formatViewCount(media.viewCount);

  const toggleEntry = (index: number) => {
    if (selectedPlaylistItems.includes(index)) {
      onChangePlaylistItems(selectedPlaylistItems.filter((i) => i !== index));
    } else {
      onChangePlaylistItems([...selectedPlaylistItems, index].sort((a, b) => a - b));
    }
  };

  const selectAll = () => {
    onChangePlaylistItems(media.playlistEntries.map((e) => e.index));
  };

  const clearAll = () => {
    onChangePlaylistItems([]);
  };

  const handleDownloadThumbnail = () => {
    if (!isSafeHttpUrl(media.thumbnail)) return;
    triggerBrowserDownload(getThumbnailDownloadUrl(media.thumbnail, media.title));
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 24, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      aria-label="Media preview"
      className="rounded-2xl border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#11182E]/75 p-5 sm:p-6 backdrop-blur-xl shadow-[0_18px_50px_-28px_rgba(15,23,42,0.2)] dark:shadow-[0_24px_60px_-28px_rgba(0,0,0,0.65)]"
    >
      <div className="grid grid-cols-1 md:grid-cols-[310px_1fr] gap-6 items-center">
        {/* Thumbnail with measured dark scrim and fallback */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-gradient-to-br from-violet-950/60 via-slate-900 to-cyan-950/60">
          {safeThumb ? (
            <img
              src={safeThumb}
              alt={media.title}
              referrerPolicy="no-referrer"
              onError={() => setThumbFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-slate-300">
              <Film className="h-8 w-8 text-cyan-400/80" aria-hidden="true" />
              <span className="line-clamp-2 text-xs font-medium">{media.title}</span>
            </div>
          )}

          {/* Measured contrast scrim for duration & playlist indicator */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2 font-mono text-xs font-medium tabular-nums text-white">
            {media.isPlaylist && (
              <span className="rounded-md bg-black/75 px-2 py-0.5 backdrop-blur-sm">
                {media.playlistCount} items
              </span>
            )}
            {media.duration !== null && (
              <span className="rounded-md bg-black/75 px-2 py-0.5 backdrop-blur-sm">
                {formatDuration(media.duration)}
              </span>
            )}
          </div>
        </div>

        {/* Details */}
        <div className="min-w-0 space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold leading-snug text-slate-950 dark:text-white line-clamp-2">
            {media.title}
          </h2>

          {/* Clean unboxed typographic metadata */}
          <div className="flex flex-wrap items-center gap-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            <span className="font-medium text-slate-800 dark:text-slate-200">{media.uploader}</span>
            <span aria-hidden="true" className="mx-2 opacity-40">·</span>
            <span>{media.platform}</span>
            {media.duration !== null && (
              <>
                <span aria-hidden="true" className="mx-2 opacity-40">·</span>
                <span className="font-mono tabular-nums">{formatDuration(media.duration)}</span>
              </>
            )}
            {viewsText && (
              <>
                <span aria-hidden="true" className="mx-2 opacity-40">·</span>
                <span className="tabular-nums">{viewsText}</span>
              </>
            )}
          </div>

          {/* Direct actions */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isSafeHttpUrl(media.thumbnail) && (
              <RippleButton
                variant="secondary"
                size="sm"
                onClick={handleDownloadThumbnail}
                aria-label="Download cover thumbnail image"
              >
                <ImageDown className="h-4 w-4" aria-hidden="true" />
                <span>Download Thumbnail</span>
              </RippleButton>
            )}

            {!media.capabilities.hasFfmpeg && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                FFmpeg not detected on server — audio conversion and stream merging are limited.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Playlist Item Selector */}
      {media.isPlaylist && media.playlistEntries.length > 0 && (
        <div className="mt-6 border-t border-slate-200/80 dark:border-white/[0.08] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <ListVideo className="h-4 w-4 text-violet-500 dark:text-cyan-400" aria-hidden="true" />
              <span className="tabular-nums">
                Playlist items ({selectedPlaylistItems.length} of {media.playlistEntries.length} selected)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={downloadAsZip}
                  onChange={(e) => onChangeDownloadAsZip(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-white/20 accent-violet-600 cursor-pointer"
                />
                <span>Package as ZIP archive</span>
              </label>

              <span aria-hidden="true" className="text-slate-300 dark:text-white/15">|</span>

              <button
                type="button"
                onClick={selectAll}
                className="font-medium text-violet-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={clearAll}
                className="font-medium text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.06] rounded-xl border border-slate-200/80 dark:border-white/[0.07]">
            {media.playlistEntries.map((entry) => {
              const checked = selectedPlaylistItems.includes(entry.index);
              return (
                <button
                  key={`${entry.index}-${entry.id}`}
                  type="button"
                  onClick={() => toggleEntry(entry.index)}
                  aria-pressed={checked}
                  className={`flex w-full min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                    checked
                      ? 'bg-violet-500/[0.08] dark:bg-violet-500/[0.12] text-slate-950 dark:text-white'
                      : 'hover:bg-slate-100/70 dark:hover:bg-white/[0.04] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-violet-600 dark:text-cyan-400" aria-hidden="true" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    )}
                    <span className="font-mono text-xs tabular-nums text-slate-400 w-6 shrink-0">
                      {String(entry.index).padStart(2, '0')}
                    </span>
                    <span className="truncate">{entry.title}</span>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {formatDuration(entry.duration)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </motion.section>
  );
};
