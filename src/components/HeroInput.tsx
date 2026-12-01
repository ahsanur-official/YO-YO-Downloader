import { AlertCircle, ClipboardPaste, Download, Link2, Loader2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useCallback, useState } from 'react';
import { looksLikeUrl } from '../lib/format';
import { RippleButton } from './RippleButton';

interface HeroInputProps {
  url: string;
  onUrlChange: (value: string) => void;
  onSubmit: (explicitUrl?: string) => void;
  isLoading: boolean;
  error: { message: string; code?: string } | null;
  onDismissError: () => void;
}

export const HeroInput: React.FC<HeroInputProps> = ({
  url,
  onUrlChange,
  onSubmit,
  isLoading,
  error,
  onDismissError,
}) => {
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);

  const handlePasteClick = useCallback(async () => {
    setClipboardHint(null);
    if (!navigator.clipboard?.readText) {
      setClipboardHint('Use Ctrl+V or Cmd+V inside the link box to paste.');
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setClipboardHint('Your clipboard is empty.');
        return;
      }
      onUrlChange(text);
      if (looksLikeUrl(text)) {
        onSubmit(text);
      }
    } catch {
      setClipboardHint('Clipboard access was blocked. Press Ctrl+V or Cmd+V in the box.');
    }
  }, [onUrlChange, onSubmit]);

  const handleInputPaste = useCallback(
    (e: React.ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData.getData('text').trim();
      if (looksLikeUrl(pasted)) {
        e.preventDefault();
        setClipboardHint(null);
        onUrlChange(pasted);
        onSubmit(pasted);
      }
    },
    [onUrlChange, onSubmit],
  );

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setClipboardHint(null);
    onSubmit();
  };

  const errorHeading =
    error?.code === 'DRM_PROTECTED'
      ? 'Protected Content'
      : error?.code === 'YOUTUBE_BOT_CHECK'
        ? 'YouTube Server Verification Required'
        : error?.code === 'BACKEND_NOT_CONNECTED'
          ? 'Backend Server Needed'
          : error?.code === 'FFMPEG_MISSING'
            ? 'FFmpeg Required'
            : error?.code === 'NETWORK_ERROR'
              ? 'Connection Issue'
              : 'Unable to Fetch Link';

  return (
    <section className="relative overflow-hidden pt-8 pb-8 sm:pt-14 sm:pb-12">
      {/* Animated atmospheric violet-to-cyan gradient backdrop */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="animate-gradient-drift absolute -top-24 left-1/2 h-[320px] sm:h-[360px] w-[540px] sm:w-[720px] -translate-x-1/2 rounded-full bg-gradient-to-r from-[#7C3AED]/25 via-indigo-500/20 to-[#06B6D4]/25 dark:from-[#7C3AED]/30 dark:via-indigo-500/20 dark:to-[#06B6D4]/28 blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="relative mx-auto max-w-4xl px-4 sm:px-6 text-center"
      >
        <h1 className="mx-auto max-w-2xl text-[1.85rem] leading-[1.18] sm:text-5xl sm:leading-[1.12] font-bold tracking-tight text-slate-950 dark:text-white [text-wrap:balance]">
          Download video and audio in{' '}
          <span className="bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] bg-clip-text text-transparent">
            original quality
          </span>
        </h1>

        <p className="mx-auto mt-3.5 max-w-xl text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300 text-justify [text-align-last:center]">
          Paste any supported link to inspect real resolutions up to 8K, extract lossless audio, trim exact timestamps, embed subtitles, or archive playlists cleanly on mobile and desktop.
        </p>

        {/* Glassmorphic URL Input Card */}
        <form
          onSubmit={handleFormSubmit}
          className="mt-6 sm:mt-8 rounded-2xl border border-slate-200/90 dark:border-white/[0.1] bg-white/85 dark:bg-[#11182E]/80 p-2.5 sm:p-3 backdrop-blur-xl shadow-[0_20px_60px_-24px_rgba(124,58,237,0.28)] dark:shadow-[0_24px_70px_-24px_rgba(124,58,237,0.4)] transition-shadow focus-within:border-violet-500/60 dark:focus-within:border-cyan-400/50 focus-within:shadow-[0_24px_70px_-20px_rgba(6,182,212,0.35)]"
        >
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex flex-1 items-center">
              <Link2
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 h-5 w-5 text-slate-400 dark:text-slate-500"
              />
              <input
                type="url"
                inputMode="url"
                value={url}
                onChange={(e) => {
                  setClipboardHint(null);
                  onUrlChange(e.target.value);
                }}
                onPaste={handleInputPaste}
                placeholder="Paste a video or audio link..."
                aria-label="Media URL"
                autoComplete="off"
                spellCheck={false}
                className="min-h-[48px] sm:min-h-[50px] w-full rounded-xl bg-transparent pl-11 pr-10 text-base text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
              {url && (
                <button
                  type="button"
                  onClick={() => {
                    onUrlChange('');
                    onDismissError();
                  }}
                  aria-label="Clear URL"
                  className="absolute right-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
              <RippleButton
                type="button"
                variant="secondary"
                size="lg"
                onClick={handlePasteClick}
                aria-label="Paste URL from clipboard"
                className="w-full sm:w-auto"
              >
                <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                <span>Paste</span>
              </RippleButton>

              <RippleButton
                type="submit"
                variant="primary"
                size="lg"
                disabled={isLoading || !url.trim()}
                aria-label="Download media"
                className="w-full sm:w-auto sm:min-w-[144px]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Loading...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Download</span>
                  </>
                )}
              </RippleButton>
            </div>
          </div>
        </form>

        {/* Quiet unboxed metadata line */}
        <p className="mt-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          <span>YouTube</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>Vimeo</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>TikTok</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>Instagram</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>X / Twitter</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>Facebook</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>SoundCloud</span>
          <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
          <span>1,000+ sites</span>
        </p>

        {clipboardHint && (
          <p role="status" className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            {clipboardHint}
          </p>
        )}

        {/* Friendly Error Callout */}
        <AnimatePresence>
          {error && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="mt-5 flex items-start justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3.5 text-left text-sm text-rose-700 dark:text-rose-200"
            >
              <div className="flex items-start gap-3 min-w-0">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-500 dark:text-rose-400" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium text-rose-800 dark:text-rose-100">{errorHeading}</p>
                  <p className="mt-1 text-xs sm:text-sm leading-relaxed text-rose-700/90 dark:text-rose-200/90 text-justify [text-align-last:left]">
                    {error.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss error"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </section>
  );
};
