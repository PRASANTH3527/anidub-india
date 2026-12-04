import { getCloudflareUrl } from '../config/cloudflare';
import { getClerkSessionToken } from '../lib/clerk';
import { CACHE_TTLS, queryCache } from './queryCache';
import type {
  CommunityProfile,
  DubIntelStatus,
  DubRequestItem,
  FavoriteDubItem,
  FeedComment,
  FeedPost,
  FeedPostCategory,
  ProfileAnimeCollection,
  ProfileReviewCard,
  ProfileTierListCard,
  RankTier,
  SquadId,
} from '../utils/communityHubData';

export interface ApiLibraryStats {
  dubsWatched: number;
  episodesTracked: number;
  primaryLanguage: string;
}

export interface ApiProfilePayload {
  clerkUserId: string;
  handle: string;
  displayName: string;
  avatar?: string;
  coverTheme: string;
  coverGradient: string;
  bio: string;
  languageFlair: string;
  squadId: SquadId;
  squadName: string;
  xp: number;
  rankTier: RankTier;
  xpNextTier: number;
  streakDays: number;
  favoriteAnimeIds: string[];
  isPrivate?: boolean;
  isVerifiedCreator?: boolean;
  watchingNowAnimeId?: string | null;
  watchingNowLabel?: string | null;
  watchingNow?: {
    animeId: string;
    title: string;
    slug?: string;
    language?: string;
    platform?: string;
    label: string;
  } | null;
  pinnedPostIds?: string[];
  animeCollections?: ProfileAnimeCollection[];
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isFollowing?: boolean;
  isRequested?: boolean;
  followStatus?: 'none' | 'following' | 'requested';
  followsViewer?: boolean;
  isBlocked?: boolean;
  isBlockedByViewer?: boolean;
  isMuted?: boolean;
  canViewContent?: boolean;
  mutualFollowers?: { count: number; handles: string[] };
  favoriteDubs?: Array<{
    id: number | string;
    title: string;
    year: number;
    language: string;
    platform: string;
    slug?: string;
    coverUrl?: string;
  }>;
  libraryStats?: ApiLibraryStats;
  tierLists?: ProfileTierListCard[];
  reviews?: ProfileReviewCard[];
}

export interface ApiFeedPostPayload {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorRank: RankTier;
  authorSquad: string;
  authorFlair: string;
  authorIsVerified?: boolean;
  postType: 'hot_take' | 'dub_intel' | 'tier_list' | 'recommend_me';
  category: FeedPostCategory;
  title: string;
  content: string;
  animeId?: string | null;
  attachedAnime?: {
    id: number | string;
    title: string;
    year?: number;
    language: string;
    platform: string;
    slug?: string;
  };
  intelStatus?: DubIntelStatus;
  intelStatusRaw?: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED';
  tierList?: { S: string[]; A: string[]; B: string[]; C: string[] } | null;
  isSpoiler: boolean;
  upvotesCount: number;
  commentsCount: number;
  hasUpvoted: boolean;
  isSaved?: boolean;
  isPinned?: boolean;
  reactions?: Record<string, { count: number; reacted: boolean }>;
  createdAt: string;
}

export interface ApiCommentPayload {
  id: string;
  postId: string;
  parentCommentId?: string | null;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorFlair: string;
  authorAvatar?: string;
  authorIsVerified?: boolean;
  content: string;
  recommendedAnimeId?: string | null;
  isBestPick: boolean;
  createdAt: string;
}

export interface ApiDubRequestPayload {
  id: string;
  animeTitle: string;
  animeId?: string | null;
  targetLanguage: string;
  preferredOtt: string;
  requesterId: string;
  requestedByHandle: string;
  reason?: string;
  upvotesCount: number;
  status: string;
  hasUpvoted: boolean;
  createdAt: string;
}

export class CommunityApiError extends Error {
  status: number;
  data: any;

  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = 'CommunityApiError';
    this.status = status;
    this.data = data;
  }
}

function isPublicCommunityGetPath(path: string): boolean {
  const lower = path.toLowerCase();
  if (
    lower.startsWith('/api/social/') ||
    lower.startsWith('/api/admin/') ||
    lower.startsWith('/api/profiles/me') ||
    lower.startsWith('/api/community/chat') ||
    lower.startsWith('/api/community/blocks') ||
    lower.startsWith('/api/community/posts/saved') ||
    lower.includes('feed=following') ||
    lower.includes('tab=following')
  ) {
    return false;
  }
  return (
    lower.startsWith('/api/community/pulse') ||
    lower.startsWith('/api/community/polls') ||
    lower.startsWith('/api/community/squads') ||
    lower.startsWith('/api/community/dialogues') ||
    lower.startsWith('/api/community/dub-requests') ||
    lower.startsWith('/api/community/watch-parties') ||
    lower.startsWith('/api/community/anime-threads') ||
    lower.startsWith('/api/community/posts') ||
    lower.startsWith('/api/profiles/')
  );
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    requireAuth?: boolean;
    cache?: RequestCache;
  } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = false } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let hasAuthToken = false;
  try {
    const token = await getClerkSessionToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
      hasAuthToken = true;
    } else if (requireAuth) {
      throw new CommunityApiError('Please sign in to continue.', 401);
    }
  } catch (err) {
    if (err instanceof CommunityApiError) throw err;
    if (requireAuth) {
      throw new CommunityApiError('Please sign in to continue.', 401);
    }
  }

  const isPublicGet = method === 'GET' && !hasAuthToken && !requireAuth && isPublicCommunityGetPath(path);
  const resolvedCache: RequestCache = options.cache ?? (isPublicGet ? 'default' : 'no-store');

  const url = getCloudflareUrl(path);
  const res = await fetch(url, {
    method,
    headers,
    credentials: 'include',
    cache: resolvedCache,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    throw new CommunityApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      data
    );
  }

  return data as T;
}

