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
 * Returns true if a feedback_text string represents a legacy anime/dub/OTT
 * correction report that was previously stored in the `feedback` table with a
 * `[REPORT: ...]` prefix.
 */
export function isLegacyReportFeedbackText(rawText?: unknown): boolean {
  return /^\[REPORT\s*:/i.test(String(rawText ?? '').trim());
}

export interface LegacyParsedFeedbackReport {
  id: string;
  display_id: number;
  legacy_feedback_id: number;
  source_table: 'feedback';
  anime_id: null;
  anime_title: string;
  issue_type: string;
  details: string;
  description: string;
  reporter_user_id: null;
  reporter_name: string | null;
  reporter_email: string | null;
  status: 'open' | 'in_progress' | 'resolved' | 'dismissed';
  created_at: string;
  resolved_at: null;
}

/**
 * Parses a legacy `feedback` row whose `feedback_text` starts with `[REPORT: ...]`
 * into a structured report object for the Admin Reports tab.
 */
export function parseLegacyFeedbackReportRow(
  row: Record<string, any>
): LegacyParsedFeedbackReport {
  const numericId = Number(row?.id ?? 0);
  const rawText = String(row?.feedback_text ?? row?.message ?? row?.feedback ?? '').trim();
  const rawName = typeof row?.name_or_insta === 'string' ? row.name_or_insta.trim() : '';
  const rawEmail = typeof row?.email === 'string' ? row.email.trim() : '';

  let issueType = 'Metadata Correction';
  let rest = rawText;

  // Match `[REPORT: <issue_type>] <rest>`, supporting nested brackets inside issue_type
  const reportPrefixMatch = rawText.match(/^\[REPORT\s*:\s*((?:\[[^\]]*\]|[^\]])+)\]\s*(.*)$/is);
  if (reportPrefixMatch) {
    issueType = reportPrefixMatch[1].trim() || issueType;
    rest = reportPrefixMatch[2].trim();
  }

  let animeTitle = 'Anime';
  let description = '';

  if (rest) {
    if (/^\[META\s+/i.test(rest)) {
      description = rest;
    } else {
      const sepMatch = rest.match(/^(.+?)\s+(?:—|–|-)\s+([\s\S]+)$/);
      if (sepMatch) {
        animeTitle = sepMatch[1].trim() || 'Anime';
        description = sepMatch[2].trim();
      } else {
        const newlineIdx = rest.indexOf('\n');
        if (newlineIdx > 0) {
          animeTitle = rest.slice(0, newlineIdx).trim() || 'Anime';
          description = rest.slice(newlineIdx + 1).trim();
        } else {
          animeTitle = rest;
          description = '';
        }
      }
    }
  }

  const rawStatus = String(row?.status ?? 'open')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const status: LegacyParsedFeedbackReport['status'] =
    rawStatus === 'in_progress' || rawStatus === 'inprogress'
      ? 'in_progress'
      : rawStatus === 'resolved' || rawStatus === 'closed' || rawStatus === 'done'
        ? 'resolved'
        : rawStatus === 'dismissed'
          ? 'dismissed'
          : 'open';

  return {
    id: `fb-${numericId}`,
    display_id: numericId,
    legacy_feedback_id: numericId,
    source_table: 'feedback',
    anime_id: null,
    anime_title: animeTitle,
    issue_type: issueType,
    details: description,
    description,
    reporter_user_id: null,
    reporter_name: rawName || null,
    reporter_email: rawEmail || null,
    status,
    created_at: typeof row?.created_at === 'string' ? row.created_at.trim() : '',
    resolved_at: null,
  };
}

/**
 * Extracts structured tags like `[Category: Report a bug | Page: /feedback]`,
 * `[REPORT: OTT Link]`, or `[META Field: ... | Season: ...]` from feedback_text
 * and strips those raw bracket wrappers from `cleanBody` while preserving a safe
 * fallback to `fullText` if stripping leaves nothing.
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

  // Match bracketed metadata blocks like [Category: ... | Page: ...], [REPORT: ...], or [META ...]
  const bracketRegex = /\[([^\[\]]+)\]/g;
  let match: RegExpExecArray | null;

  while ((match = bracketRegex.exec(fullText)) !== null) {
    const rawBracket = match[0];
    const inner = match[1].trim();

    if (/^META\s+/i.test(inner)) {
      const metaInner = inner.replace(/^META\s+/i, '').trim();
      const segments = metaInner
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const seg of segments) {
        const colonIdx = seg.indexOf(':');
        if (colonIdx > 0) {
          const key = seg.slice(0, colonIdx).trim();
          const val = seg.slice(colonIdx + 1).trim();
          if (val) {
            tags.push({
              type: 'meta',
              label: key,
              value: val,
              raw: rawBracket,
            });
          }
        }
      }
      workingBody = workingBody.replace(rawBracket, '');
      continue;
    }

    // Check if the bracket contains structured key:value segments separated by `|`
    if (/^(category|report|page|issue|lang|language|season|source|field)\s*:/i.test(inner)) {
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
      workingBody = workingBody.replace(rawBracket, '');
    }
  }

  // Normalize leftover whitespace/blank lines after stripping structured bracket blocks
  workingBody = workingBody
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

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
