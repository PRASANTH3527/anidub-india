export interface SpeechRecognitionAlternativeLike {
  transcript?: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike | undefined;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  start: () => void;
  stop: () => void;
  abort?: () => void;
  onstart: ((event?: unknown) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((event?: unknown) => void) | null;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionLike;

export interface ExtractedVoiceTranscript {
  raw: string;
  cleaned: string;
  finalTranscript: string;
  interimTranscript: string;
  isFinal: boolean;
}

export interface VoiceSearchErrorResolution {
  message: string;
  isPermissionDenied: boolean;
  isSilent: boolean;
}

const LOCALE_TO_SPEECH_LANG: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  ml: 'ml-IN',
  bn: 'bn-IN',
  kn: 'kn-IN',
  mr: 'mr-IN',
  gu: 'gu-IN',
  pa: 'pa-IN',
  ja: 'ja-JP',
};

/**
 * Resolves the browser's Web Speech API constructor (standard or webkit-prefixed).
 */
export function getSpeechRecognitionConstructor(
  win?: unknown
): SpeechRecognitionConstructorLike | null {
  const target =
    win !== undefined
      ? (win as Record<string, unknown> | null)
      : typeof window !== 'undefined'
        ? (window as unknown as Record<string, unknown>)
        : null;

  if (!target || typeof target !== 'object') {
    return null;
  }

  const ctor = target.SpeechRecognition || target.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionConstructorLike) : null;
}

/**
 * Returns true if Web Speech API speech recognition is available in the given window.
 */
export function isVoiceSearchSupported(win?: unknown): boolean {
  return getSpeechRecognitionConstructor(win) !== null;
}

/**
 * Maps an app UI locale code (e.g. 'en', 'ta', 'hi') to a BCP-47 speech recognition language tag.
 */
export function resolveSpeechRecognitionLang(uiLocale?: string | null): string {
  if (!uiLocale || typeof uiLocale !== 'string') {
    return 'en-IN';
  }
  const trimmed = uiLocale.trim();
  if (!trimmed) {
    return 'en-IN';
  }
  // Preserve explicit BCP-47 locale tags like "en-US" or "ta-IN"
  if (/^[a-z]{2,3}-[A-Z]{2}$/.test(trimmed)) {
    return trimmed;
  }
  const base = trimmed.toLowerCase().split(/[-_]/)[0];
  return LOCALE_TO_SPEECH_LANG[base] || 'en-IN';
}

/**
 * Cleans spoken transcript text for anime title search:
 * - Collapses extra whitespace
 * - Strips trailing sentence punctuation (e.g. "Solo Leveling." -> "Solo Leveling")
 * - Preserves internal title punctuation like "Re:Zero", "Dr. Stone", "Fate/stay night"
 */
export function normalizeVoiceTranscript(raw: string): string {
  if (!raw || typeof raw !== 'string') {
    return '';
  }
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?।,;:]+$/g, '')
    .trim();
}

/**
 * Extracts and combines all interim and final transcripts from a SpeechRecognitionResultList.
 */
export function extractSpeechTranscript(
  results: SpeechRecognitionResultListLike | null | undefined
): ExtractedVoiceTranscript {
  if (!results || typeof results.length !== 'number' || results.length <= 0) {
    return {
      raw: '',
      cleaned: '',
      finalTranscript: '',
      interimTranscript: '',
      isFinal: false,
    };
  }

  const finalParts: string[] = [];
  const interimParts: string[] = [];
  let hasFinal = false;

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    if (!result || result.length <= 0) continue;
    const alt = result[0];
    const segment = typeof alt?.transcript === 'string' ? alt.transcript.trim() : '';
    if (!segment) continue;

    if (result.isFinal) {
      hasFinal = true;
      finalParts.push(segment);
    } else {
      interimParts.push(segment);
    }
  }

  const finalTranscript = finalParts.join(' ').trim();
  const interimTranscript = interimParts.join(' ').trim();
  const raw = [finalTranscript, interimTranscript].filter(Boolean).join(' ').trim();
  const cleaned = normalizeVoiceTranscript(raw);
  const isFinal = hasFinal && interimParts.length === 0;

  return {
    raw,
    cleaned,
    finalTranscript: normalizeVoiceTranscript(finalTranscript),
    interimTranscript: normalizeVoiceTranscript(interimTranscript),
    isFinal,
  };
}

/**
 * Maps Web Speech API error codes into user-friendly UI messages and permission flags.
 */
export function mapVoiceSearchError(errorCode?: string | null): VoiceSearchErrorResolution {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        message: 'Microphone permission was blocked. Allow microphone access to search by voice.',
        isPermissionDenied: true,
        isSilent: false,
      };
    case 'no-speech':
      return {
        message: 'No speech detected. Tap the mic and speak an anime title clearly.',
        isPermissionDenied: false,
        isSilent: false,
      };
    case 'audio-capture':
      return {
        message: 'No microphone was found. Check your audio input device and try again.',
        isPermissionDenied: false,
        isSilent: false,
      };
    case 'network':
      return {
        message: 'Voice recognition requires an active internet connection.',
        isPermissionDenied: false,
        isSilent: false,
      };
    case 'language-not-supported':
      return {
        message: 'Selected voice language is not supported on this device.',
        isPermissionDenied: false,
        isSilent: false,
      };
    case 'aborted':
      return {
        message: '',
        isPermissionDenied: false,
        isSilent: true,
      };
    default:
      return {
        message: 'Could not hear that clearly. Please try voice search again.',
        isPermissionDenied: false,
        isSilent: false,
      };
  }
}