export function formatRelativeTime(isoString?: string | null): string {
  if (!isoString) return 'Just now';
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return isoString;
  const diffMs = Math.max(0, Date.now() - parsed);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w ago`;
}

export function mapApiProfileToCommunityProfile(
  api: ApiProfilePayload,
  fallback?: CommunityProfile
): CommunityProfile & {
  clerkUserId?: string;
  isFollowing?: boolean;
  dubsWatched?: number;
  episodesTracked?: number;
  primaryLanguage?: string;
} {
  const favDubs: FavoriteDubItem[] =
    api.favoriteDubs && api.favoriteDubs.length > 0
      ? api.favoriteDubs.map((f, idx) => ({
          id: Number(f.id) || idx + 1,
          title: f.title,
          year: Number(f.year) || 2024,
          language: f.language || 'Tamil',
          platform: f.platform || 'Crunchyroll',
          slug: f.slug,
        }))
      : fallback?.favoriteDubs || [];

  return {
    clerkUserId: api.clerkUserId,
    handle: api.handle,
    displayName: api.displayName,
    avatar: api.avatar || fallback?.avatar,
    coverTheme: api.coverTheme || fallback?.coverTheme || 'neon',
    coverGradient:
      api.coverGradient ||
      fallback?.coverGradient ||
      'from-[#7C5CFF]/45 via-[#6366F1]/25 to-[#0F172A]',
    bio: api.bio ?? fallback?.bio ?? '',
    rankTier: api.rankTier || 'Genin',
    xp: Number(api.xp || 0),
    xpNextTier: Number(api.xpNextTier || 800),
    streakDays: Number(api.streakDays || 1),
    squadId: api.squadId || 'tamil-shinobi',
    squadName: api.squadName || 'Tamil Shinobi',
    languageFlair: api.languageFlair || 'Tamil Dub OG',
    followersCount: Number(api.followersCount || 0),
    followingCount: Number(api.followingCount || 0),
    postsCount: Number(api.postsCount || 0),
    isPrivate: Boolean(api.isPrivate),
    isVerifiedCreator: Boolean(api.isVerifiedCreator),
    isFollowing: Boolean(api.isFollowing),
    isRequested: Boolean(api.isRequested),
    followStatus:
      api.followStatus ||
      (api.isFollowing ? 'following' : api.isRequested ? 'requested' : 'none'),
    followsViewer: Boolean(api.followsViewer),
    isBlocked: Boolean(api.isBlocked),
    isBlockedByViewer: Boolean(api.isBlockedByViewer),
    isMuted: Boolean(api.isMuted),
    canViewContent: api.canViewContent ?? true,
    mutualFollowers: api.mutualFollowers || { count: 0, handles: [] },
    watchingNowAnimeId: api.watchingNowAnimeId || null,
    watchingNowLabel: api.watchingNowLabel || null,
    watchingNow: api.watchingNow || null,
    pinnedPostIds: api.pinnedPostIds || [],
    animeCollections: api.animeCollections || [],
    favoriteAnimeIds: api.favoriteAnimeIds || [],
    dubsWatched: api.libraryStats?.dubsWatched,
    episodesTracked: api.libraryStats?.episodesTracked,
    primaryLanguage: api.libraryStats?.primaryLanguage,
    favoriteDubs: favDubs,
    tierLists: api.tierLists || fallback?.tierLists || [],
    reviews: api.reviews || fallback?.reviews || [],
  };
}

export function mapApiPostToFeedPost(
  api: ApiFeedPostPayload,
  comments: FeedComment[] = []
): FeedPost {
  const defaultReactions: Record<string, { count: number; reacted: boolean }> = {
    '🔥': { count: 0, reacted: false },
    '❤️': { count: 0, reacted: false },
    '💯': { count: 0, reacted: false },
    '😂': { count: 0, reacted: false },
  };
  const mergedReactions = { ...defaultReactions };
  if (api.reactions && typeof api.reactions === 'object') {
    for (const [emoji, summary] of Object.entries(api.reactions)) {
      if (summary && typeof summary === 'object') {
        mergedReactions[emoji] = {
          count: Math.max(0, Number(summary.count || 0)),
          reacted: Boolean(summary.reacted),
        };
      }
    }
  }

  return {
    id: api.id,
    authorId: api.authorId,
    authorHandle: api.authorHandle,
    authorName: api.authorName,
    authorAvatar: api.authorAvatar,
    authorRank: api.authorRank,
    authorSquad: api.authorSquad,
    authorFlair: api.authorFlair,
    authorIsVerified: Boolean(api.authorIsVerified),
    timestamp: formatRelativeTime(api.createdAt),
    category: api.category,
    title: api.title || api.content.slice(0, 80),
    body: api.content,
    isSpoiler: api.isSpoiler,
    intelStatus: api.intelStatus,
    attachedAnime: api.attachedAnime,
    tierList: api.tierList || undefined,
    upvotes: api.upvotesCount,
    upvoted: api.hasUpvoted,
    isSaved: Boolean(api.isSaved),
    isPinned: Boolean(api.isPinned),
    reactions: mergedReactions,
    commentsCount: Number(api.commentsCount || comments.length || 0),
    comments,
  };
}

export function mapApiCommentToFeedComment(api: ApiCommentPayload): FeedComment {
  return {
    id: api.id,
    authorHandle: api.authorHandle,
    authorName: api.authorName,
    authorFlair: api.authorFlair,
    authorAvatar: api.authorAvatar,
    authorIsVerified: Boolean(api.authorIsVerified),
    text: api.content,
    timestamp: formatRelativeTime(api.createdAt),
    isBestPick: api.isBestPick,
  };
}

export function mapApiDubRequestToItem(api: ApiDubRequestPayload): DubRequestItem {
  const allowedLangs = ['Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Bengali'] as const;
  const matched =
    allowedLangs.find((l) => l.toLowerCase() === String(api.targetLanguage).toLowerCase()) ||
    'Tamil';
  return {
    id: api.id,
    animeTitle: api.animeTitle,
    releaseYear: new Date(api.createdAt || Date.now()).getFullYear() || 2025,
    targetLanguage: matched,
    preferredPlatform: api.preferredOtt || 'Crunchyroll',
    requestedByHandle: api.requestedByHandle || 'community_fan',
    reason:
      api.reason || 'High community demand for an official regional Indian dub release!',
    upvotes: api.upvotesCount,
    upvoted: api.hasUpvoted,
  };
}

export function mapCategoryToPostType(
  category: FeedPostCategory
): 'hot_take' | 'dub_intel' | 'tier_list' | 'recommend_me' {
  switch (category) {
    case 'Dub Intel':
      return 'dub_intel';
    case 'Tier Lists':
      return 'tier_list';
    case 'Recommend Me':
      return 'recommend_me';
    default:
      return 'hot_take';
  }
}

// ============================================================================
// Profile APIs
// ============================================================================

export async function fetchMyProfile(): Promise<{
  profile: ApiProfilePayload;
  libraryStats: ApiLibraryStats;
}> {
  return requestJson('/api/profiles/me', { method: 'GET', requireAuth: true });
}

export async function checkHandleAvailability(handle: string): Promise<{
  available: boolean;
  valid: boolean;
  normalized: string;
  message: string;
}> {
  const qs = new URLSearchParams({ handle });
  return requestJson(`/api/profiles/check-handle?${qs.toString()}`, { method: 'GET' });
}

export async function updateMyProfile(payload: {
  handle?: string;
  display_name?: string;
  bio?: string;
  language_flair?: string;
  squad_id?: SquadId;
  cover_theme?: string;
  favorite_anime_ids?: string[];
  avatar_url?: string;
  is_private?: boolean;
  watching_now_anime_id?: string | null;
  watching_now_label?: string | null;
  pinned_post_ids?: string[];
  anime_collections?: ProfileAnimeCollection[];
}): Promise<{ ok: boolean; profile: ApiProfilePayload }> {
  const res = await requestJson<{ ok: boolean; profile: ApiProfilePayload }>('/api/profiles/me', {
    method: 'PUT',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['profile:', 'feed:', 'pulse:', 'arena:squads']);
  return res;
}

export async function fetchPublicProfile(handle: string, options?: { forceRefresh?: boolean }): Promise<{
  profile: ApiProfilePayload;
  posts: ApiFeedPostPayload[];
  tierLists: ProfileTierListCard[];
  reviews: ProfileReviewCard[];
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return queryCache.fetchDeduped(
    `profile:public:${clean}`,
    () => requestJson(`/api/profiles/${clean}`, { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.PUBLIC_PROFILE_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function toggleFollowProfile(handle: string): Promise<{
  ok: boolean;
  handle: string;
  status?: 'none' | 'following' | 'requested';
  isFollowing: boolean;
  isRequested?: boolean;
  followersCount: number;
  followingCount: number;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  const res = await requestJson<{
    ok: boolean;
    handle: string;
    status?: 'none' | 'following' | 'requested';
    isFollowing: boolean;
    isRequested?: boolean;
    followersCount: number;
    followingCount: number;
  }>(`/api/profiles/${clean}/follow`, {
    method: 'POST',
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['profile:', 'feed:']);
  return res;
}

// ============================================================================
// Community Feed & Comments APIs
// ============================================================================

export type CommunityFeedMode = 'for_you' | 'following' | 'trending' | 'dub_updates' | 'my_language';

export async function fetchCommunityPosts(params?: {
  feed?: CommunityFeedMode;
  type?: 'all' | 'hot_take' | 'dub_intel' | 'tier_list' | 'recommend_me';
  language?: string;
  limit?: number;
  offset?: number;
  forceRefresh?: boolean;
}): Promise<{
  posts: ApiFeedPostPayload[];
  feed?: string;
  followingCount?: number;
}> {
  const qs = new URLSearchParams();
  if (params?.feed) qs.set('feed', params.feed);
  if (params?.type) qs.set('type', params.type);
  if (params?.language) qs.set('language', params.language);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return queryCache.fetchDeduped(
    `feed:posts:${suffix}`,
    () => requestJson(`/api/community/posts${suffix}`, { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.FEED_MS,
      forceRefresh: params?.forceRefresh,
    }
  );
}

export async function createCommunityPost(payload: {
  post_type: 'hot_take' | 'dub_intel' | 'tier_list' | 'recommend_me';
  title?: string;
  content: string;
  anime_id?: string | number | null;
  intel_status?: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED';
  tier_list_json?: string | { S: string[]; A: string[]; B: string[]; C: string[] } | null;
  is_spoiler?: boolean;
}): Promise<{ ok: boolean; xpAwarded: number; post: ApiFeedPostPayload }> {
  const res = await requestJson<{ ok: boolean; xpAwarded: number; post: ApiFeedPostPayload }>('/api/community/posts', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['feed:', 'profile:', 'pulse:']);
  return res;
}

export async function toggleCommunityPostVote(postId: string): Promise<{
  ok: boolean;
  postId: string;
  hasUpvoted: boolean;
  upvotesCount: number;
}> {
  const res = await requestJson<{
    ok: boolean;
    postId: string;
    hasUpvoted: boolean;
    upvotesCount: number;
  }>(`/api/community/posts/${encodeURIComponent(postId)}/vote`, {
    method: 'POST',
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['feed:', 'profile:']);
  return res;
}

export async function fetchPostComments(
  postId: string
): Promise<{ comments: ApiCommentPayload[] }> {
  return requestJson(`/api/community/posts/${encodeURIComponent(postId)}/comments`, {
    method: 'GET',
  });
}

export async function createPostComment(
  postId: string,
  payload: {
    content: string;
    parent_comment_id?: string | null;
    recommended_anime_id?: string | number | null;
  }
): Promise<{ ok: boolean; xpAwarded: number; comment: ApiCommentPayload }> {
  const res = await requestJson<{ ok: boolean; xpAwarded: number; comment: ApiCommentPayload }>(
    `/api/community/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: 'POST',
      body: payload as Record<string, unknown>,
      requireAuth: true,
    }
  );
  queryCache.invalidatePrefix(['feed:', 'profile:']);
  return res;
}

