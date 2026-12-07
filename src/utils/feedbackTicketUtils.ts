import type { FeedbackStatus } from '../components/admin/types';

export interface ParsedFeedbackTag {
  type: 'category' | 'page' | 'report' | 'meta';
  label: string;
  value: string;
  raw: string;
}

export interface NormalizedFeedbackTicket {
  id: number | string;
  name_or_insta: string;
  senderDisplayName: string;
  email: string;
  feedback_text: string;
  cleanMessageBody: string;
  smartTags: ParsedFeedbackTag[];
  created_at: string;
  formattedCreatedAt: string;
  status: FeedbackStatus;
  // Backward-compatible aliases
  name: string;
  message: string;
  feedback: string;
}

export function normalizeFeedbackStatus(rawStatus?: unknown): FeedbackStatus {
  const normalized = String(rawStatus ?? 'open')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (normalized === 'in_progress' || normalized === 'inprogress') {
    return 'in_progress';
  }
  if (normalized === 'resolved' || normalized === 'closed' || normalized === 'done') {
    return 'resolved';
  }
  return 'open';
}

/**
 * Extracts structured tags like `[Category: Report a bug | Page: /feedback]`
 * or `[REPORT: OTT Link]` from feedback_text without ever losing or clipping
 * the full message text.
 */
export function parseFeedbackSmartTags(feedbackText: string): {
  tags: ParsedFeedbackTag[];
  cleanBody: string;
  fullText: string;
} {
  const fullText = String(feedbackText ?? '');
  if (!fullText.trim()) {
    return { tags: [], cleanBody: '', fullText: '' };
  }

  const tags: ParsedFeedbackTag[] = [];
  let workingBody = fullText;

  // Match bracketed metadata blocks like [Category: ... | Page: ...] or [REPORT: ...]
  const bracketRegex = /\[([^\[\]]+)\]/g;
  let match: RegExpExecArray | null;

  while ((match = bracketRegex.exec(fullText)) !== null) {
    const rawBracket = match[0];
    const inner = match[1].trim();

    // Check if the bracket contains structured key:value segments separated by `|`
    if (/^(category|report|page|issue|lang|season|source)\s*:/i.test(inner)) {
      const segments = inner
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);

      for (const seg of segments) {
        const colonIdx = seg.indexOf(':');
        if (colonIdx > 0) {
          const key = seg.slice(0, colonIdx).trim();
          const val = seg.slice(colonIdx + 1).trim();
          const lowerKey = key.toLowerCase();
          if (val) {
            const type: ParsedFeedbackTag['type'] =
              lowerKey === 'category'
                ? 'category'
                : lowerKey === 'page'
                  ? 'page'
                  : lowerKey === 'report'
                    ? 'report'
                    : 'meta';
            tags.push({
              type,
              label: key,
              value: val,
              raw: rawBracket,
            });
          }
        }
      }
      workingBody = workingBody.replace(rawBracket, '').trim();
    }
  }

  return {
    tags,
    cleanBody: workingBody || fullText.trim(),
    fullText: fullText.trim(),
  };
}

export function formatFeedbackTimestamp(rawCreatedAt?: unknown): string {
  const str = typeof rawCreatedAt === 'string' ? rawCreatedAt.trim() : '';
  if (!str) return 'Just now';

  // SQLite CURRENT_TIMESTAMP is typically "YYYY-MM-DD HH:MM:SS" in UTC
  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
    ? `${str.replace(' ', 'T')}Z`
    : str;

  const parsed = new Date(isoCandidate);
  if (Number.isNaN(parsed.getTime())) {
    return str;
  }

  return parsed.toLocaleString('en-IN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Normalizes any raw D1 `feedback` row or API payload into a complete
 * feedback ticket record with both canonical D1 keys and safe UI fields.
 */
export function normalizeFeedbackTicket(raw: Record<string, any> | null | undefined): NormalizedFeedbackTicket {
  const row = raw && typeof raw === 'object' ? raw : {};

  const id = row.id !== undefined && row.id !== null ? row.id : 0;

  const rawNameOrInsta =
    typeof row.name_or_insta === 'string' && row.name_or_insta.trim()
      ? row.name_or_insta.trim()
      : typeof row.name === 'string' && row.name.trim() && row.name.trim() !== 'Anonymous User'
        ? row.name.trim()
        : typeof row.author === 'string' && row.author.trim() && row.author.trim() !== 'Anonymous User'
          ? row.author.trim()
          : '';

  const senderDisplayName = rawNameOrInsta || 'Anonymous User';

  const email = typeof row.email === 'string' ? row.email.trim() : '';

  const rawFeedbackText =
    typeof row.feedback_text === 'string' && row.feedback_text.length > 0
      ? row.feedback_text
      : typeof row.message === 'string' && row.message.length > 0
        ? row.message
        : typeof row.feedback === 'string' && row.feedback.length > 0
          ? row.feedback
          : typeof row.content === 'string' && row.content.length > 0
            ? row.content
            : '';

  const created_at =
    typeof row.created_at === 'string' && row.created_at.trim()
      ? row.created_at.trim()
      : typeof row.date === 'string' && row.date.trim()
        ? row.date.trim()
        : '';

  const status = normalizeFeedbackStatus(row.status);
  const parsedTags = parseFeedbackSmartTags(rawFeedbackText);

  return {
    id,
    name_or_insta: rawNameOrInsta,
    senderDisplayName,
    email,
    feedback_text: rawFeedbackText,
    cleanMessageBody: parsedTags.cleanBody,
    smartTags: parsedTags.tags,
    created_at,
    formattedCreatedAt: formatFeedbackTimestamp(created_at),
    status,
    name: senderDisplayName,
    message: rawFeedbackText,
    feedback: rawFeedbackText,
  };
}
