import { useState, useRef, useCallback, useEffect } from 'react';
import {
  extractSpeechTranscript,
  getSpeechRecognitionConstructor,
  mapVoiceSearchError,
  resolveSpeechRecognitionLang,
  type SpeechRecognitionLike,
} from '../utils/voiceSearch';

export interface UseVoiceSearchOptions {
  /** UI locale code (e.g. 'en', 'ta', 'hi') or BCP-47 tag (e.g. 'en-IN') */
  locale?: string;
  /** Called immediately on interim and final speech recognition results */
  onTranscript: (cleanedQuery: string, meta: { isFinal: boolean; raw: string }) => void;
  /** Optional callback for recoverable errors (no-speech, audio-capture, network, etc.) */
  onError?: (message: string) => void;
  /** Optional callback when browser lacks Web Speech API support */
  onUnsupported?: (message: string) => void;
}

export interface UseVoiceSearchReturn {
  isSupported: boolean;
  isListening: boolean;
  transcript: string;
  error: string | null;
  showPermissionSheet: boolean;
  isPermanentlyBlocked: boolean;
  speechLang: string;
  startListening: () => void;
  stopListening: () => void;
  toggleListening: () => void;
  closePermissionSheet: () => void;
  retryPermission: () => void;
}

const UNSUPPORTED_MESSAGE =
  'Voice search is not supported in this browser. Try Chrome, Edge, or Safari.';

export function useVoiceSearch({
  locale = 'en',
  onTranscript,
  onError,
  onUnsupported,
}: UseVoiceSearchOptions): UseVoiceSearchReturn {
  const [isSupported, setIsSupported] = useState<boolean>(() =>
    Boolean(getSpeechRecognitionConstructor())
  );
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showPermissionSheet, setShowPermissionSheet] = useState(false);
  const [isPermanentlyBlocked, setIsPermanentlyBlocked] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const isMountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscript);
  const onErrorRef = useRef(onError);
  const onUnsupportedRef = useRef(onUnsupported);

  onTranscriptRef.current = onTranscript;
  onErrorRef.current = onError;
  onUnsupportedRef.current = onUnsupported;

  const speechLang = resolveSpeechRecognitionLang(locale);

  useEffect(() => {
    isMountedRef.current = true;
    setIsSupported(Boolean(getSpeechRecognitionConstructor()));
    return () => {
      isMountedRef.current = false;
      const active = recognitionRef.current;
      recognitionRef.current = null;
      if (active) {
        try {
          if (typeof active.abort === 'function') {
            active.abort();
          } else {
            active.stop();
          }
        } catch {
          // ignore teardown errors
        }
      }
    };
  }, []);

  const stopListening = useCallback(() => {
    const active = recognitionRef.current;
    if (active) {
      recognitionRef.current = null;
      try {
        active.stop();
      } catch {
        try {
          active.abort?.();
        } catch {
          // ignore
        }
      }
    }
    if (isMountedRef.current) {
      setIsListening(false);
    }
  }, []);

  const checkMicrophoneBlocked = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return false;
    }
    try {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      return status.state === 'denied';
    } catch {
      return false;
    }
  }, []);

  const startListening = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setIsSupported(false);
      setError(UNSUPPORTED_MESSAGE);
      onUnsupportedRef.current?.(UNSUPPORTED_MESSAGE);
      return;
    }

    setIsSupported(true);

    // Tear down any previous session cleanly before starting a fresh one
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort?.();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    setError(null);
    setTranscript('');
    setShowPermissionSheet(false);

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = speechLang;
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (!isMountedRef.current) return;
        setIsListening(true);
        setIsPermanentlyBlocked(false);
      };

      recognition.onresult = (event) => {
        if (!isMountedRef.current) return;
        const extracted = extractSpeechTranscript(event?.results);
        if (!extracted.cleaned) return;
        setTranscript(extracted.cleaned);
        onTranscriptRef.current(extracted.cleaned, {
          isFinal: extracted.isFinal,
          raw: extracted.raw,
        });
      };

      recognition.onerror = (event) => {
        if (!isMountedRef.current) return;
        const resolved = mapVoiceSearchError(event?.error);
        setIsListening(false);
        recognitionRef.current = null;

        if (resolved.isPermissionDenied) {
          setError(resolved.message);
          void checkMicrophoneBlocked().then((blocked) => {
            if (!isMountedRef.current) return;
            setIsPermanentlyBlocked(blocked);
            setShowPermissionSheet(true);
          });
          return;
        }

        if (!resolved.isSilent && resolved.message) {
          setError(resolved.message);
          onErrorRef.current?.(resolved.message);
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        if (isMountedRef.current) {
          setIsListening(false);
        }
      };

      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      recognitionRef.current = null;
      if (isMountedRef.current) {
        setIsListening(false);
        const fallbackMsg = 'Could not start voice search. Please try again.';
        setError(fallbackMsg);
        onErrorRef.current?.(fallbackMsg);
      }
    }
  }, [speechLang, checkMicrophoneBlocked]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const closePermissionSheet = useCallback(() => {
    setShowPermissionSheet(false);
  }, []);

  const retryPermission = useCallback(() => {
    setShowPermissionSheet(false);
    startListening();
  }, [startListening]);

  return {
    isSupported,
    isListening,
    transcript,
    error,
    showPermissionSheet,
    isPermanentlyBlocked,
    speechLang,
    startListening,
    stopListening,
    toggleListening,
    closePermissionSheet,
    retryPermission,
  };
}
