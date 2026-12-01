import { ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect } from 'react';
import { RippleButton } from './RippleButton';

interface LegalModalProps {
  open: boolean;
  onAccept: () => void;
  onCancel: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({ open, onAccept, onCancel }) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-notice-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          onClick={onCancel}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11182E] p-6 shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#7C3AED]/15 to-[#06B6D4]/15 text-violet-600 dark:text-cyan-400">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 id="legal-notice-title" className="text-base font-semibold text-slate-950 dark:text-white">
                Before Your First Download
              </h2>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300 text-justify [text-align-last:left]">
              Download only content you own, that is free to use, or that you have permission to download. Respect each platform&apos;s Terms of Service and copyright law.
            </p>

            <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400 text-justify [text-align-last:left]">
              YO YO Downloader does not bypass DRM or download encrypted subscription streams. Temporary server files are automatically deleted after 30 minutes.
            </p>

            <div className="mt-6 flex items-center justify-end gap-3">
              <RippleButton variant="ghost" size="md" onClick={onCancel}>
                Cancel
              </RippleButton>
              <RippleButton variant="primary" size="md" onClick={onAccept}>
                I Understand &amp; Continue
              </RippleButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
