/**
 * 100% Automatic, Zero-Hardcoding Smart Search Engine for AniDub India.
 *
 * Dynamically scores and ranks ALL current and future anime records from live D1
 * columns (`title`, `slug`, `studio`, `genres`, `platform`, `languages`, plus optional
 * localized/alternate titles, arc names in `mixed_entries`, or `franchise_key`)
 * without maintaining any hardcoded anime alias dictionary.
 *
 * 5 Automatic Scoring Layers:
 *  a) Normalized Exact, Prefix, Substring & Spaceless Match
 *  b) Automatic Dynamic Acronym Extraction (full initials, subtitle-split initials, stop-word-free initials)
 *  c) Multi-Word Token & Any-Order Prefix Match (across title, studio, genres, franchise, platform, languages)
 *  d) Word-Anchored Subsequence Match (compact abbreviations across contiguous word boundaries/syllables)
 *  e) Automatic Typo Tolerance (Damerau-Levenshtein edit distance for queries >= 4 chars)
 */

export interface SearchableAnimeRecord {
  id?: number | string | null;
  slug?: string | null;
  title?: string | null;
  localized_title?: string | null;
  localizedTitle?: string | null;
  english_title?: string | null;
  japanese_title?: string | null;
  romaji_title?: string | null;
  alt_titles?: string | string[] | null;
  aliases?: string | string[] | null;
  franchise_key?: string | null;
  franchise_id?: string | null;
  mixed_entries?: unknown;
  mixedEntries?: unknown;
  studio?: string | null;
  genres?: string | string[] | null;
  platform?: string | null;
  platforms?: string | string[] | null;
  languages?: string | string[] | null;
  cover_image?: string | null;
  cover_url?: string | null;
  rating?: number | string | null;
  popularity?: number | string | null;
  type?: string | null;
  status?: string | null;
  airing_status?: string | null;
  episodes_count?: number | string | null;
  year?: number | string | null;
  [key: string]: unknown;
}

const ACRONYM_STOP_WORDS = new Set([
  'the',
  'of',
  'in',
  'a',
  'an',
  'to',
  'on',
  'and',
  'no',
  'wa',
  'ni',
  'ga',
  'wo',
  'o',
  'de',
  'at',
  'for',
  'with',
  'by',
  'from',
]);

const CONNECTOR_TOKENS = new Set([
  'the',
  'of',
  'in',
  'a',
  'an',
  'to',
  'on',
  'and',
  'no',
  'wa',
  'x',
  'vs',
]);

/**
 * Lowercases, strips diacritics/apostrophes/punctuation, and normalizes to space-separated alphanumeric tokens.
 */
