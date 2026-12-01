import { Download, Share, Smartphone, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const LOGO_SRC = '/src/assets/images/yoyo_downloader_logo_1796119217594.jpg';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Install YO YO Downloader app"
        className="inline-flex min-h-[38px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] px-3 sm:px-3.5 text-xs font-semibold text-white shadow-[0_8px_22px_-8px_rgba(124,58,237,0.7)] hover:brightness-110 active:scale-[0.98] transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Install</span>
        <span className="hidden sm:inline">App</span>
      </button>

      <AnimatePresence>
        {showGuide && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowGuide(false)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11182E] p-5 sm:p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src={LOGO_SRC}
                    alt="YO YO Downloader logo"
                    referrerPolicy="no-referrer"
                    className="h-11 w-11 rounded-xl object-cover ring-1 ring-white/15"
                  />
                  <div>
                    <h3
                      id="pwa-install-guide-title"
                      className="text-base font-semibold text-slate-950 dark:text-white"
                    >
                      Install YO YO Downloader
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Add to your home screen for app mode
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {isIOS ? (
                <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300 text-justify [text-align-last:left]">
                  <p className="flex items-start gap-2.5">
                    <Share className="mt-0.5 h-4 w-4 shrink-0 text-cyan-500" aria-hidden="true" />
                    <span>
                      Tap the <strong className="text-slate-900 dark:text-white">Share</strong> button in your Safari toolbar, then scroll down and select{' '}
                      <strong className="text-slate-900 dark:text-white">Add to Home Screen</strong>.
                    </span>
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300 text-justify [text-align-last:left]">
                  <p className="flex items-start gap-2.5">
                    <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-violet-500 dark:text-cyan-400" aria-hidden="true" />
                    <span>
                      Open your browser menu (Chrome, Edge, or Brave) and tap{' '}
                      <strong className="text-slate-900 dark:text-white">Install app</strong> or{' '}
                      <strong className="text-slate-900 dark:text-white">Add to Home screen</strong>. On desktop, click the install icon in the address bar.
                    </span>
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-slate-900/5 dark:bg-white/[0.08] text-sm font-medium text-slate-900 dark:text-white hover:bg-slate-900/10 dark:hover:bg-white/[0.14] transition-colors cursor-pointer"
              >
                Got it
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
