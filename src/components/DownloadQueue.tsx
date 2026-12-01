import confetti from 'canvas-confetti';
import {
  AlertTriangle,
  Download,
  Film,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect, useRef } from 'react';
import { getFileDownloadUrl, triggerBrowserDownload } from '../lib/api';
import { formatBytes, isSafeHttpUrl } from '../lib/format';
import type { QueueItem } from '../types/media';
import { RippleButton } from './RippleButton';

interface DownloadQueueProps {
  items: QueueItem[];
  onPause: (jobId: string) => void;
  onResume: (jobId: string) => void;
  onCancel: (jobId: string) => void;
  onRetry: (item: QueueItem) => void;
  onRemove: (jobId: string) => void;
  onClearFinished: () => void;
}

const SuccessCheckmark: React.FC = () => (
  <motion.svg
    initial={{ scale: 0.7, opacity: 0 }}
    animate={{ scale: 1, opacity: 1 }}
    transition={{ type: 'spring', stiffness: 320, damping: 20 }}
    viewBox="0 0 24 24"
    className="h-5 w-5 text-emerald-500 dark:text-emerald-400 shrink-0"
    fill="none"
    aria-hidden="true"
  >
    <motion.circle
      cx="12"
      cy="12"
      r="10"
      stroke="currentColor"
      strokeWidth="2"
      initial={{ pathLength: 0 }}
      animate={{ pathLength: 1 }}
      transition={{ duration: 0.35 }}
    />
    <motion.path
      d="M7.5 12.5l3 3 6-6.5"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      initial={{ pathLength: 0 }}
      animate={{ pathLength: 1 }}
      transition={{ duration: 0.3, delay: 0.2 }}
    />
  </motion.svg>
);