export function normalizeSearchText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`"]/g, '')
    .replace(/×/g, 'x')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toSpacelessText(input: string): string {
  return normalizeSearchText(input).replace(/\s+/g, '');
}

function stripConnectorTokens(normalized: string): string {
  const words = normalized.split(' ').filter(Boolean);
  if (words.length <= 1) return normalized;
  const filtered = words.filter((w) => !CONNECTOR_TOKENS.has(w));
  return filtered.length > 0 ? filtered.join(' ') : normalized;
}

/**
 * Splits a raw title into subtitle segments separated by `:`, `;`, ` - `, ` – `, ` — `, `/`, `(`, `)`.
 */
export function splitTitleSubtitleSegments(rawTitle: string): string[] {
  if (!rawTitle || typeof rawTitle !== 'string') return [];
  const rawSegments = rawTitle
    .split(/[:;/()[\]]+|\s+[-–—]\s+/)
    .map((s) => normalizeSearchText(s))
    .filter(Boolean);
  return Array.from(new Set(rawSegments));
}

/**
 * Layer B helper: Dynamically extracts all natural acronyms from an anime title.
 * - Full word initials (`Attack on Titan` -> `aot`, `Ghost in the Shell` -> `gits`)
 * - Subtitle-split initials before & after `:` or `-` (`Demon Slayer: Kimetsu no Yaiba` -> `ds`, `kny`, `dskny`; `Bleach: Thousand-Year Blood War` -> `tybw`)
 * - Stop-word-free initials skipping `the, of, in, a, an, to, on, and, no, wa` (`The Rising of the Shield Hero` -> `rsh` & `trotsh`)
 */
export function extractDynamicAcronyms(rawTitle: string): string[] {
  if (!rawTitle || typeof rawTitle !== 'string') return [];
  const acronyms = new Set<string>();

  const addInitialsFromWords = (words: string[]) => {
    if (words.length < 2) return;
    const fullInitials = words.map((w) => w[0]).join('');
    if (fullInitials.length >= 2) {
      acronyms.add(fullInitials);
    }

    const nonStopWords = words.filter((w) => !ACRONYM_STOP_WORDS.has(w));
    if (nonStopWords.length >= 2) {
      const stopFreeInitials = nonStopWords.map((w) => w[0]).join('');
      if (stopFreeInitials.length >= 2) {
        acronyms.add(stopFreeInitials);
      }
    }
  };

  const fullNormalized = normalizeSearchText(rawTitle);
  const fullWords = fullNormalized.split(' ').filter(Boolean);
  addInitialsFromWords(fullWords);

  const segments = splitTitleSubtitleSegments(rawTitle);
  if (segments.length > 1) {
    const segmentAcronyms: string[] = [];
    for (const seg of segments) {
      const segWords = seg.split(' ').filter(Boolean);
      addInitialsFromWords(segWords);
      if (segWords.length >= 1) {
        segmentAcronyms.push(segWords.map((w) => w[0]).join(''));
      }
    }
    const combinedSegInitials = segmentAcronyms.join('');
    if (combinedSegInitials.length >= 2) {
      acronyms.add(combinedSegInitials);
    }
  }

  return Array.from(acronyms);
}

/**
 * Layer D helper: Word-Anchored Subsequence Match.
 * Matches compact abbreviations where characters appear in order across contiguous
 * word boundaries and internal syllables/prefixes (e.g., `jjk` -> `Jujutsu Kaisen`,
 * `csm` -> `Chainsaw Man`, `dbz` -> `Dragon Ball Z Kai`, `fmab` -> `Fullmetal Alchemist: Brotherhood`).
 */
export function scoreWordAnchoredSubsequence(
  titleWordsInput: string[] | string,
  querySpaceless: string
): number {
  const q = toSpacelessText(querySpaceless);
  if (q.length < 2 || q.length > 10) return 0;

  const normalizedWords = Array.isArray(titleWordsInput)
    ? titleWordsInput
    : normalizeSearchText(titleWordsInput).split(' ').filter(Boolean);

  const significantWords = normalizedWords.filter((w) => w.length > 0 && !CONNECTOR_TOKENS.has(w));
  const candidateWordLists =
    significantWords.length >= 2 && significantWords.length !== normalizedWords.length
      ? [normalizedWords, significantWords]
      : [normalizedWords];

  for (const words of candidateWordLists) {
    if (words.length < 2) continue;

    // Try matching starting at word 0 (or after a leading article like "the")
    const maxStartWord = words[0] === 'the' || words[0] === 'a' ? Math.min(1, words.length - 1) : 0;

    for (let startW = 0; startW <= maxStartWord; startW++) {
      // Recursive DFS over contiguous words from startW
      // Every word consumed must match its first character (word[0]), and may optionally consume
      // additional characters in order from inside that same word before moving to the next word.
      const matchFrom = (wordIdx: number, qIdx: number, wordsMatchedCount: number): boolean => {
        if (qIdx === q.length) {
          // Must have spanned at least 2 contiguous words
          return wordsMatchedCount >= 2;
        }
        if (wordIdx >= words.length) return false;

        const word = words[wordIdx];
        if (!word || word[0] !== q[qIdx]) return false;

        // We matched word[0] with q[qIdx]. Now we can consume 0 or more extra characters
        // from `word[1..]` in order, then transition to `wordIdx + 1`.
        const tryInternal = (charPosInWord: number, nextQIdx: number): boolean => {
          // Option 1: Transition to next word right now (or finish if nextQIdx === q.length)
          if (matchFrom(wordIdx + 1, nextQIdx, wordsMatchedCount + 1)) {
            return true;
          }
          // Option 2: Match q[nextQIdx] somewhere inside `word` at index >= charPosInWord
          if (nextQIdx < q.length) {
            const targetChar = q[nextQIdx];
            for (let i = charPosInWord; i < word.length; i++) {
              if (word[i] === targetChar) {
                if (tryInternal(i + 1, nextQIdx + 1)) {
                  return true;
                }
              }
            }
          }
          return false;
        };

        return tryInternal(1, qIdx + 1);
      };

      if (matchFrom(startW, 0, 0)) {
        // Higher score if all non-stop words in the segment were covered
        return 755;
      }
    }
  }

  return 0;
}

/**
 * Layer E helper: Damerau-Levenshtein (Optimal String Alignment) distance
 * supporting insertions, deletions, substitutions, and adjacent transpositions.
 */
export function damerauLevenshteinDistance(
  source: string,
  target: string,
  maxDistance = 3
): number {
  const m = source.length;
  const n = target.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > maxDistance) return maxDistance + 1;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDistance + 1;
    for (let j = 1; j <= n; j++) {
      const cost = source[i - 1] === target[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1, // deletion
        dp[i][j - 1] + 1, // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (
        i > 1 &&
        j > 1 &&
        source[i - 1] === target[j - 2] &&
        source[i - 2] === target[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1); // transposition
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDistance) {
      return maxDistance + 1;
    }
  }

  return dp[m][n];
}

function extractCandidateTitleStrings(anime: SearchableAnimeRecord): string[] {
  const candidates: string[] = [];
  const pushStr = (val: unknown) => {
    if (typeof val === 'string' && val.trim()) {
      candidates.push(val.trim());
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim()) {
          candidates.push(item.trim());
        }
      }
    }
  };

  pushStr(anime.title);
  pushStr(anime.localized_title);
  pushStr(anime.localizedTitle);
  pushStr(anime.english_title);
  pushStr(anime.japanese_title);
  pushStr(anime.romaji_title);
  pushStr(anime.alt_titles);
  pushStr(anime.aliases);

  if (typeof anime.slug === 'string' && anime.slug.trim()) {
    candidates.push(anime.slug.replace(/-/g, ' ').trim());
  }
  if (typeof anime.franchise_key === 'string' && anime.franchise_key.trim()) {
    candidates.push(anime.franchise_key.replace(/-/g, ' ').trim());
  }
  if (typeof anime.franchise_id === 'string' && anime.franchise_id.trim()) {
    candidates.push(anime.franchise_id.replace(/-/g, ' ').trim());
  }

  // Also extract custom arc/season names from mixed_entries if present
  const rawMixed = anime.mixed_entries ?? anime.mixedEntries;
  if (typeof rawMixed === 'string' && rawMixed.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawMixed);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry && typeof entry === 'object') {
            pushStr((entry as Record<string, unknown>).displayTitle);
            pushStr((entry as Record<string, unknown>).arcName);
            pushStr((entry as Record<string, unknown>).name);
          }
        }
      }
    } catch {
      // ignore malformed JSON
    }
  } else if (Array.isArray(rawMixed)) {
    for (const entry of rawMixed) {
      if (entry && typeof entry === 'object') {
        pushStr((entry as Record<string, unknown>).displayTitle);
        pushStr((entry as Record<string, unknown>).arcName);
        pushStr((entry as Record<string, unknown>).name);
      }
    }
  }

  return Array.from(new Set(candidates));
}

function extractMetadataTokens(anime: SearchableAnimeRecord): string[] {
  const parts: string[] = [];
  const pushMeta = (val: unknown) => {
    if (typeof val === 'string' && val.trim()) {
      parts.push(normalizeSearchText(val));
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim()) {
          parts.push(normalizeSearchText(item));
        }
      }
    }
  };

  pushMeta(anime.studio);
  pushMeta(anime.genres);
  pushMeta(anime.platform);
  pushMeta(anime.platforms);
  pushMeta(anime.languages);

  return Array.from(
    new Set(
      parts
        .join(' ')
        .split(' ')
        .filter(Boolean)
    )
  );
}

/**
 * 5-Layer Automatic Zero-Hardcoding Search Scorer.
 * Returns a numeric relevance score (`0` = no match, `450..1000` = matched).
 */
export function scoreAnimeMatch(anime: SearchableAnimeRecord, rawQuery: string): number {
  if (!anime || typeof rawQuery !== 'string') return 0;
  const trimmedQuery = rawQuery.trim();
  if (!trimmedQuery || trimmedQuery.toLowerCase().startsWith('/admin')) return 0;

  const qNorm = normalizeSearchText(trimmedQuery);
  if (!qNorm) return 0;
  const qSpaceless = toSpacelessText(qNorm);
  const qConnectorStripped = stripConnectorTokens(qNorm);
  const qConnectorSpaceless = toSpacelessText(qConnectorStripped);
  const qWords = qNorm.split(' ').filter(Boolean);

  // Direct numeric ID match
  if (anime.id !== undefined && anime.id !== null && String(anime.id).trim() === trimmedQuery) {
    return 1000;
  }

  const titleCandidates = extractCandidateTitleStrings(anime);
  if (titleCandidates.length === 0) return 0;

  let bestScore = 0;
  const allTitleWordsSet = new Set<string>();

  for (let cIdx = 0; cIdx < titleCandidates.length; cIdx++) {
    const rawCandidate = titleCandidates[cIdx];
    const isPrimaryTitle = cIdx === 0;
    const priorityPenalty = isPrimaryTitle ? 0 : 15;

    const tNorm = normalizeSearchText(rawCandidate);
    if (!tNorm) continue;
    const tSpaceless = toSpacelessText(tNorm);
    const tConnectorStripped = stripConnectorTokens(tNorm);
    const tConnectorSpaceless = toSpacelessText(tConnectorStripped);
    const tWords = tNorm.split(' ').filter(Boolean);
    for (const w of tWords) allTitleWordsSet.add(w);

    const segments = splitTitleSubtitleSegments(rawCandidate);

    // -------------------------------------------------------------------------
    // LAYER A: Normalized Exact, Prefix, Substring & Spaceless Match
    // -------------------------------------------------------------------------
    if (tNorm === qNorm || (qSpaceless.length >= 2 && tSpaceless === qSpaceless)) {
      bestScore = Math.max(bestScore, 1000 - priorityPenalty);
      if (bestScore === 1000) return 1000;
    }

    if (
      qConnectorSpaceless.length >= 3 &&
      (tConnectorStripped === qConnectorStripped || tConnectorSpaceless === qConnectorSpaceless)
    ) {
      bestScore = Math.max(bestScore, 965 - priorityPenalty);
    }

    for (const seg of segments) {
      const segSpaceless = toSpacelessText(seg);
      if (seg === qNorm || (qSpaceless.length >= 2 && segSpaceless === qSpaceless)) {
        bestScore = Math.max(bestScore, 955 - priorityPenalty);
      } else if (
        qSpaceless.length >= 3 &&
        (seg.startsWith(qNorm) || segSpaceless.startsWith(qSpaceless))
      ) {
        bestScore = Math.max(bestScore, 905 - priorityPenalty);
      }
    }

    if (tNorm.startsWith(qNorm) || (qSpaceless.length >= 2 && tSpaceless.startsWith(qSpaceless))) {
      bestScore = Math.max(bestScore, 920 - priorityPenalty);
    } else if (
      qSpaceless.length >= 3 &&
      (tConnectorStripped.startsWith(qConnectorStripped) ||
        tConnectorSpaceless.startsWith(qConnectorSpaceless))
    ) {
      bestScore = Math.max(bestScore, 900 - priorityPenalty);
    }

    if (
      tNorm.includes(qNorm) ||
      (qSpaceless.length >= 3 && tSpaceless.includes(qSpaceless)) ||
      (qConnectorSpaceless.length >= 4 && tConnectorSpaceless.includes(qConnectorSpaceless))
    ) {
      const wordBoundaryBonus = tWords.some((w) => w === qNorm || w.startsWith(qNorm)) ? 25 : 0;
      bestScore = Math.max(bestScore, 855 + wordBoundaryBonus - priorityPenalty);
    }

    // -------------------------------------------------------------------------
    // LAYER B: Automatic Dynamic Acronym Extraction
    // -------------------------------------------------------------------------
    if (qWords.length === 1 && qSpaceless.length >= 2 && qSpaceless.length <= 10) {
      const acronyms = extractDynamicAcronyms(rawCandidate);
      for (const acr of acronyms) {
        if (acr === qSpaceless) {
          bestScore = Math.max(bestScore, 885 - priorityPenalty);
        } else if (qSpaceless.length >= 3 && acr.startsWith(qSpaceless)) {
          bestScore = Math.max(bestScore, 815 - priorityPenalty);
        }
      }
    }

    // -------------------------------------------------------------------------
    // LAYER D: Word-Anchored Subsequence Match (for single compact token)
    // -------------------------------------------------------------------------
    if (qWords.length === 1 && qSpaceless.length >= 2 && qSpaceless.length <= 8) {
      const subseqScore = scoreWordAnchoredSubsequence(tWords, qSpaceless);
      if (subseqScore > 0) {
        bestScore = Math.max(bestScore, subseqScore - priorityPenalty);
      } else if (segments.length > 1) {
        for (const seg of segments) {
          const segSubseq = scoreWordAnchoredSubsequence(
            seg.split(' ').filter(Boolean),
            qSpaceless
          );
          if (segSubseq > 0) {
            bestScore = Math.max(bestScore, segSubseq - 10 - priorityPenalty);
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // LAYER E: Automatic Typo Tolerance (Damerau-Levenshtein Distance)
    // -------------------------------------------------------------------------
    if (bestScore < 650 && qSpaceless.length >= 4) {
      const maxEdits = qSpaceless.length <= 6 ? 1 : 2;

      // 1. Check against full spaceless title or segment
      if (Math.abs(tSpaceless.length - qSpaceless.length) <= maxEdits) {
        const dist = damerauLevenshteinDistance(qSpaceless, tSpaceless, maxEdits);
        if (dist <= maxEdits) {
          bestScore = Math.max(bestScore, 645 - dist * 75 - priorityPenalty);
        }
      }

      // 2. Check against individual title words (e.g. "apothekary" -> "apothecary", "frieran" -> "frieren")
      if (qWords.length === 1) {
        for (const tw of tWords) {
          if (tw.length < 4) continue;
          if (Math.abs(tw.length - qSpaceless.length) <= maxEdits) {
            const dist = damerauLevenshteinDistance(qSpaceless, tw, maxEdits);
            if (dist <= maxEdits) {
              bestScore = Math.max(bestScore, 635 - dist * 75 - priorityPenalty);
            }
          }
        }

        // 3. Check against adjacent 2-word compound (e.g. "demonslyer" -> "demonslayer")
        for (let i = 0; i < tWords.length - 1; i++) {
          const pair = tWords[i] + tWords[i + 1];
          if (pair.length >= 5 && Math.abs(pair.length - qSpaceless.length) <= maxEdits) {
            const dist = damerauLevenshteinDistance(qSpaceless, pair, maxEdits);
            if (dist <= maxEdits) {
              bestScore = Math.max(bestScore, 630 - dist * 75 - priorityPenalty);
            }
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // LAYER C: Multi-Word Token & Any-Order Prefix Match (Title + Studio/Genre/Platform/Language)
  // ---------------------------------------------------------------------------
  const allTitleWords = Array.from(allTitleWordsSet);
  const metaWords = extractMetadataTokens(anime);
  const combinedWords = [...allTitleWords, ...metaWords];

  if (qWords.length >= 1) {
    // C1: Every query word matches the start of (or equals) any title/franchise/slug word in ANY order
    const allInTitle = qWords.every((qw) =>
      allTitleWords.some((tw) => tw === qw || tw.startsWith(qw))
    );
    if (allInTitle) {
      const exactCount = qWords.filter((qw) => allTitleWords.some((tw) => tw === qw)).length;
      const ratioBonus = Math.min(35, exactCount * 12);
      bestScore = Math.max(bestScore, 810 + ratioBonus);
    } else {
      // C2: Every query word matches across title + studio + genres + platform + languages in ANY order
      const allInCombined = qWords.every((qw) =>
        combinedWords.some((cw) => cw === qw || (qw.length >= 2 && cw.startsWith(qw)))
      );
      if (allInCombined) {
        const exactMeta = qWords.every((qw) => metaWords.some((mw) => mw === qw));
        bestScore = Math.max(bestScore, exactMeta ? 765 : 730);
      }
    }

    // C3: Multi-word fuzzy match (e.g. "demon slyer" where one word has a 1-edit typo)
    if (bestScore === 0 && qWords.length >= 2) {
      let totalEdits = 0;
      const allFuzzyMatched = qWords.every((qw) => {
        if (allTitleWords.some((tw) => tw === qw || tw.startsWith(qw))) {
          return true;
        }
        if (qw.length < 4) return false;
        const allowed = qw.length <= 6 ? 1 : 2;
        for (const tw of allTitleWords) {
          if (tw.length < 4 || Math.abs(tw.length - qw.length) > allowed) continue;
          const d = damerauLevenshteinDistance(qw, tw, allowed);
          if (d <= allowed) {
            totalEdits += d;
            return true;
          }
        }
        return false;
      });

      if (allFuzzyMatched && totalEdits <= 2) {
        bestScore = Math.max(bestScore, 610 - totalEdits * 65);
      }
    }
  }

  return bestScore;
}

export interface RankAnimeSearchOptions {
  limit?: number;
  sort?:
    | 'relevance'
    | 'default'
    | 'popularity'
    | 'rating'
    | 'community'
    | 'recently_added'
    | 'newest'
    | 'title'
    | 'title_desc'
    | string;
}

export interface RankedAnimeMatch<T> {
  item: T;
  score: number;
}

/**
 * Ranks a list of anime records against `rawQuery` using `scoreAnimeMatch`.
 * Sorts primarily by relevance score bucket, breaking ties with the requested sort mode
 * (or smart default Website User Ratings First -> A-Z).
 */
export function rankAnimeSearchResults<T extends SearchableAnimeRecord>(
  items: readonly T[],
  rawQuery: string,
  options?: RankAnimeSearchOptions
): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const trimmed = (rawQuery || '').trim();
  if (!trimmed) {
    return options?.limit ? items.slice(0, options.limit) : [...items];
  }

  const scored: RankedAnimeMatch<T>[] = [];
  for (const item of items) {
    const score = scoreAnimeMatch(item, trimmed);
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  const tieSort = String(options?.sort || 'default').trim().toLowerCase();

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (tieSort === 'rating' || tieSort === 'imdb') {
      const rDiff = (Number(b.item.rating) || 0) - (Number(a.item.rating) || 0);
      if (rDiff !== 0) return rDiff;
    } else if (tieSort === 'newest' || tieSort === 'release_year') {
      const yDiff = (Number(b.item.year) || 0) - (Number(a.item.year) || 0);
      if (yDiff !== 0) return yDiff;
    } else if (tieSort === 'title' || tieSort === 'a_to_z') {
      return String(a.item.title || '')
        .toLowerCase()
        .localeCompare(String(b.item.title || '').toLowerCase());
    } else if (tieSort === 'title_desc' || tieSort === 'z_to_a') {
      return String(b.item.title || '')
        .toLowerCase()
        .localeCompare(String(a.item.title || '').toLowerCase());
    } else if (tieSort === 'recently_added' || tieSort === 'id_desc') {
      return (Number(b.item.id) || 0) - (Number(a.item.id) || 0);
    } else if (tieSort === 'popularity') {
      const popDiff = (Number(b.item.popularity) || 0) - (Number(a.item.popularity) || 0);
      if (popDiff !== 0) return popDiff;
    }

    // Smart default tie-breaker: Qualified website user ratings (>= 10,000 votes) first -> A to Z
    const minVotes =
      tieSort === 'community' || tieSort === 'community_rated' || tieSort === 'user_rating'
        ? 1
        : 10000;
    const aCount = Math.max(0, Number(a.item.user_rating_count) || 0);
    const bCount = Math.max(0, Number(b.item.user_rating_count) || 0);
    const aQualified = aCount >= minVotes;
    const bQualified = bCount >= minVotes;
    const aBucket = aQualified ? 0 : 1;
    const bBucket = bQualified ? 0 : 1;
    if (aBucket !== bBucket) return aBucket - bBucket;
    if (aQualified && bQualified) {
      const avgDiff = (Number(b.item.user_rating_avg) || 0) - (Number(a.item.user_rating_avg) || 0);
      if (avgDiff !== 0) return avgDiff;
      if (bCount !== aCount) return bCount - aCount;
    }
    const aTitle = String(a.item.title || '').trim().toLowerCase();
    const bTitle = String(b.item.title || '').trim().toLowerCase();
    if (aTitle < bTitle) return -1;
    if (aTitle > bTitle) return 1;
    return (Number(b.item.id) || 0) - (Number(a.item.id) || 0);
  });

  const ranked = scored.map((entry) => entry.item);
  return options?.limit && options.limit > 0 ? ranked.slice(0, options.limit) : ranked;
}

