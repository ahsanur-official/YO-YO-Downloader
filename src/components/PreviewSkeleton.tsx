import React from 'react';

export const PreviewSkeleton: React.FC = () => {
  return (
    <div
      aria-busy="true"
      aria-label="Loading media details"
      className="mx-auto max-w-5xl px-4 sm:px-6 space-y-6"
    >
      {/* Preview Card Skeleton */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#11182E]/75 p-5 sm:p-6 backdrop-blur-xl">
        <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-6 items-center">
          <div className="aspect-video w-full rounded-xl bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
          <div className="space-y-3.5">
            <div className="h-6 w-4/5 rounded-lg bg-slate-200 dark:bg-white/[0.08] animate-pulse" />
            <div className="h-6 w-2/5 rounded-lg bg-slate-200 dark:bg-white/[0.06] animate-pulse" />
            <div className="flex items-center gap-3 pt-1">
              <div className="h-4 w-28 rounded bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
              <div className="h-4 w-20 rounded bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
              <div className="h-4 w-16 rounded bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
            </div>
            <div className="pt-2 flex gap-3">
              <div className="h-10 w-36 rounded-xl bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
            </div>
          </div>
        </div>
      </div>

      {/* Format Grid Skeleton */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#11182E]/75 p-5 sm:p-6 backdrop-blur-xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="h-10 w-52 rounded-xl bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
          <div className="h-5 w-32 rounded bg-slate-200 dark:bg-white/[0.07] animate-pulse" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl bg-slate-200/80 dark:bg-white/[0.06] animate-pulse"
            />
          ))}
        </div>
      </div>
    </div>
  );
};