const QueueCard: React.FC<{
  item: QueueItem;
  onPause: (jobId: string) => void;
  onResume: (jobId: string) => void;
  onCancel: (jobId: string) => void;
  onRetry: (item: QueueItem) => void;
  onRemove: (jobId: string) => void;
}> = ({ item, onPause, onResume, onCancel, onRetry, onRemove }) => {
  const celebratedRef = useRef(false);
  const { progress } = item;
  const isCompleted = progress.status === 'completed';
  const isActive =
    progress.status === 'queued' ||
    progress.status === 'downloading' ||
    progress.status === 'processing';
  const isPaused = progress.status === 'paused';
  const isError = progress.status === 'error';
  const isCancelled = progress.status === 'cancelled';

  useEffect(() => {
    if (isCompleted && !celebratedRef.current) {
      celebratedRef.current = true;
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!reducedMotion) {
        void confetti({
          particleCount: 48,
          spread: 62,
          origin: { y: 0.72 },
          colors: ['#7C3AED', '#06B6D4', '#34D399', '#A78BFA'],
          disableForReducedMotion: true,
        });
      }
    }
  }, [isCompleted]);

  const safeThumb = isSafeHttpUrl(item.thumbnail) ? item.thumbnail : null;
  const percentDisplay = Math.min(100, Math.max(0, Math.round(progress.percent)));

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, y: -10 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-2xl border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#11182E]/75 p-4 sm:p-5 backdrop-blur-xl"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        {/* Compact Thumbnail */}
        <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-slate-900">
          {safeThumb ? (
            <img
              src={safeThumb}
              alt={item.title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-slate-400">
              <Film className="h-5 w-5" aria-hidden="true" />
            </div>
          )}
        </div>

        {/* Content & Progress */}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {isCompleted && <SuccessCheckmark />}
                {isError && (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
                )}
                <h3 className="truncate text-sm sm:text-base font-semibold text-slate-950 dark:text-white">
                  {item.title}
                </h3>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                <span>{item.qualitySummary}</span>
                <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                <span>{progress.stage}</span>
                {progress.fileSize ? (
                  <>
                    <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                    <span className="font-mono tabular-nums">{formatBytes(progress.fileSize)}</span>
                  </>
                ) : null}
              </p>
            </div>

            <div className="text-right font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
              {isError ? 'Failed' : isCancelled ? 'Cancelled' : `${percentDisplay}%`}
            </div>
          </div>

          {/* Animated Gradient Progress Bar with Shimmer */}
          <div
            role="progressbar"
            aria-valuenow={percentDisplay}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Download progress for ${item.title}`}
            className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]"
          >
            <motion.div
              className={`relative h-full rounded-full ${
                isError
                  ? 'bg-rose-500'
                  : isCompleted
                    ? 'bg-gradient-to-r from-emerald-500 to-cyan-500'
                    : isPaused
                      ? 'bg-amber-500'
                      : 'bg-gradient-to-r from-[#7C3AED] to-[#06B6D4]'
              }`}
              initial={{ width: '0%' }}
              animate={{ width: `${percentDisplay}%` }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="animate-progress-shimmer absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                />
              )}
            </motion.div>
          </div>

          {/* Metrics + Action Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {isError ? (
                <span className="font-sans text-rose-600 dark:text-rose-400">{progress.error}</span>
              ) : isCompleted ? (
                <span className="font-sans text-emerald-600 dark:text-emerald-400">
                  Completed — file ready to save (auto-deletes in 30 min)
                </span>
              ) : isCancelled ? (
                <span className="font-sans">Download cancelled</span>
              ) : (
                <>
                  <span>Speed: {progress.speed || '—'}</span>
                  <span aria-hidden="true" className="mx-2 opacity-40">·</span>
                  <span>ETA: {progress.eta || '—'}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {progress.status === 'downloading' && !item.request.directUrl && (
                <RippleButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onPause(item.jobId)}
                  aria-label="Pause download"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </RippleButton>
              )}

              {isPaused && !item.request.directUrl && (
                <RippleButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onResume(item.jobId)}
                  aria-label="Resume download"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Resume</span>
                </RippleButton>
              )}

              {(isActive || isPaused) && (
                <RippleButton
                  variant="danger"
                  size="sm"
                  onClick={() => onCancel(item.jobId)}
                  aria-label="Cancel download"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </RippleButton>
              )}

              {(isError || isCancelled) && (
                <RippleButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onRetry(item)}
                  aria-label="Retry download"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </RippleButton>
              )}

              {isCompleted && (
                <RippleButton
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      item.blobUrl || getFileDownloadUrl(item.jobId),
                      progress.filename || undefined,
                    )
                  }
                  aria-label={`Save ${progress.filename || item.title}`}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save File</span>
                </RippleButton>
              )}

              {(isCompleted || isError || isCancelled) && (
                <button
                  type="button"
                  onClick={() => onRemove(item.jobId)}
                  aria-label="Remove from queue"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.article>
  );
};

export const DownloadQueue: React.FC<DownloadQueueProps> = ({
  items,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onRemove,
  onClearFinished,
}) => {
  const hasFinished = items.some(
    (i) =>
      i.progress.status === 'completed' ||
      i.progress.status === 'error' ||
      i.progress.status === 'cancelled',
  );

  return (
    <section aria-label="Download queue" className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 dark:text-white">
            Download Queue
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {items.length === 0
              ? 'No active downloads yet.'
              : `${items.length} ${items.length === 1 ? 'item' : 'items'} in queue · Concurrent streaming enabled`}
          </p>
        </div>

        {hasFinished && (
          <button
            type="button"
            onClick={onClearFinished}
            className="min-h-[36px] px-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
          >
            Clear finished
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300/90 dark:border-white/[0.1] bg-white/50 dark:bg-[#11182E]/40 p-7 sm:p-10 text-center">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Your download queue is empty
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400 text-justify [text-align-last:center]">
            Paste a video or audio URL on the Download tab and choose any available quality or audio format to start concurrent downloads with live speed and ETA tracking.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence mode="popLayout">
            {items.map((item) => (
              <QueueCard
                key={item.jobId}
                item={item}
                onPause={onPause}
                onResume={onResume}
                onCancel={onCancel}
                onRetry={onRetry}
                onRemove={onRemove}
              />
            ))}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
};

export default DownloadQueue;
