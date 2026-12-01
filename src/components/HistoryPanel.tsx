import { Clock, Film, RotateCw, Search, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useMemo, useState } from 'react';
import { formatBytes, formatRelativeDate, isSafeHttpUrl } from '../lib/format';
import type { HistoryItem } from '../types/media';
import { RippleButton } from './RippleButton';

interface HistoryPanelProps {
  items: HistoryItem[];
  onDownloadAgain: (item: HistoryItem) => void;
  onRemoveItem: (id: string) => void;
  onClearAll: () => void;
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
  items,
  onDownloadAgain,
  onRemoveItem,
  onClearAll,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.uploader.toLowerCase().includes(q) ||
        i.qualitySummary.toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <section aria-label="Download history" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 dark:text-white">
            Download History
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Stored locally in your browser. Re-download any item with one click.
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-60">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter history..."
                aria-label="Filter download history"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white/80 dark:bg-[#11182E]/80 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={onClearAll}
              className="min-h-[40px] px-3 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300/90 dark:border-white/[0.1] bg-white/50 dark:bg-[#11182E]/40 p-7 sm:p-10 text-center">
          <Clock className="mx-auto h-6 w-6 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            No completed downloads yet
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400 text-justify [text-align-last:center]">
            Completed video and audio downloads are saved automatically in your browser so you can re-download your favorite clips anytime with a single tap.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/60 dark:bg-[#11182E]/50 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No history entries match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="divide-y divide-slate-200/75 dark:divide-white/[0.07] rounded-2xl border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#11182E]/75 backdrop-blur-xl overflow-hidden">
          <AnimatePresence initial={false}>
            {filtered.map((item) => {
              const safeThumb = isSafeHttpUrl(item.thumbnail) ? item.thumbnail : null;
              return (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 hover:bg-slate-50/80 dark:hover:bg-white/[0.025] transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-900">
                      {safeThumb ? (
                        <img
                          src={safeThumb}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-400">
                          <Film className="h-4 w-4" aria-hidden="true" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-medium text-slate-950 dark:text-white">
                        {item.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        <span>{item.uploader}</span>
                        <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                        <span>{item.qualitySummary}</span>
                        {item.fileSize ? (
                          <>
                            <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                            <span className="font-mono tabular-nums">{formatBytes(item.fileSize)}</span>
                          </>
                        ) : null}
                        <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                        <span className="tabular-nums">{formatRelativeDate(item.completedAt)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <RippleButton
                      variant="secondary"
                      size="sm"
                      onClick={() => onDownloadAgain(item)}
                      aria-label={`Download ${item.title} again`}
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download again</span>
                    </RippleButton>

                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`Remove ${item.title} from history`}
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] hover:text-rose-500 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
};

export default HistoryPanel;