export async function awardBestPickComment(commentId: string): Promise<{
  ok: boolean;
  commentId: string;
  postId: string;
  isBestPick: boolean;
  xpAwarded: number;
}> {
  const res = await requestJson<{
    ok: boolean;
    commentId: string;
    postId: string;
    isBestPick: boolean;
    xpAwarded: number;
  }>(`/api/community/comments/${encodeURIComponent(commentId)}/best-pick`, {
    method: 'PATCH',
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['feed:']);
  return res;
}

export async function updateAdminIntelStatus(
  postId: string,
  intelStatus: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED'
): Promise<{
  ok: boolean;
  postId: string;
  intelStatus: DubIntelStatus;
  intelStatusRaw: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED';
}> {
  const res = await requestJson<{
    ok: boolean;
    postId: string;
    intelStatus: DubIntelStatus;
    intelStatusRaw: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED';
  }>(
    `/api/admin/community/posts/${encodeURIComponent(postId)}/intel-status`,
    {
      method: 'PATCH',
      body: { intel_status: intelStatus },
      requireAuth: true,
    }
  );
  queryCache.invalidatePrefix(['feed:']);
  return res;
}

// ============================================================================
// Dub Request Board APIs
// ============================================================================

export async function fetchDubRequests(
  language = 'all',
  options?: { forceRefresh?: boolean }
): Promise<{ requests: ApiDubRequestPayload[] }> {
  const qs = new URLSearchParams({ language });
  return queryCache.fetchDeduped(
    `arena:dub-requests:${language}`,
    () => requestJson(`/api/community/dub-requests?${qs.toString()}`, { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.ARENA_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function createDubRequest(payload: {
  anime_title: string;
  anime_id?: string | number | null;
  target_language: string;
  preferred_ott?: string;
  reason?: string;
}): Promise<{ ok: boolean; xpAwarded: number; request: ApiDubRequestPayload }> {
  const res = await requestJson<{ ok: boolean; xpAwarded: number; request: ApiDubRequestPayload }>(
    '/api/community/dub-requests',
    {
      method: 'POST',
      body: payload as Record<string, unknown>,
      requireAuth: true,
    }
  );
  queryCache.invalidatePrefix(['arena:dub-requests', 'pulse:']);
  return res;
}

export async function toggleDubRequestUpvote(requestId: string): Promise<{
  ok: boolean;
  requestId: string;
  hasUpvoted: boolean;
  upvotesCount: number;
}> {
  const res = await requestJson<{
    ok: boolean;
    requestId: string;
    hasUpvoted: boolean;
    upvotesCount: number;
  }>(`/api/community/dub-requests/${encodeURIComponent(requestId)}/upvote`, {
    method: 'POST',
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['arena:dub-requests', 'pulse:']);
  return res;
}

// ============================================================================
// Phase 2: Community Arena (Pulse, Polls, Squads, Iconic Dialogues)
// ============================================================================

export interface ApiPollOptionPayload {
  index: number;
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export interface ApiPollPayload {
  id: string;
  question: string;
  category: string;
  isFeatured: boolean;
  endsAt: string | null;
  createdAt: string;
  totalVotes: number;
  votedOptionIndex: number | null;
  options: ApiPollOptionPayload[];
}

export interface ApiSquadPayload {
  id: string;
  name: string;
  shortScript: string;
  language: string;
  flairLabel: string;
  accentColor: string;
  motto: string;
  totalXp: number;
  monthlyXp: number;
  membersCount: number;
}

export interface ApiPulseTopCreator {
  handle: string;
  displayName: string;
  avatarUrl?: string;
  xp: number;
  rankTier: string;
  xpNextTier: number;
  squadId: string;
  languageFlair: string;
  streakDays: number;
}

export interface ApiPulseResponse {
  featuredPoll: ApiPollPayload | null;
  squads: ApiSquadPayload[];
  topDubRequest: {
    id: string;
    animeTitle: string;
    targetLanguage: string;
    preferredOtt: string;
    requestedByHandle: string;
    reason: string;
    upvotesCount: number;
  } | null;
  topCreators: ApiPulseTopCreator[];
}

export interface ApiDialoguePayload {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  animeTitle: string;
  animeId: string | null;
  language: string;
  quoteText: string;
  upvotesCount: number;
  hasUpvoted: boolean;
  createdAt: string;
}

export interface ApiChatReactionSummary {
  count: number;
  reacted: boolean;
}

export interface ApiDubRadarCardPayload {
  type: 'dub_radar_update';
  animeId: string;
  animeTitle: string;
  seasonLabel: string;
  language: string;
  previousEps: number;
  currentEps: number;
  totalEps: number | null;
  platform: string;
  poster?: string;
  slug?: string;
}

export interface ApiChatMessagePayload {
  id: number;
  roomId: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorSquadId: string;
  authorXp: number;
  authorRank: string;
  content: string;
  clientMsgId?: string | null;
  replyToId: number | null;
  replyTo: { id: number; authorHandle: string; content: string; isDeleted?: boolean } | null;
  threadRootId?: number | null;
  attachedAnimeId: string | null;
  attachedAnime: {
    id: string | number;
    title: string;
    year?: number;
    languages?: string[];
    platform?: string;
    genres?: string[];
    image?: string;
    slug?: string;
  } | null;
  isSpoiler: boolean;
  spoilerAnimeId?: string | null;
  spoilerSeason?: number | null;
  spoilerEpisode?: number | null;
  isPinned?: boolean;
  pinnedBy?: string | null;
  pinnedAt?: string | null;
  mentions?: string[];
  cardPayload?: ApiDubRadarCardPayload | Record<string, any> | null;
  isSaved?: boolean;
  savedAt?: string | null;
  isDeleted?: boolean;
  editedAt?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  updatedAt?: string;
  reactions: Record<string, ApiChatReactionSummary>;
  createdAt: string;
}

export interface ApiWatchPartyPayload {
  id: string;
  hostId: string;
  hostHandle: string;
  hostName: string;
  animeTitle: string;
  animeId: string | null;
  episodeLabel: string;
  ottPlatform: string;
  watchUrl: string;
  playbackSeconds: number;
  currentSeconds: number;
  isPlaying: boolean;
  stateUpdatedAt: string;
  isActive: boolean;
  chatRoomId: string;
  createdAt: string;
}

export async function fetchCommunityPulse(options?: { forceRefresh?: boolean }): Promise<ApiPulseResponse> {
  return queryCache.fetchDeduped(
    'pulse:overview',
    () => requestJson('/api/community/pulse', { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.PULSE_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function fetchCommunityPolls(options?: { forceRefresh?: boolean }): Promise<{ polls: ApiPollPayload[] }> {
  return queryCache.fetchDeduped(
    'arena:polls',
    () => requestJson('/api/community/polls', { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.ARENA_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function voteCommunityPoll(
  pollId: string,
  optionIndex: number
): Promise<{ ok: boolean; xpAwarded: number; poll: ApiPollPayload }> {
  const res = await requestJson<{ ok: boolean; xpAwarded: number; poll: ApiPollPayload }>(
    `/api/community/polls/${encodeURIComponent(pollId)}/vote`,
    {
      method: 'POST',
      body: { option_index: optionIndex },
      requireAuth: true,
    }
  );
  queryCache.invalidatePrefix(['arena:polls', 'pulse:']);
  return res;
}

export async function createAdminCommunityPoll(payload: {
  question: string;
  category?: 'dub_battle' | 'dream_cast' | 'voice_cast' | 'community_poll';
  options: string[];
  is_featured?: boolean;
  ends_at?: string | null;
}): Promise<{ ok: boolean; poll: ApiPollPayload }> {
  const res = await requestJson<{ ok: boolean; poll: ApiPollPayload }>('/api/admin/community/polls', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['arena:polls', 'pulse:']);
  return res;
}

export async function fetchSquadLeaderboard(options?: { forceRefresh?: boolean }): Promise<{ squads: ApiSquadPayload[] }> {
  return queryCache.fetchDeduped(
    'arena:squads',
    () => requestJson('/api/community/squads', { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.ARENA_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function fetchCommunityDialogues(options?: { forceRefresh?: boolean }): Promise<{ dialogues: ApiDialoguePayload[] }> {
  return queryCache.fetchDeduped(
    'arena:dialogues',
    () => requestJson('/api/community/dialogues', { method: 'GET' }),
    {
      ttlMs: CACHE_TTLS.ARENA_MS,
      forceRefresh: options?.forceRefresh,
    }
  );
}

export async function createCommunityDialogue(payload: {
  anime_title: string;
  anime_id?: string | number | null;
  language: string;
  quote_text: string;
}): Promise<{ ok: boolean; xpAwarded: number; dialogue: ApiDialoguePayload }> {
  const res = await requestJson<{ ok: boolean; xpAwarded: number; dialogue: ApiDialoguePayload }>(
    '/api/community/dialogues',
    {
      method: 'POST',
      body: payload as Record<string, unknown>,
      requireAuth: true,
    }
  );
  queryCache.invalidatePrefix(['arena:dialogues', 'pulse:']);
  return res;
}

export async function toggleDialogueUpvote(dialogueId: string): Promise<{
  ok: boolean;
  dialogueId: string;
  hasUpvoted: boolean;
  upvotesCount: number;
}> {
  const res = await requestJson<{
    ok: boolean;
    dialogueId: string;
    hasUpvoted: boolean;
    upvotesCount: number;
  }>(`/api/community/dialogues/${encodeURIComponent(dialogueId)}/vote`, {
    method: 'POST',
    requireAuth: true,
  });
  queryCache.invalidatePrefix(['arena:dialogues', 'pulse:']);
  return res;
}

// ============================================================================
// Phase 2 + Chat 3.0 Step 2 & Step 3: Free-Tier D1 Live Chat
// ============================================================================

export async function fetchChatMessages(
  roomId: string,
  options?: { afterId?: number; beforeId?: number; updatedSince?: string; limit?: number }
): Promise<{
  roomId: string;
  messages: ApiChatMessagePayload[];
  updatedMessages?: ApiChatMessagePayload[];
  hasMoreOlder?: boolean;
  lastId: number;
  serverTime?: string;
}> {
  const qs = new URLSearchParams();
  if (options?.afterId && options.afterId > 0) qs.set('after_id', String(options.afterId));
  if (options?.beforeId && options.beforeId > 0) qs.set('before_id', String(options.beforeId));
  if (options?.updatedSince) qs.set('updated_since', options.updatedSince);
  if (options?.limit && options.limit > 0) qs.set('limit', String(options.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}${suffix}`, {
    method: 'GET',
  });
}

export async function sendChatMessage(
  roomId: string,
  payload: {
    content: string;
    client_msg_id?: string | null;
    reply_to_id?: number | null;
    thread_root_id?: number | null;
    attached_anime_id?: string | number | null;
    is_spoiler?: boolean;
    spoiler_anime_id?: string | number | null;
    spoiler_season?: number | null;
    spoiler_episode?: number | null;
  }
): Promise<{ ok: boolean; deduplicated?: boolean; xpAwarded: number; message: ApiChatMessagePayload }> {
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}`, {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
}

export async function editChatMessage(
  messageId: number | string,
  content: string
): Promise<{ ok: boolean; message: ApiChatMessagePayload }> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}`, {
    method: 'PATCH',
    body: { content },
    requireAuth: true,
  });
}

export async function deleteChatMessage(
  messageId: number | string
): Promise<{ ok: boolean; deletedId: number; message: ApiChatMessagePayload }> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function toggleChatMessageReaction(
  messageId: number | string,
  emoji: string
): Promise<{
  ok: boolean;
  messageId: number;
  emoji: string;
  reacted: boolean;
  reactions: Record<string, ApiChatReactionSummary>;
}> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}/react`, {
    method: 'POST',
    body: { emoji },
    requireAuth: true,
  });
}

export async function adminDeleteChatMessage(
  messageId: number | string
): Promise<{ ok: boolean; deletedId: number }> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export interface ApiRoomReadSummary {
  roomId: string;
  unreadCount: number;
  lastReadMessageId: number;
  isMuted: boolean;
}

export async function fetchChatUnreadSummary(): Promise<{
  ok: boolean;
  rooms: Record<string, ApiRoomReadSummary>;
  totalUnread: number;
}> {
  return requestJson('/api/community/chat/unread', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function markChatRoomRead(
  roomId: string,
  lastReadMessageId?: number
): Promise<{ ok: boolean; roomId: string; lastReadMessageId: number; isMuted: boolean }> {
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}/read`, {
    method: 'POST',
    body: lastReadMessageId ? { last_read_message_id: lastReadMessageId } : {},
    requireAuth: true,
  });
}

export async function toggleChatRoomMute(
  roomId: string,
  isMuted?: boolean
): Promise<{ ok: boolean; roomId: string; isMuted: boolean }> {
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}/mute`, {
    method: 'PATCH',
    body: isMuted !== undefined ? { is_muted: isMuted } : {},
    requireAuth: true,
  });
}

export interface ApiBlockedUserItem {
  blockedUserId: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  createdAt: string;
}

export async function fetchBlockedUsers(): Promise<{ ok: boolean; blocks: ApiBlockedUserItem[] }> {
  return requestJson('/api/community/blocks', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function blockCommunityUser(
  targetUserIdOrHandle: string
): Promise<{ ok: boolean; blockedUserId: string; handle: string }> {
  return requestJson(`/api/community/blocks/${encodeURIComponent(targetUserIdOrHandle)}`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function unblockCommunityUser(
  targetUserIdOrHandle: string
): Promise<{ ok: boolean; unblockedUserId: string }> {
  return requestJson(`/api/community/blocks/${encodeURIComponent(targetUserIdOrHandle)}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function searchRoomChatMessages(
  roomId: string,
  query: string,
  limit = 30
): Promise<{ ok: boolean; roomId: string; query: string; messages: ApiChatMessagePayload[] }> {
  const qs = new URLSearchParams({ q: query, limit: String(limit) });
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}/search?${qs.toString()}`, {
    method: 'GET',
  });
}

export type ChatReportReason = 'spam' | 'spoilers' | 'piracy' | 'harassment' | 'off_topic';

export async function reportChatMessage(
  messageId: number | string,
  payload: { reason: ChatReportReason; details?: string }
): Promise<{
  ok: boolean;
  report: {
    id: string;
    messageId: number;
    roomId: string;
    reporterId: string;
    reportedUserId: string;
    reason: ChatReportReason;
    details: string | null;
    status: string;
    createdAt: string;
  };
}> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}/report`, {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
}

export interface ApiAdminChatReportItem {
  id: string;
  messageId: number;
  roomId: string;
  reporterId: string;
  reporterHandle: string;
  reporterName: string;
  reportedUserId: string;
  reportedHandle: string;
  reportedName: string;
  reason: string;
  details: string | null;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  messageContent: string;
  messageCreatedAt: string | null;
  messageDeletedAt: string | null;
  isMessageDeleted: boolean;
}

export async function fetchAdminChatReports(
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED' | 'ALL' = 'OPEN'
): Promise<{
  ok: boolean;
  status: string;
  openCount: number;
  reports: ApiAdminChatReportItem[];
}> {
  const qs = new URLSearchParams({ status });
  return requestJson(`/api/admin/community/chat/reports?${qs.toString()}`, {
    method: 'GET',
    requireAuth: true,
  });
}

export async function resolveAdminChatReport(
  reportId: string,
  action: 'DISMISS' | 'DELETE_MESSAGE'
): Promise<{
  ok: boolean;
  reportId: string;
  action: string;
  status: 'DISMISSED' | 'RESOLVED';
  messageId: number;
  resolvedAt: string;
}> {
  return requestJson(`/api/admin/community/chat/reports/${encodeURIComponent(reportId)}`, {
    method: 'PATCH',
    body: { action },
    requireAuth: true,
  });
}

// ============================================================================
// Step 3: AniDub India Exclusive Chat Features
// ============================================================================

export async function publishAdminDubRadarUpdate(payload: {
  anime_id: string | number;
  anime_title: string;
  season_label?: string;
  language: string;
  previous_eps: number;
  current_eps: number;
  total_eps?: number | null;
  platform: string;
  note?: string;
}): Promise<{ ok: boolean; message: ApiChatMessagePayload }> {
  return requestJson('/api/admin/community/dub-radar', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
}

export async function translateChatMessage(
  messageId: number | string,
  targetLang: string
): Promise<{
  ok: boolean;
  messageId: number;
  targetLang: string;
  targetLangLabel: string;
  translated_text: string;
  translatedText: string;
  cached: boolean;
  fallback?: boolean;
}> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}/translate`, {
    method: 'POST',
    body: { target_lang: targetLang },
    requireAuth: true,
  });
}

export interface ApiAnimeDiscussionThread {
  animeId: string;
  roomId: string;
  title: string;
  slug?: string;
  year?: number;
  languages: string[];
  platform?: string;
  poster?: string;
  messageCount: number;
  lastMessageAt: string | null;
  createdAt?: string;
}

export async function fetchAnimeDiscussionThreads(params?: {
  limit?: number;
  q?: string;
}): Promise<{
  ok: boolean;
  threads: ApiAnimeDiscussionThread[];
  catalogMatches?: ApiAnimeDiscussionThread[];
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.q) qs.set('q', params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/community/anime-threads${suffix}`, { method: 'GET' });
}

export async function ensureAnimeDiscussionThread(
  animeId: string | number
): Promise<{ ok: boolean; thread: ApiAnimeDiscussionThread }> {
  return requestJson(`/api/community/anime-threads/${encodeURIComponent(String(animeId))}/ensure`, {
    method: 'POST',
  });
}

export async function fetchChatThreadReplies(
  roomId: string,
  rootMessageId: number | string
): Promise<{
  ok: boolean;
  roomId: string;
  rootId: number;
  rootMessage: ApiChatMessagePayload | null;
  replies: ApiChatMessagePayload[];
}> {
  return requestJson(
    `/api/community/chat/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(String(rootMessageId))}`,
    { method: 'GET' }
  );
}

export async function togglePinChatMessage(
  messageId: number | string,
  isPinned?: boolean
): Promise<{ ok: boolean; messageId: number; isPinned: boolean; message: ApiChatMessagePayload }> {
  return requestJson(`/api/admin/community/chat/messages/${encodeURIComponent(String(messageId))}/pin`, {
    method: 'PATCH',
    body: isPinned !== undefined ? { is_pinned: isPinned } : {},
    requireAuth: true,
  });
}

export async function fetchPinnedRoomMessages(
  roomId: string
): Promise<{ ok: boolean; roomId: string; messages: ApiChatMessagePayload[] }> {
  return requestJson(`/api/community/chat/${encodeURIComponent(roomId)}/pinned`, {
    method: 'GET',
  });
}

export async function fetchSavedChatMessages(): Promise<{
  ok: boolean;
  messages: ApiChatMessagePayload[];
}> {
  return requestJson('/api/community/chat/saved', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function saveChatMessage(
  messageId: number | string
): Promise<{ ok: boolean; messageId: number; isSaved: boolean; savedAt: string }> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}/save`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function unsaveChatMessage(
  messageId: number | string
): Promise<{ ok: boolean; messageId: number; isSaved: boolean }> {
  return requestJson(`/api/community/chat/messages/${encodeURIComponent(String(messageId))}/save`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export interface ApiMentionUserSuggestion {
  userId: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  squadId: string;
  xp: number;
}

export async function searchCommunityMentions(
  q: string
): Promise<{ ok: boolean; users: ApiMentionUserSuggestion[] }> {
  const qs = new URLSearchParams({ q });
  return requestJson(`/api/community/mentions/search?${qs.toString()}`, {
    method: 'GET',
  });
}

// ============================================================================
// Phase 2: Legal Watch Party Companion Rooms (Host-Only Sync)
// ============================================================================

export async function fetchWatchParties(): Promise<{ watchParties: ApiWatchPartyPayload[] }> {
  return requestJson('/api/community/watch-parties', { method: 'GET' });
}

export async function createWatchParty(payload: {
  anime_title: string;
  anime_id?: string | number | null;
  episode_label: string;
  ott_platform: string;
}): Promise<{ ok: boolean; watchParty: ApiWatchPartyPayload }> {
  return requestJson('/api/community/watch-parties', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
}

export async function syncWatchParty(
  partyId: string,
  payload: {
    playback_seconds?: number;
    is_playing?: boolean;
    is_active?: boolean;
  }
): Promise<{
  ok: boolean;
  watchParty: {
    id: string;
    hostId: string;
    playbackSeconds: number;
    currentSeconds: number;
    isPlaying: boolean;
    stateUpdatedAt: string;
    isActive: boolean;
  };
}> {
  return requestJson(`/api/community/watch-parties/${encodeURIComponent(partyId)}/sync`, {
    method: 'PATCH',
    body: payload as Record<string, unknown>,
    requireAuth: true,
  });
}

// ============================================================================
// Phase A: Full Instagram-Level Social Graph, Reactions, Bookmarks & Discovery
// ============================================================================

export interface ApiSocialFollowResult {
  ok: boolean;
  handle: string;
  status: 'none' | 'following' | 'requested';
  isFollowing: boolean;
  isRequested: boolean;
  followersCount: number;
  followingCount: number;
}

export async function followUserByHandle(handle: string): Promise<ApiSocialFollowResult> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/follow/${clean}`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function unfollowUserByHandle(handle: string): Promise<ApiSocialFollowResult> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/follow/${clean}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function removeFollowerByHandle(handle: string): Promise<{
  ok: boolean;
  removedHandle: string;
  followersCount: number;
  followingCount: number;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/followers/${clean}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export interface ApiFollowRequestItem {
  requesterId: string;
  handle: string;
  displayName: string;
  avatar?: string;
  squadId: string;
  languageFlair: string;
  isVerifiedCreator: boolean;
  status: string;
  createdAt: string;
}

export async function fetchFollowRequests(): Promise<{
  ok: boolean;
  requests: ApiFollowRequestItem[];
  count: number;
}> {
  return requestJson('/api/social/follow-requests', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function acceptFollowRequest(requesterIdOrHandle: string): Promise<{
  ok: boolean;
  requesterId: string;
  handle: string;
  status: string;
  followersCount: number;
  followingCount: number;
}> {
  return requestJson(
    `/api/social/follow-requests/${encodeURIComponent(requesterIdOrHandle)}/accept`,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export async function declineFollowRequest(requesterIdOrHandle: string): Promise<{
  ok: boolean;
  requesterId: string;
  handle: string;
  status: string;
  followersCount: number;
  followingCount: number;
}> {
  return requestJson(
    `/api/social/follow-requests/${encodeURIComponent(requesterIdOrHandle)}/decline`,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export interface ApiFollowListItem {
  clerkUserId: string;
  handle: string;
  displayName: string;
  avatar?: string;
  squadId: string;
  languageFlair: string;
  rankTier: RankTier;
  isVerifiedCreator: boolean;
  isPrivate: boolean;
  followsViewer: boolean;
  viewerFollows: boolean;
  isRequested: boolean;
  isSelf: boolean;
}

export async function fetchProfileFollowers(
  handle: string,
  params?: { q?: string; limit?: number; offset?: number }
): Promise<{
  ok: boolean;
  handle: string;
  listType: 'followers';
  users: ApiFollowListItem[];
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/social/profiles/${clean}/followers${suffix}`, { method: 'GET' });
}

export async function fetchProfileFollowing(
  handle: string,
  params?: { q?: string; limit?: number; offset?: number }
): Promise<{
  ok: boolean;
  handle: string;
  listType: 'following';
  users: ApiFollowListItem[];
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/social/profiles/${clean}/following${suffix}`, { method: 'GET' });
}

export type DiscoverPeopleFilter = 'for_you' | 'similar_taste' | 'same_language' | 'new_members';

export interface ApiDiscoverUserItem {
  clerkUserId: string;
  handle: string;
  displayName: string;
  avatar?: string;
  bio: string;
  squadId: SquadId;
  squadName: string;
  languageFlair: string;
  primaryLanguage: string;
  rankTier: RankTier;
  xp: number;
  isVerifiedCreator: boolean;
  isPrivate: boolean;
  followersCount: number;
  followingCount: number;
  followsViewer: boolean;
  viewerFollows: boolean;
  isRequested: boolean;
  mutualFollowersCount: number;
  mutualFollowerHandles: string[];
  tasteMatchPct: number | null;
  createdAt?: string | null;
}

export async function fetchSocialDiscover(params?: {
  q?: string;
  filter?: DiscoverPeopleFilter;
  limit?: number;
}): Promise<{
  ok: boolean;
  filter: string;
  query: string;
  users: ApiDiscoverUserItem[];
}> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.filter) qs.set('filter', params.filter);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/social/discover${suffix}`, { method: 'GET' });
}

export async function muteUserByHandle(handle: string): Promise<{
  ok: boolean;
  handle: string;
  mutedUserId: string;
  isMuted: boolean;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/mute/${clean}`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function unmuteUserByHandle(handle: string): Promise<{
  ok: boolean;
  handle: string;
  mutedUserId: string;
  isMuted: boolean;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/mute/${clean}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function toggleAdminVerifyProfile(
  handle: string,
  isVerifiedCreator?: boolean
): Promise<{
  ok: boolean;
  handle: string;
  isVerifiedCreator: boolean;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/admin/profiles/${clean}/verify`, {
    method: 'PATCH',
    body: isVerifiedCreator !== undefined ? { is_verified_creator: isVerifiedCreator } : {},
    requireAuth: true,
  });
}

export async function togglePinMyPost(postId: string): Promise<{
  ok: boolean;
  postId: string;
  isPinned: boolean;
  pinnedPostIds: string[];
}> {
  return requestJson(`/api/profiles/me/pin-post/${encodeURIComponent(postId)}`, {
    method: 'PATCH',
    requireAuth: true,
  });
}

export async function toggleCommunityPostReaction(
  postId: string,
  emoji: string
): Promise<{
  ok: boolean;
  postId: string;
  emoji: string;
  reacted: boolean;
  reactions: Record<string, { count: number; reacted: boolean }>;
}> {
  return requestJson(`/api/community/posts/${encodeURIComponent(postId)}/react`, {
    method: 'POST',
    body: { emoji },
    requireAuth: true,
  });
}

export async function saveCommunityPost(postId: string): Promise<{
  ok: boolean;
  postId: string;
  isSaved: boolean;
}> {
  return requestJson(`/api/community/posts/${encodeURIComponent(postId)}/save`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function unsaveCommunityPost(postId: string): Promise<{
  ok: boolean;
  postId: string;
  isSaved: boolean;
}> {
  return requestJson(`/api/community/posts/${encodeURIComponent(postId)}/save`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function fetchSavedCommunityPosts(): Promise<{
  ok: boolean;
  posts: ApiFeedPostPayload[];
  count: number;
}> {
  return requestJson('/api/community/posts/saved', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function blockUserByHandle(
  handle: string
): Promise<{ ok: boolean; blockedUserId: string }> {
  return blockCommunityUser(handle.replace(/^@+/, '').toLowerCase());
}

export async function unblockUserByHandle(
  handle: string
): Promise<{ ok: boolean; unblockedUserId: string }> {
  return unblockCommunityUser(handle.replace(/^@+/, '').toLowerCase());
}

export async function pinProfilePost(postId: string) {
  return togglePinMyPost(postId);
}

export async function unpinProfilePost(postId: string) {
  return togglePinMyPost(postId);
}

export async function fetchSavedPosts() {
  return fetchSavedCommunityPosts();
}

// =========================================================================
// PHASE B: PRIVATE 1-TO-1 DIRECT MESSAGES & DATABASE-BACKED ACTIVITY CENTER
// =========================================================================

export type DmPermissionLevel = 'everyone' | 'followers_only' | 'nobody';

export interface ApiDmParticipantProfile {
  userId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  isVerifiedCreator: boolean;
  rank: string;
  xp: number;
  watchingNowLabel: string | null;
}

export interface ApiDmConversation {
  id: string;
  requestStatus: 'ACCEPTED' | 'PENDING' | 'DECLINED';
  initiatedBy: string;
  isInitiator: boolean;
  lastMessageId: number;
  lastMessagePreview: string;
  lastMessageAt: string | null;
  createdAt: string | null;
  unreadCount: number;
  lastReadMessageId: number;
  recipientLastReadMessageId: number;
  isMuted: boolean;
  isArchived: boolean;
  otherParticipant: ApiDmParticipantProfile;
}

export interface ApiDmAttachedAnime {
  id: string;
  title: string;
  slug: string;
  year: number | null;
  languages: string[];
  platform: string;
  poster: string | null;
}

export interface ApiDmMessage {
  id: number;
  conversationId: string;
  senderId: string;
  senderHandle: string;
  senderDisplayName: string;
  senderAvatarUrl: string | null;
  senderIsVerified: boolean;
  content: string;
  attachedAnimeId: string | null;
  attachedAnime: ApiDmAttachedAnime | null;
  replyToId: number | null;
  replyPreview: {
    id: number;
    senderHandle: string;
    senderDisplayName: string;
    content: string;
  } | null;
  reactions: Record<string, { count: number; reacted: boolean }>;
  clientMsgId: string | null;
  deletedAt: string | null;
  isDeleted: boolean;
  createdAt: string;
}

export type SocialNotificationType =
  | 'follow'
  | 'follow_request'
  | 'follow_accept'
  | 'post_like'
  | 'comment_reply'
  | 'mention'
  | 'dm_request'
  | 'dub_update';

export interface ApiSocialNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actor: {
    userId: string;
    handle: string;
    displayName: string;
    avatarUrl: string | null;
    isVerifiedCreator: boolean;
    rank: string;
  };
  type: SocialNotificationType;
  entityType: string | null;
  entityId: string | null;
  previewText: string;
  isRead: boolean;
  createdAt: string;
  viewerFollowsActor: boolean;
  hasPendingFollowRequestFromActor: boolean;
}

export async function fetchDmPrivacySettings(): Promise<{
  ok: boolean;
  userId: string;
  dmPermission: DmPermissionLevel;
  updatedAt?: string | null;
}> {
  return requestJson('/api/social/privacy', {
    method: 'GET',
    requireAuth: true,
  });
}

export async function updateDmPrivacySettings(
  dmPermission: DmPermissionLevel
): Promise<{
  ok: boolean;
  userId: string;
  dmPermission: DmPermissionLevel;
  updatedAt: string;
}> {
  return requestJson('/api/social/privacy', {
    method: 'PUT',
    body: { dm_permission: dmPermission },
    requireAuth: true,
  });
}

export async function startDmConversationByHandle(
  handle: string
): Promise<{
  ok: boolean;
  created?: boolean;
  conversation: ApiDmConversation;
}> {
  const clean = encodeURIComponent(handle.replace(/^@+/, '').toLowerCase());
  return requestJson(`/api/social/dm/start/${clean}`, {
    method: 'POST',
    requireAuth: true,
  });
}

export async function fetchDmConversations(params?: {
  bucket?: 'inbox' | 'requests';
  q?: string;
}): Promise<{
  ok: boolean;
  bucket: 'inbox' | 'requests';
  conversations: ApiDmConversation[];
  pendingRequestsCount: number;
  totalUnreadCount: number;
}> {
  const qs = new URLSearchParams();
  if (params?.bucket) qs.set('bucket', params.bucket);
  if (params?.q) qs.set('q', params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/social/dm/conversations${suffix}`, {
    method: 'GET',
    requireAuth: true,
  });
}

export async function acceptDmRequest(conversationId: string): Promise<{
  ok: boolean;
  conversationId: string;
  requestStatus: 'ACCEPTED';
}> {
  return requestJson(
    `/api/social/dm/conversations/${encodeURIComponent(conversationId)}/accept`,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export async function declineDmRequest(conversationId: string): Promise<{
  ok: boolean;
  conversationId: string;
  requestStatus: 'DECLINED';
}> {
  return requestJson(
    `/api/social/dm/conversations/${encodeURIComponent(conversationId)}/decline`,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export async function fetchDmMessages(
  conversationId: string,
  params?: {
    afterId?: number;
    beforeId?: number;
    limit?: number;
  }
): Promise<{
  ok: boolean;
  conversation: ApiDmConversation;
  messages: ApiDmMessage[];
  recipientLastReadMessageId: number;
  hasMoreOlder: boolean;
}> {
  const qs = new URLSearchParams();
  if (params?.afterId && params.afterId > 0) qs.set('after_id', String(params.afterId));
  if (params?.beforeId && params.beforeId > 0) qs.set('before_id', String(params.beforeId));
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(
    `/api/social/dm/conversations/${encodeURIComponent(conversationId)}/messages${suffix}`,
    {
      method: 'GET',
      requireAuth: true,
    }
  );
}

export async function sendDmMessage(
  conversationId: string,
  payload: {
    content?: string;
    attachedAnimeId?: string | null;
    replyToId?: number | null;
    clientMsgId?: string | null;
  }
): Promise<{
  ok: boolean;
  deduplicated?: boolean;
  message: ApiDmMessage;
}> {
  return requestJson(
    `/api/social/dm/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      body: {
        content: payload.content ?? '',
        attached_anime_id: payload.attachedAnimeId ?? null,
        reply_to_id: payload.replyToId ?? null,
        client_msg_id: payload.clientMsgId ?? null,
      },
      requireAuth: true,
    }
  );
}

export async function markDmConversationRead(
  conversationId: string,
  lastReadMessageId?: number
): Promise<{
  ok: boolean;
  conversationId: string;
  lastReadMessageId: number;
}> {
  return requestJson(
    `/api/social/dm/conversations/${encodeURIComponent(conversationId)}/read`,
    {
      method: 'POST',
      body: lastReadMessageId ? { last_read_message_id: lastReadMessageId } : {},
      requireAuth: true,
    }
  );
}

export async function toggleDmMessageReaction(
  messageId: number,
  emoji: string
): Promise<{
  ok: boolean;
  messageId: number;
  emoji: string;
  reacted: boolean;
  reactions: Record<string, { count: number; reacted: boolean }>;
}> {
  return requestJson(`/api/social/dm/messages/${encodeURIComponent(String(messageId))}/react`, {
    method: 'POST',
    body: { emoji },
    requireAuth: true,
  });
}

export async function deleteDmMessage(messageId: number): Promise<{
  ok: boolean;
  messageId: number;
  deletedAt: string;
}> {
  return requestJson(`/api/social/dm/messages/${encodeURIComponent(String(messageId))}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function reportDmMessage(
  messageId: number,
  reason: string,
  details?: string
): Promise<{
  ok: boolean;
  report: {
    id: string;
    messageId: number;
    conversationId: string;
    reason: string;
    status: string;
    createdAt: string;
  };
}> {
  return requestJson(`/api/social/dm/messages/${encodeURIComponent(String(messageId))}/report`, {
    method: 'POST',
    body: { reason, details },
    requireAuth: true,
  });
}

export async function fetchSocialNotifications(params?: {
  tab?: 'all' | 'follows' | 'replies' | 'mentions';
  limit?: number;
  summaryOnly?: boolean;
}): Promise<{
  ok: boolean;
  tab: 'all' | 'follows' | 'replies' | 'mentions';
  notifications: ApiSocialNotification[];
  unreadCount: number;
  summaryOnly?: boolean;
}> {
  const qs = new URLSearchParams();
  if (params?.summaryOnly) {
    qs.set('summary_only', '1');
  } else {
    if (params?.tab) qs.set('tab', params.tab);
    if (params?.limit) qs.set('limit', String(params.limit));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/social/notifications${suffix}`, {
    method: 'GET',
    requireAuth: true,
  });
}

export async function markSocialNotificationsRead(
  ids?: string[]
): Promise<{
  ok: boolean;
  unreadCount: number;
}> {
  return requestJson('/api/social/notifications/read', {
    method: 'POST',
    body: ids && ids.length > 0 ? { ids } : {},
    requireAuth: true,
  });
}


