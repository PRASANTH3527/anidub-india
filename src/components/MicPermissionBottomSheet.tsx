import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Mic, MicOff, Settings, RefreshCw, AlertCircle, Info } from 'lucide-react';

export interface MicPermissionBottomSheetProps {
  isOpen: boolean;
  isPermanentlyBlocked: boolean;
  onClose: () => void;
  onAllow: () => void;
}

export const MicPermissionBottomSheet: React.FC<MicPermissionBottomSheetProps> = ({
  isOpen,
  isPermanentlyBlocked,
  onClose,
  onAllow,
}) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Microphone permission"
            data-testid="mic-permission-sheet"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 220 }}
            className="fixed bottom-0 left-0 right-0 z-[101] bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] rounded-t-3xl p-6 sm:p-8 shadow-2xl text-[var(--text-primary)] max-w-2xl mx-auto"
          >
            <div className="w-12 h-1.5 bg-[var(--border-subtle)] rounded-full mx-auto mb-5" />

            <div className="flex flex-col items-center text-center space-y-3.5 mb-6">
              <div
                className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
                  isPermanentlyBlocked
                    ? 'bg-red-500/10 border-red-500/35 text-red-500'
                    : 'bg-[var(--accent-primary)]/12 border-[var(--accent-primary)]/35 text-[var(--accent-primary)]'
                }`}
              >
                {isPermanentlyBlocked ? <MicOff size={28} /> : <Mic size={28} />}
              </div>
              <div className="space-y-1.5 px-2">
                <h2 className="text-lg sm:text-xl font-extrabold text-[var(--text-primary)] tracking-tight">
                  {isPermanentlyBlocked ? 'Microphone Access Blocked' : 'Enable Voice Search'}
                </h2>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-sm">
                  {isPermanentlyBlocked
                    ? "To search anime by voice, open your browser's site permissions in the address bar and allow Microphone access."
                    : 'Allow microphone access to speak anime titles and filter the catalog immediately.'}
                </p>
              </div>
            </div>

            {isPermanentlyBlocked ? (
              <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] mb-6">
                <div className="w-9 h-9 rounded-xl bg-[var(--accent-primary)]/12 flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                  <Settings size={18} />
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] font-medium">
                  Once you enable Microphone access in browser settings, tap Retry below.
                </p>
              </div>
            ) : (
              <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] mb-6">
                <Info size={18} className="text-[var(--accent-primary)] shrink-0 mt-0.5" />
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  We only listen when you tap the microphone. Speech is processed by your browser and never stored on our servers.
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] px-5 py-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/80 text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer border border-[var(--border-subtle)] order-2 sm:order-1"
              >
                Maybe Later
              </button>
              <button
                type="button"
                onClick={onAllow}
                className="flex-1 min-h-[44px] px-5 py-3 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer order-1 sm:order-2"
              >
                {isPermanentlyBlocked ? <RefreshCw size={17} /> : <Mic size={17} />}
                <span>{isPermanentlyBlocked ? 'Retry Voice Search' : 'Allow & Listen'}</span>
              </button>
            </div>

            <div className="mt-5 flex items-center gap-1.5 justify-center text-[11px] text-[var(--text-secondary)] font-medium">
              <AlertCircle size={12} />
              <span>Microphone permissions are managed securely by your browser.</span>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
