import React from 'react';
import { motion } from 'motion/react';
import { Mic, Square, X } from 'lucide-react';

export interface VoiceVisualizerProps {
  isListening: boolean;
  transcript?: string;
  languageLabel?: string;
  onClose?: () => void;
}

const WAVE_BAR_SPECS = [
  { max: 18, duration: 0.42 },
  { max: 28, duration: 0.56 },
  { max: 22, duration: 0.48 },
  { max: 32, duration: 0.52 },
  { max: 24, duration: 0.44 },
  { max: 34, duration: 0.6 },
  { max: 26, duration: 0.46 },
  { max: 30, duration: 0.54 },
  { max: 20, duration: 0.45 },
  { max: 32, duration: 0.58 },
  { max: 24, duration: 0.49 },
  { max: 18, duration: 0.41 },
];

export const VoiceVisualizer: React.FC<VoiceVisualizerProps> = ({
  isListening,
  transcript,
  languageLabel,
  onClose,
}) => {
  if (!isListening) return null;

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-[99] bg-black/50 backdrop-blur-[2px]"
      />

      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Voice search listening"
        aria-live="polite"
        data-testid="voice-search-visualizer"
        initial={{ opacity: 0, y: 18, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.96 }}
        className="fixed bottom-20 md:bottom-8 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-32px)] max-w-md"
      >
        <div className="bg-[var(--bg-surface)] border border-[var(--accent-primary)]/45 rounded-2xl p-5 sm:p-6 shadow-2xl flex flex-col items-center gap-4 relative">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel voice search"
            data-testid="voice-search-close-btn"
            className="absolute top-3 right-3 w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)]/15 text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>

          <div className="relative mt-1">
            <motion.div
              animate={{ scale: [1, 1.65, 1], opacity: [0.45, 0, 0.45] }}
              transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute inset-0 rounded-full bg-[var(--accent-primary)]/35"
            />
            <motion.div
              animate={{ scale: [1, 2.15, 1], opacity: [0.28, 0, 0.28] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0.35, ease: 'easeInOut' }}
              className="absolute inset-0 rounded-full bg-[var(--accent-primary)]/20"
            />
            <div className="relative w-16 h-16 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] flex items-center justify-center shadow-lg">
              <motion.div
                animate={{ scale: [1, 1.12, 1] }}
                transition={{ duration: 0.5, repeat: Infinity, ease: 'easeInOut' }}
              >
                <Mic size={26} strokeWidth={2.4} />
              </motion.div>
            </div>
          </div>

          <div className="text-center space-y-1.5 w-full">
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[var(--accent-primary)]">
              Listening…
            </p>
            <div className="min-h-[2.75rem] flex items-center justify-center px-3">
              <p
                data-testid="voice-search-transcript"
                className="text-[var(--text-primary)] text-base font-bold line-clamp-2 leading-snug"
              >
                {transcript ? `"${transcript}"` : 'Say an anime title, like “Solo Leveling” or “Demon Slayer”'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-1.5 h-9" aria-hidden="true">
            {WAVE_BAR_SPECS.map((bar, idx) => (
              <motion.div
                key={`wave-${idx}`}
                animate={{ height: [8, bar.max, 8] }}
                transition={{
                  duration: bar.duration,
                  repeat: Infinity,
                  ease: 'easeInOut',
                  delay: idx * 0.04,
                }}
                className="w-1 rounded-full bg-[var(--accent-primary)]/85"
              />
            ))}
          </div>

          <div className="w-full pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
              {languageLabel ? `Voice: ${languageLabel}` : 'Tap Stop when done'}
            </span>
            <button
              type="button"
              onClick={onClose}
              data-testid="voice-search-stop-btn"
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Square size={12} className="fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
};
