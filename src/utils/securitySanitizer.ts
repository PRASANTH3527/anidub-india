/**
 * Shared input sanitization, XSS stripping, safe URL validation, and log redaction utilities.
 * Used across public write endpoints, WebSocket chat, and JSON-LD rendering.
 */

const SCRIPT_STYLE_BLOCK_RE =
  /<\s*(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const HTML_TAG_RE = /<\/?[a-z][^>]*>/gi;
const DANGEROUS_SCHEME_RE = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi;
const INLINE_EVENT_HANDLER_RE = /\bon[a-z]{2,20}\s*=/gi;
// Strip ASCII control chars except \t, \n, \r
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strips HTML tags, embedded script/style blocks, dangerous URI schemes,
 * inline event handlers, and control characters, then caps text to `maxLen`.
 */
export function sanitizePlainText(raw: unknown, maxLen: number): string {
  if (raw === null || raw === undefined) return '';
  const limit = Math.max(0, Math.floor(maxLen));
  if (limit === 0) return '';

  let text = String(raw);
  text = text.replace(CONTROL_CHARS_RE, '');
  text = text.replace(SCRIPT_STYLE_BLOCK_RE, '');
  text = text.replace(HTML_TAG_RE, '');
  // Remove any remaining stray angle-bracket fragments from malformed tags
  text = text.replace(/[<>]/g, '');
  text = text.replace(DANGEROUS_SCHEME_RE, '');
  text = text.replace(INLINE_EVENT_HANDLER_RE, '');

  return text.trim().slice(0, limit);
}

/**
 * Validates and normalizes an external HTTP(S) or safe site-relative (`/path`) URL.
 * Rejects `javascript:`, `data:`, `vbscript:`, protocol-relative `//evil.com`, and control chars.
 */
export function sanitizeSafeHttpUrl(raw: unknown, maxLen = 500): string | null {
  if (raw === null || raw === undefined) return null;
  const val = String(raw).replace(CONTROL_CHARS_RE, '').trim();
  if (!val) return null;

  if (val.startsWith('/')) {
    // Reject protocol-relative URLs like //evil.com
    if (val.startsWith('//') || val.includes('\\')) return null;
    return val.slice(0, maxLen);
  }

  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString().slice(0, maxLen);
  } catch {
    return null;
  }
}

/**
 * Serializes JSON-LD safely for embedding inside `<script type="application/ld+json">`,
 * escaping `<`, `>`, `&`, and Unicode line separators so `</script>` breakouts are impossible.
 */
export function safeJsonLdStringify(payload: unknown): string {
  return JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Redacts potential secrets/tokens from server-side log messages before writing to console.
 */
export function redactErrorForServerLog(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(/bot\d+:[A-Za-z0-9_-]{10,}/gi, 'bot[REDACTED]')
    .replace(/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/(apikey|api_key|token|secret|password)=([^&\s]+)/gi, '$1=[REDACTED]');
}
