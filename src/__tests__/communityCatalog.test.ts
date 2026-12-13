import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computePerFieldConsensus,
  isValidCommunityKey,
  mergeTrackerSuggestions,
  normalizeCommunityKey,
  sanitizeCommunityPosterUrl,
} from '../utils/communityCatalog';
import {
  MAX_PERSONAL_POSTER_UPLOAD_BYTES,
  uploadPersonalTrackerPoster,
} from '../utils/personalPosterHelper';
import {
  handleCommunityCatalogRoutes,
  removeCommunityCatalogVote,
  syncCommunityCatalogVote,
} from '../server/routes/communityCatalogRoutes';
import {
  createJsonResponder,
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from '../server/routes/shared';

interface MockOfficialRow {
  id: number;
  title: string;
  cover_image: string | null;
  episodes_count: number | null;
  type: string | null;
  popularity: number;
}

interface MockCommunityRow {
  id: number;
  normalized_key: string;
  title: string;
  poster_url: string | null;
  total_episodes: number | null;
  type: string | null;
  contributor_count: number;
  is_locked: number;
  is_hidden: number;
  created_at: string;
  updated_at: string;
}

interface MockVoteRow {
  id: number;
  normalized_key: string;
  user_id: string;
  title: string;
  poster_url: string | null;
  total_episodes: number | null;
  type: string | null;
  updated_at: string;
}

/**
 * Lightweight stateful D1 mock for testing Community Catalog voting, admin
 * locking, hiding, deleting, and D1-only tracker suggestions.
 */
function createMockCommunityD1(initialOfficial: MockOfficialRow[] = []) {
  const official: MockOfficialRow[] = [...initialOfficial];
  const community: MockCommunityRow[] = [];
  const votes: MockVoteRow[] = [];
  const executedSql: string[] = [];
  let nextCommunityId = 1;
  let nextVoteId = 1;

  const stripLikeWildcards = (pattern: unknown) =>
    String(pattern ?? '')
      .replace(/^%|%$/g, '')
      .replace(/\\([%_\\])/g, '$1')
      .toLowerCase();

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatementLike => {
    const normalizedSql = sql.replace(/\s+/g, ' ').trim();
    const stmt: D1PreparedStatementLike = {
      bind: (...values: unknown[]) => makeStmt(sql, values),
      run: async () => {
        executedSql.push(normalizedSql);

        if (/^CREATE (TABLE|INDEX)/i.test(normalizedSql)) {
          return { success: true, meta: { changes: 0 } };
        }

        if (/^INSERT INTO community_anime_votes/i.test(normalizedSql)) {
          const [key, userId, title, posterUrl, totalEpisodes, type, updatedAt] = params;
          const existing = votes.find(
            (v) => v.normalized_key === String(key) && v.user_id === String(userId)
          );
          if (existing) {
            existing.title = String(title);
            existing.poster_url = posterUrl ? String(posterUrl) : null;
            existing.total_episodes =
              totalEpisodes === null || totalEpisodes === undefined ? null : Number(totalEpisodes);
            existing.type = type ? String(type) : null;
            existing.updated_at = String(updatedAt);
          } else {
            votes.push({
              id: nextVoteId++,
              normalized_key: String(key),
              user_id: String(userId),
              title: String(title),
              poster_url: posterUrl ? String(posterUrl) : null,
              total_episodes:
                totalEpisodes === null || totalEpisodes === undefined
                  ? null
                  : Number(totalEpisodes),
              type: type ? String(type) : null,
              updated_at: String(updatedAt),
            });
          }
          return { success: true, meta: { changes: 1 } };
        }

        if (/^DELETE FROM community_anime_votes WHERE normalized_key = \? AND user_id = \?/i.test(normalizedSql)) {
          const [key, userId] = params;
          const before = votes.length;
          for (let i = votes.length - 1; i >= 0; i--) {
            if (votes[i].normalized_key === String(key) && votes[i].user_id === String(userId)) {
              votes.splice(i, 1);
            }
          }
          return { success: true, meta: { changes: before - votes.length } };
        }

        if (/^DELETE FROM community_anime_votes WHERE normalized_key = \?$/i.test(normalizedSql)) {
          const [key] = params;
          const before = votes.length;
          for (let i = votes.length - 1; i >= 0; i--) {
            if (votes[i].normalized_key === String(key)) {
              votes.splice(i, 1);
            }
          }
          return { success: true, meta: { changes: before - votes.length } };
        }

        if (/^INSERT INTO community_anime /i.test(normalizedSql)) {
          const [key, title, posterUrl, totalEpisodes, type, contributorCount, createdAt, updatedAt] =
            params;
          const row: MockCommunityRow = {
            id: nextCommunityId++,
            normalized_key: String(key),
            title: String(title),
            poster_url: posterUrl ? String(posterUrl) : null,
            total_episodes:
              totalEpisodes === null || totalEpisodes === undefined ? null : Number(totalEpisodes),
            type: type ? String(type) : null,
            contributor_count: Number(contributorCount),
            is_locked: 0,
            is_hidden: 0,
            created_at: String(createdAt),
            updated_at: String(updatedAt),
          };
          community.push(row);
          return { success: true, meta: { last_row_id: row.id, changes: 1 } };
        }

        if (/^UPDATE community_anime SET contributor_count = 0, updated_at = \? WHERE id = \?/i.test(normalizedSql)) {
          const [updatedAt, id] = params;
          const row = community.find((c) => c.id === Number(id));
          if (row) {
            row.contributor_count = 0;
            row.updated_at = String(updatedAt);
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (/^UPDATE community_anime SET contributor_count = \?, updated_at = \? WHERE id = \?/i.test(normalizedSql)) {
          const [count, updatedAt, id] = params;
          const row = community.find((c) => c.id === Number(id));
          if (row) {
            row.contributor_count = Number(count);
            row.updated_at = String(updatedAt);
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (/^UPDATE community_anime SET title = \?, poster_url = \?, total_episodes = \?, type = \?, contributor_count = \?, updated_at = \? WHERE id = \?/i.test(normalizedSql)) {
          const [title, posterUrl, totalEpisodes, type, count, updatedAt, id] = params;
          const row = community.find((c) => c.id === Number(id));
          if (row) {
            row.title = String(title);
            row.poster_url = posterUrl ? String(posterUrl) : null;
            row.total_episodes =
              totalEpisodes === null || totalEpisodes === undefined ? null : Number(totalEpisodes);
            row.type = type ? String(type) : null;
            row.contributor_count = Number(count);
            row.updated_at = String(updatedAt);
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (/^UPDATE community_anime SET normalized_key = \?, title = \?, poster_url = \?, total_episodes = \?, type = \?, is_locked = \?, is_hidden = \?, updated_at = \? WHERE id = \?/i.test(normalizedSql)) {
          const [key, title, posterUrl, totalEpisodes, type, isLocked, isHidden, updatedAt, id] =
            params;
          const row = community.find((c) => c.id === Number(id));
          if (row) {
            row.normalized_key = String(key);
            row.title = String(title);
            row.poster_url = posterUrl ? String(posterUrl) : null;
            row.total_episodes =
              totalEpisodes === null || totalEpisodes === undefined ? null : Number(totalEpisodes);
            row.type = type ? String(type) : null;
            row.is_locked = Number(isLocked);
            row.is_hidden = Number(isHidden);
            row.updated_at = String(updatedAt);
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (/^UPDATE community_anime_votes SET normalized_key = \? WHERE normalized_key = \?/i.test(normalizedSql)) {
          const [newKey, oldKey] = params;
          votes.forEach((v) => {
            if (v.normalized_key === String(oldKey)) v.normalized_key = String(newKey);
          });
          return { success: true, meta: { changes: 1 } };
        }

        if (/^DELETE FROM community_anime WHERE id = \?/i.test(normalizedSql)) {
          const [id] = params;
          const idx = community.findIndex((c) => c.id === Number(id));
          if (idx >= 0) community.splice(idx, 1);
          return { success: true, meta: { changes: idx >= 0 ? 1 : 0 } };
        }

        return { success: true, meta: { changes: 0 } };
      },
      first: async <T = Record<string, unknown>>() => {
        executedSql.push(normalizedSql);

        if (/FROM anime WHERE .*LOWER\(title\) = LOWER\(\?\)/i.test(normalizedSql)) {
          const target = String(params[0] ?? '').toLowerCase();
          const hit = official.find((o) => o.title.toLowerCase() === target);
          return (hit ? ({ ...hit } as unknown as T) : null);
        }

        if (/FROM community_anime WHERE normalized_key = \? AND id != \?/i.test(normalizedSql)) {
          const [key, id] = params;
          const hit = community.find((c) => c.normalized_key === String(key) && c.id !== Number(id));
          return (hit ? ({ ...hit } as unknown as T) : null);
        }

        if (/FROM community_anime WHERE normalized_key = \?/i.test(normalizedSql)) {
          const hit = community.find((c) => c.normalized_key === String(params[0]));
          return (hit ? ({ ...hit } as unknown as T) : null);
        }

        if (/FROM community_anime WHERE id = \?/i.test(normalizedSql)) {
          const hit = community.find((c) => c.id === Number(params[0]));
          return (hit ? ({ ...hit } as unknown as T) : null);
        }

        if (/COUNT\(\*\) AS total/i.test(normalizedSql)) {
          return {
            total: community.length,
            locked: community.filter((c) => c.is_locked === 1).length,
            hidden: community.filter((c) => c.is_hidden === 1).length,
            visible: community.filter((c) => c.is_hidden === 0).length,
          } as unknown as T;
        }

        return null;
      },
      all: async <T = Record<string, unknown>>() => {
        executedSql.push(normalizedSql);

        if (/^PRAGMA table_info\(anime\)/i.test(normalizedSql)) {
          return { results: [] as T[] };
        }

        if (/FROM community_anime_votes WHERE normalized_key = \?/i.test(normalizedSql)) {
          const key = String(params[0]);
          const matched = votes
            .filter((v) => v.normalized_key === key)
            .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id - b.id);
          return { results: matched.map((v) => ({ ...v })) as unknown as T[] };
        }

        if (/FROM anime WHERE .*LOWER\(title\) LIKE \?/i.test(normalizedSql)) {
          const needle = stripLikeWildcards(params[0]);
          const compactNeedle = params.length >= 2 ? stripLikeWildcards(params[1]) : needle;
          const matched = official
            .filter(
              (o) =>
                o.title.toLowerCase().includes(needle) ||
                normalizeCommunityKey(o.title).includes(compactNeedle)
            )
            .sort((a, b) => b.popularity - a.popularity)
            .slice(0, 10);
          return { results: matched.map((o) => ({ ...o })) as unknown as T[] };
        }

        if (/FROM community_anime WHERE is_hidden = 0/i.test(normalizedSql)) {
          const lowerNeedle = stripLikeWildcards(params[0]);
          const keyNeedle = stripLikeWildcards(params[1]);
          const matched = community
            .filter(
              (c) =>
                c.is_hidden === 0 &&
                (c.title.toLowerCase().includes(lowerNeedle) ||
                  c.normalized_key.includes(keyNeedle))
            )
            .sort(
              (a, b) =>
                b.contributor_count - a.contributor_count ||
                b.updated_at.localeCompare(a.updated_at)
            )
            .slice(0, 10);
          return { results: matched.map((c) => ({ ...c })) as unknown as T[] };
        }

        if (/FROM community_anime/i.test(normalizedSql)) {
          let filtered = [...community];
          if (/is_locked = 1/i.test(normalizedSql)) {
            filtered = filtered.filter((c) => c.is_locked === 1);
          }
          if (/is_hidden = 1/i.test(normalizedSql)) {
            filtered = filtered.filter((c) => c.is_hidden === 1);
          }
          if (/is_hidden = 0/i.test(normalizedSql)) {
            filtered = filtered.filter((c) => c.is_hidden === 0);
          }
          filtered.sort(
            (a, b) =>
              b.contributor_count - a.contributor_count ||
              b.updated_at.localeCompare(a.updated_at)
          );
          return { results: filtered.map((c) => ({ ...c })) as unknown as T[] };
        }

        return { results: [] as T[] };
      },
    };
    return stmt;
  };

  const db: D1DatabaseLike = {
    prepare: (sql: string) => makeStmt(sql),
  };

  return { db, official, community, votes, executedSql };
}

describe('Community Catalog Title Normalization', () => {
  it('normalizes Death Note, death  note, and Death-Note to deathnote and rejects < 2 chars', () => {
    assert.equal(normalizeCommunityKey('Death Note'), 'deathnote');
    assert.equal(normalizeCommunityKey('  death  note  '), 'deathnote');
    assert.equal(normalizeCommunityKey('Death-Note'), 'deathnote');
    assert.equal(normalizeCommunityKey('Death: Note!'), 'deathnote');
    assert.equal(normalizeCommunityKey('Re:Zero - Starting Life!'), 'rezerostartinglife');

    assert.equal(isValidCommunityKey(normalizeCommunityKey('Death Note')), true);
    assert.equal(isValidCommunityKey(normalizeCommunityKey('A')), false);
    assert.equal(isValidCommunityKey(normalizeCommunityKey('   !@# ')), false);
  });

  it('rejects Base64 data URLs and non-http protocols for community posters', () => {
    assert.equal(
      sanitizeCommunityPosterUrl('https://i.ibb.co/abc123/death-note.jpg'),
      'https://i.ibb.co/abc123/death-note.jpg'
    );
    assert.equal(
      sanitizeCommunityPosterUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='),
      null
    );
    assert.equal(sanitizeCommunityPosterUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeCommunityPosterUrl(''), null);
  });
});

describe('Community Catalog Per-Field Majority Voting (1 User = 1 Vote)', () => {
  it('selects majority episodes (37 over 7) independently of poster differences and enforces 1 vote per user', async () => {
    const mock = createMockCommunityD1();

    // 2 users enter typo episodes=7 with poster A
    await syncCommunityCatalogVote(mock.db, {
      userId: 'user_1',
      title: 'death note',
      posterUrl: 'https://i.ibb.co/poster-a.jpg',
      totalEpisodes: 7,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await syncCommunityCatalogVote(mock.db, {
      userId: 'user_2',
      title: 'Death-Note',
      posterUrl: 'https://i.ibb.co/poster-a.jpg',
      totalEpisodes: 7,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:05:00.000Z',
    });

    // 3 users enter correct episodes=37 with different posters (B, C, D)
    await syncCommunityCatalogVote(mock.db, {
      userId: 'user_3',
      title: 'Death Note',
      posterUrl: 'https://i.ibb.co/poster-b.jpg',
      totalEpisodes: 37,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:10:00.000Z',
    });
    await syncCommunityCatalogVote(mock.db, {
      userId: 'user_4',
      title: 'Death Note',
      posterUrl: 'https://i.ibb.co/poster-c.jpg',
      totalEpisodes: 37,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:15:00.000Z',
    });
    const consensus = await syncCommunityCatalogVote(mock.db, {
      userId: 'user_5',
      title: 'Death Note',
      posterUrl: 'https://i.ibb.co/poster-d.jpg',
      totalEpisodes: 37,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:20:00.000Z',
    });

    assert.ok(consensus);
    assert.equal(consensus.normalized_key, 'deathnote');
    assert.equal(consensus.title, 'Death Note'); // 3 votes vs 1 vs 1
    assert.equal(consensus.total_episodes, 37); // 3 votes vs 2 votes
    assert.equal(consensus.poster_url, 'https://i.ibb.co/poster-a.jpg'); // 2 votes vs 1,1,1 (per-field!)
    assert.equal(consensus.type, 'TV Series');
    assert.equal(consensus.contributor_count, 5);

    // Same user (user_1) editing multiple times still counts as strictly 1 vote
    await syncCommunityCatalogVote(mock.db, {
      userId: 'user_1',
      title: 'Death Note',
      posterUrl: 'data:image/png;base64,iVBORw0KGgo=', // Base64 must be ignored
      totalEpisodes: 999,
      type: 'Movie',
      updatedAt: '2026-12-01T11:00:00.000Z',
    });
    const afterRepeatEdit = await syncCommunityCatalogVote(mock.db, {
      userId: 'user_1',
      title: 'Death Note',
      posterUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      totalEpisodes: 999,
      type: 'Movie',
      updatedAt: '2026-12-01T11:05:00.000Z',
    });

    assert.ok(afterRepeatEdit);
    assert.equal(afterRepeatEdit.contributor_count, 5);
    assert.equal(afterRepeatEdit.total_episodes, 37);
    assert.equal(afterRepeatEdit.type, 'TV Series');
    assert.equal(mock.votes.length, 5);
    assert.equal(mock.votes.some((v) => v.poster_url?.startsWith('data:')), false);
  });

  it('breaks ties using the most recently updated vote and removes unlocked rows when last vote is deleted', async () => {
    const tie = computePerFieldConsensus([
      {
        normalized_key: 'monster',
        user_id: 'u1',
        title: 'Monster',
        total_episodes: 70,
        poster_url: 'https://i.ibb.co/old.jpg',
        type: 'TV Series',
        updated_at: '2026-12-01T09:00:00.000Z',
      },
      {
        normalized_key: 'monster',
        user_id: 'u2',
        title: 'Monster',
        total_episodes: 74,
        poster_url: 'https://i.ibb.co/newer.jpg',
        type: 'TV Series',
        updated_at: '2026-12-02T09:00:00.000Z',
      },
    ]);
    assert.ok(tie);
    assert.equal(tie.total_episodes, 74);
    assert.equal(tie.poster_url, 'https://i.ibb.co/newer.jpg');

    const mock = createMockCommunityD1();
    await syncCommunityCatalogVote(mock.db, {
      userId: 'u_solo',
      title: 'Pluto',
      posterUrl: 'https://i.ibb.co/pluto.jpg',
      totalEpisodes: 8,
      type: 'TV Series',
    });
    assert.equal(mock.community.length, 1);

    const afterDelete = await removeCommunityCatalogVote(mock.db, {
      userId: 'u_solo',
      title: 'Pluto',
    });
    assert.equal(afterDelete, null);
    assert.equal(mock.community.length, 0);
    assert.equal(mock.votes.length, 0);
  });
});

describe('Admin Lock Preservation on Community Catalog', () => {
  it('preserves admin-verified fields when is_locked = 1 while still updating contributor_count', async () => {
    const mock = createMockCommunityD1();

    await syncCommunityCatalogVote(mock.db, {
      userId: 'u1',
      title: 'Steins;Gate',
      posterUrl: 'https://i.ibb.co/sg-verified.jpg',
      totalEpisodes: 24,
      type: 'TV Series',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });

    // Admin locks the verified entry
    mock.community[0].is_locked = 1;
    mock.community[0].title = 'Steins;Gate';
    mock.community[0].total_episodes = 24;
    mock.community[0].poster_url = 'https://i.ibb.co/sg-verified.jpg';
    mock.community[0].type = 'TV Series';

    // Three users submit bad/spam values
    for (const [idx, uid] of ['bad_1', 'bad_2', 'bad_3'].entries()) {
      await syncCommunityCatalogVote(mock.db, {
        userId: uid,
        title: 'Steins Gate',
        posterUrl: 'https://i.ibb.co/spam.jpg',
        totalEpisodes: 999,
        type: 'Movie',
        updatedAt: `2026-12-02T10:0${idx}:00.000Z`,
      });
    }

    assert.equal(mock.community[0].is_locked, 1);
    assert.equal(mock.community[0].title, 'Steins;Gate');
    assert.equal(mock.community[0].total_episodes, 24);
    assert.equal(mock.community[0].poster_url, 'https://i.ibb.co/sg-verified.jpg');
    assert.equal(mock.community[0].type, 'TV Series');
    assert.equal(mock.community[0].contributor_count, 4);
  });
});

describe('D1-Only Tracker Suggestions & Hidden Exclusion', () => {
  it('excludes is_hidden = 1 entries, prioritizes Official matches without duplicates, and never scans votes table on search', async () => {
    const mock = createMockCommunityD1([
      {
        id: 101,
        title: 'Naruto Shippuden',
        cover_image: 'https://i.ibb.co/naruto-official.jpg',
        episodes_count: 500,
        type: 'TV Series',
        popularity: 999,
      },
    ]);

    // Seed community entries: 1 duplicate of Official, 1 visible community, 1 hidden community
    mock.community.push(
      {
        id: 1,
        normalized_key: 'narutoshippuden',
        title: 'Naruto Shippuden',
        poster_url: 'https://i.ibb.co/naruto-comm.jpg',
        total_episodes: 500,
        type: 'TV Series',
        contributor_count: 15,
        is_locked: 0,
        is_hidden: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 2,
        normalized_key: 'narutoroadtoninja',
        title: 'Naruto: Road to Ninja',
        poster_url: 'https://i.ibb.co/naruto-rtn.jpg',
        total_episodes: 1,
        type: 'Movie',
        contributor_count: 9,
        is_locked: 0,
        is_hidden: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-02T00:00:00.000Z',
      },
      {
        id: 3,
        normalized_key: 'narutospamentry',
        title: 'Naruto Spam Entry',
        poster_url: 'https://i.ibb.co/spam.jpg',
        total_episodes: 999,
        type: 'TV Series',
        contributor_count: 99,
        is_locked: 0,
        is_hidden: 1,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-03T00:00:00.000Z',
      }
    );

    mock.executedSql.length = 0;

    const request = new Request('https://anidub.example/api/tracker/suggestions?q=naruto');
    const env: CloudflareEnv = { DB: mock.db };
    const response = await handleCommunityCatalogRoutes({
      request,
      env,
      url: new URL(request.url),
      path: '/api/tracker/suggestions',
      method: 'GET',
      jsonResponse: createJsonResponder(request, env),
    });

    assert.ok(response);
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      success: boolean;
      suggestions: Array<{
        source: 'official' | 'community';
        normalized_key: string;
        title: string;
        contributor_count?: number;
      }>;
    };

    assert.equal(body.success, true);
    assert.equal(body.suggestions.length, 2);
    // Official match comes first & deduplicates community duplicate
    assert.equal(body.suggestions[0].source, 'official');
    assert.equal(body.suggestions[0].normalized_key, 'narutoshippuden');
    // Visible community match comes second
    assert.equal(body.suggestions[1].source, 'community');
    assert.equal(body.suggestions[1].normalized_key, 'narutoroadtoninja');
    assert.equal(body.suggestions[1].contributor_count, 9);
    // Hidden entry is excluded
    assert.equal(
      body.suggestions.some((s) => s.normalized_key === 'narutospamentry'),
      false
    );
    // CRITICAL D1 free-tier check: search NEVER queries community_anime_votes
    assert.equal(
      mock.executedSql.some((sql) => /FROM\s+community_anime_votes/i.test(sql)),
      false
    );

    // Short query (< 2 chars) returns empty array with zero D1 queries
    mock.executedSql.length = 0;
    const shortReq = new Request('https://anidub.example/api/tracker/suggestions?q=n');
    const shortRes = await handleCommunityCatalogRoutes({
      request: shortReq,
      env,
      url: new URL(shortReq.url),
      path: '/api/tracker/suggestions',
      method: 'GET',
      jsonResponse: createJsonResponder(shortReq, env),
    });
    assert.ok(shortRes);
    const shortBody = (await shortRes.json()) as { suggestions: unknown[] };
    assert.deepEqual(shortBody.suggestions, []);
    assert.equal(mock.executedSql.length, 0);
  });

  it('caps merged tracker suggestions at 10 results', () => {
    const official = Array.from({ length: 6 }, (_, i) => ({
      source: 'official' as const,
      normalized_key: `official${i}`,
      title: `Official ${i}`,
      poster_url: null,
      total_episodes: 12,
      type: 'TV Series',
    }));
    const community = Array.from({ length: 8 }, (_, i) => ({
      source: 'community' as const,
      normalized_key: `community${i}`,
      title: `Community ${i}`,
      poster_url: null,
      total_episodes: 24,
      type: 'TV Series',
      contributor_count: 10 - i,
    }));
    const merged = mergeTrackerSuggestions(official, community, 10);
    assert.equal(merged.length, 10);
    assert.equal(merged[0].source, 'official');
    assert.equal(merged[6].source, 'community');
  });
});

describe('Personal Tracker ImgBB Upload (No Base64) & Zero External Anime APIs', () => {
  it('enforces <= 2 MB limit, uses ImgBB hosted URLs, and never saves Base64', async () => {
    const oversizedFile = {
      name: 'huge.png',
      type: 'image/png',
      size: MAX_PERSONAL_POSTER_UPLOAD_BYTES + 1,
    } as File;

    await assert.rejects(
      () =>
        uploadPersonalTrackerPoster(oversizedFile, {
          isAuthenticated: true,
          uploadFn: async () => 'https://i.ibb.co/should-not-upload.png',
        }),
      /2 MB/i
    );

    const validFile = { name: 'cover.webp', type: 'image/webp', size: 128 * 1024 } as File;
    const url = await uploadPersonalTrackerPoster(validFile, {
      isAuthenticated: true,
      uploadFn: async () => 'https://i.ibb.co/xyz/cover.webp',
    });
    assert.equal(url, 'https://i.ibb.co/xyz/cover.webp');
    assert.equal(url.startsWith('data:'), false);
  });

  it('ensures PersonalAnimeTrackerView uses D1 suggestions only and makes zero AniList/Jikan/MAL calls', () => {
    const source = readFileSync(
      new URL('../components/PersonalAnimeTrackerView.tsx', import.meta.url),
      'utf8'
    );
    assert.ok(source.includes('getTrackerSuggestions'));
    assert.ok(source.includes('uploadPersonalTrackerPoster'));
    assert.equal(/anilist|jikan|myanimelist/i.test(source), false);
  });

  it('omits Community contributor-count badge from PersonalAnimeTrackerView suggestion rows while keeping poster, metadata, Official badge, and Use action', () => {
    const source = readFileSync(
      new URL('../components/PersonalAnimeTrackerView.tsx', import.meta.url),
      'utf8'
    );
    const suggestionSectionStart = source.indexOf('data-testid="personal-catalog-suggestions"');
    const suggestionSectionEnd = source.indexOf('Live Poster Preview', suggestionSectionStart);
    assert.ok(suggestionSectionStart > 0 && suggestionSectionEnd > suggestionSectionStart);
    const suggestionSection = source.slice(suggestionSectionStart, suggestionSectionEnd);

    assert.equal(suggestionSection.includes('Community •'), false);
    assert.equal(suggestionSection.includes('contributor_count'), false);
    assert.equal(/\b(1\s+user|\d+\s+users|userCount)\b/i.test(suggestionSection), false);
    assert.ok(suggestionSection.includes('PersonalPosterImage'));
    assert.ok(suggestionSection.includes("suggestion.source === 'official'"));
    assert.ok(suggestionSection.includes('Use'));
  });
});
