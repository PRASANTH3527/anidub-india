import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Share2,
  Check,
  Sparkles,
  Award,
  Flame,
  Star,
  Edit3,
  MessageSquare,
  ShieldCheck,
  ExternalLink,
  X,
  AtSign,
  Users,
} from 'lucide-react';
import {
  CommunityProfile,
  FeedPost,
  REGIONAL_SQUADS_LIST,
  SquadId,
  getOwnCommunityProfile,
  resolveCommunityProfileByHandle,
  sanitizeHandleInput,
  saveOwnCommunityProfile,
  validateUserHandle,
} from '../../utils/communityHubData';
import { MyAnimeCardModal } from '../MyAnimeCardModal';
import { AnimePosterThumb } from './AnimePosterThumb';
import {
  CommunityApiError,
  checkHandleAvailability,
  fetchMyProfile,
  fetchPublicProfile,
  mapApiPostToFeedPost,
  mapApiProfileToCommunityProfile,
  toggleFollowProfile,
  updateMyProfile,
} from '../../services/communityApi';

export interface PublicProfileModalProps {
  handle: string;
  currentUser?: { id?: string; name?: string; email?: string; avatar?: string } | null;
  feedPosts?: FeedPost[];
  catalogList?: any[];
  onClose: () => void;
  onSelectAnime?: (anime: any) => void;
  onOpenChatRoom?: () => void;
  onOpenEditProfile?: () => void;
  onOpenAuth?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

const RANK_RING_COLORS: Record<string, string> = {
  Genin: 'ring-emerald-400/80 text-emerald-500 bg-emerald-500/12 border-emerald-500/30',
  Jonin: 'ring-sky-400/80 text-sky-500 bg-sky-500/12 border-sky-500/30',
  Hashira: 'ring-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--accent-primary)]/12 border-[var(--accent-primary)]/35',
  'Dub Legend': 'ring-amber-400 text-amber-500 bg-amber-500/12 border-amber-500/35',
};

const FOLLOWED_HANDLES_STORAGE_KEY = 'anidub_followed_handles_v1';

export const PublicProfileModal: React.FC<PublicProfileModalProps> = ({
  handle,
  currentUser,
  feedPosts = [],
  catalogList = [],
  onClose,
  onSelectAnime,
  onOpenChatRoom,
  onOpenEditProfile,
  onOpenAuth,
  onShowToast,
}) => {
  const ownProfile = useMemo(() => getOwnCommunityProfile(currentUser), [currentUser]);
  const cleanHandle = sanitizeHandleInput(handle);
  const isOwnProfile = cleanHandle === ownProfile.handle;

  const fallbackProfile: CommunityProfile = useMemo(
    () => (isOwnProfile ? ownProfile : resolveCommunityProfileByHandle(cleanHandle, currentUser)),
    [cleanHandle, isOwnProfile, ownProfile, currentUser]
  );

  const [liveProfile, setLiveProfile] = useState<CommunityProfile | null>(null);
  const [livePosts, setLivePosts] = useState<FeedPost[] | null>(null);
  const [liveIsFollowing, setLiveIsFollowing] = useState<boolean | null>(null);
  const [liveFollowersCount, setLiveFollowersCount] = useState<number | null>(null);
  const [isFollowPending, setIsFollowPending] = useState(false);

  const [activeTab, setActiveTab] = useState<'Posts' | 'Tier Lists' | 'Reviews'>('Posts');
  const [isAnimeCardModalOpen, setIsAnimeCardModalOpen] = useState(false);
  const [followedHandles, setFollowedHandles] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(FOLLOWED_HANDLES_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  });

  // Hydrate live public profile from Cloudflare D1 (/api/profiles/:handle or /api/profiles/me)
  useEffect(() => {
    let active = true;
    setLiveProfile(null);
    setLivePosts(null);
    setLiveIsFollowing(null);
    setLiveFollowersCount(null);

    const loadLiveProfile = async () => {
      try {
        if (isOwnProfile && currentUser?.id) {
          const meRes = await fetchMyProfile();
          if (!active || !meRes?.profile) return;
          const mapped = mapApiProfileToCommunityProfile(meRes.profile, fallbackProfile);
          setLiveProfile(mapped);
          setLiveFollowersCount(mapped.followersCount);
          // Also fetch public feed/reviews for own handle
          const pubRes = await fetchPublicProfile(mapped.handle).catch(() => null);
          if (active && pubRes) {
            setLiveProfile(mapApiProfileToCommunityProfile(pubRes.profile, mapped));
            setLivePosts((pubRes.posts || []).map((p) => mapApiPostToFeedPost(p)));
          }
          return;
        }
        const pubRes = await fetchPublicProfile(cleanHandle);
        if (!active || !pubRes?.profile) return;
        const mapped = mapApiProfileToCommunityProfile(pubRes.profile, fallbackProfile);
        setLiveProfile(mapped);
        setLiveIsFollowing(Boolean(pubRes.profile.isFollowing));
        setLiveFollowersCount(mapped.followersCount);
        setLivePosts((pubRes.posts || []).map((p) => mapApiPostToFeedPost(p)));
      } catch {
        // Gracefully retain local/seeded profile if D1 doesn't have this seeded handle yet
      }
    };

    void loadLiveProfile();
    return () => {
      active = false;
    };
  }, [cleanHandle, isOwnProfile, currentUser?.id, fallbackProfile]);

  const profile: CommunityProfile = liveProfile || fallbackProfile;

  const isFollowing =
    liveIsFollowing !== null ? liveIsFollowing : followedHandles.includes(profile.handle);
  const displayFollowersCount =
    liveFollowersCount !== null
      ? liveFollowersCount
      : profile.followersCount + (isFollowing && !isOwnProfile ? 1 : 0);

  const handleToggleFollow = async () => {
    if (isOwnProfile) {
      onOpenEditProfile?.();
      return;
    }
    if (!currentUser?.id) {
      onShowToast?.(`Sign in to follow @${profile.handle}`, 'info');
      onOpenAuth?.();
      return;
    }
    if (isFollowPending) return;

    const prevFollowing = isFollowing;
    const prevCount = displayFollowersCount;
    const optimisticNext = !prevFollowing;

    // Optimistic UI update
    setLiveIsFollowing(optimisticNext);
    setLiveFollowersCount(Math.max(0, prevCount + (optimisticNext ? 1 : -1)));
    const nextLocal = optimisticNext
      ? Array.from(new Set([...followedHandles, profile.handle]))
      : followedHandles.filter((h) => h !== profile.handle);
    setFollowedHandles(nextLocal);
    try {
      localStorage.setItem(FOLLOWED_HANDLES_STORAGE_KEY, JSON.stringify(nextLocal));
    } catch {
      // ignore
    }

    setIsFollowPending(true);
    try {
      const res = await toggleFollowProfile(profile.handle);
      setLiveIsFollowing(res.isFollowing);
      setLiveFollowersCount(res.followersCount);
      onShowToast?.(
        res.isFollowing ? `Now following @${profile.handle}` : `Unfollowed @${profile.handle}`,
        'info'
      );
    } catch (err: any) {
      if (err instanceof CommunityApiError && (err.status === 401 || err.status === 400)) {
        setLiveIsFollowing(prevFollowing);
        setLiveFollowersCount(prevCount);
        onShowToast?.(err.message, err.status === 401 ? 'info' : 'error');
        if (err.status === 401) onOpenAuth?.();
      } else {
        // Keep optimistic state for seeded/offline profiles
        onShowToast?.(
          optimisticNext ? `Now following @${profile.handle}` : `Unfollowed @${profile.handle}`,
          'info'
        );
      }
    } finally {
      setIsFollowPending(false);
    }
  };

  const handleShareProfile = async () => {
    const shareUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}/u/${profile.handle}`
        : `https://anidub.in/u/${profile.handle}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
      onShowToast?.(`Copied @${profile.handle} profile link!`, 'success');
    } catch {
      onShowToast?.(`Profile link: /u/${profile.handle}`, 'info');
    }
  };

  const userPosts = useMemo(() => {
    if (livePosts && livePosts.length > 0) return livePosts;
    return feedPosts.filter((p) => sanitizeHandleInput(p.authorHandle) === profile.handle);
  }, [livePosts, feedPosts, profile.handle]);

  const xpPercent = Math.min(
    100,
    Math.max(8, Math.round((profile.xp / Math.max(1, profile.xpNextTier)) * 100))
  );
  const ringStyle = RANK_RING_COLORS[profile.rankTier] || RANK_RING_COLORS.Hashira;

  const handleOpenFavDub = (fav: { id: number; title: string; slug?: string; year: number; language: string }) => {
    if (!onSelectAnime) return;
    const found = Array.isArray(catalogList)
      ? catalogList.find(
          (a: any) =>
            String(a.id) === String(fav.id) ||
            (fav.slug && a.slug === fav.slug) ||
            String(a.title || '').toLowerCase() === fav.title.toLowerCase()
        )
      : null;
    if (found) {
      onClose();
      onSelectAnime(found);
    } else {
      onClose();
      onSelectAnime({
        id: fav.id,
        title: fav.title,
        releaseYear: fav.year,
        languages: fav.language,
        slug: fav.slug,
      });
    }
  };

  return (
    <div
      data-testid="public-profile-modal"
      className="fixed inset-0 z-[90] bg-[var(--bg-canvas)]/95 backdrop-blur-md overflow-y-auto text-[var(--text-primary)]"
    >
      <div className="max-w-[780px] mx-auto min-h-dvh bg-[var(--bg-surface)] border-x border-[var(--border-subtle)] pb-24">
        {/* Top Cover Banner with Floating Back & Share Controls */}
        <div
          className={`relative h-32 sm:h-40 w-full bg-gradient-to-br ${profile.coverGradient} border-b border-[var(--border-subtle)]/60 px-3 sm:px-4 pt-3 flex items-start justify-between gap-2`}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Community Hub"
            data-testid="close-public-profile"
            className="h-8 px-2.5 sm:px-3 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white text-[12px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isOwnProfile && (
              <button
                type="button"
                onClick={() => setIsAnimeCardModalOpen(true)}
                data-testid="public-profile-anime-card-btn"
                className="h-8 px-2.5 sm:px-3 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] border border-[var(--border-subtle)] text-[var(--accent-on-primary)] text-[11.5px] sm:text-[12px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Anime Card</span>
                <span className="hidden sm:inline">Share My Anime Card</span>
              </button>
            )}
            {isOwnProfile && onOpenEditProfile && (
              <button
                type="button"
                onClick={onOpenEditProfile}
                aria-label="Edit @handle"
                title="Edit @handle"
                data-testid="open-edit-handle-btn"
                className="h-8 w-8 sm:w-auto sm:px-3 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Edit @handle</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleShareProfile}
              aria-label="Share Profile"
              title="Share Profile"
              data-testid="share-public-profile"
              className="h-8 w-8 sm:w-auto sm:px-3 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Share Profile</span>
            </button>
          </div>
        </div>

        {/* Instagram-Style Header: Avatar + 3-Col Stats Row */}
        <div className="px-4 sm:px-6 -mt-10 space-y-4">
          <div className="flex items-end justify-between gap-4">
            {/* Avatar with Rank Ring */}
            <div className="relative shrink-0">
              {profile.avatar ? (
                <img
                  src={profile.avatar}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover ring-4 ${ringStyle} bg-[var(--bg-elevated)]`}
                />
              ) : (
                <div
                  className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full ring-4 ${ringStyle} bg-[var(--bg-elevated)] flex items-center justify-center text-2xl font-extrabold text-[var(--text-primary)]`}
                >
                  {profile.displayName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <span className="absolute -bottom-1 right-0 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]/70 text-[10px] font-extrabold text-[var(--accent-primary)] shadow-xs">
                {profile.rankTier}
              </span>
            </div>

            {/* Clean Unboxed 3-Column Instagram Stats Row */}
            <div
              data-testid="profile-instagram-stats"
              className="flex-1 grid grid-cols-3 gap-2 pt-10 text-center"
            >
              <div className="py-1">
                <div className="text-[17px] sm:text-[19px] font-extrabold text-[var(--text-primary)] tabular-nums leading-tight">
                  {Math.max(profile.postsCount, userPosts.length)}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] font-medium mt-0.5">
                  Posts
                </div>
              </div>
              <div className="py-1">
                <div
                  data-testid="profile-followers-count"
                  className="text-[17px] sm:text-[19px] font-extrabold text-[var(--text-primary)] tabular-nums leading-tight"
                >
                  {displayFollowersCount}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] font-medium mt-0.5">
                  Followers
                </div>
              </div>
              <div className="py-1">
                <div className="text-[17px] sm:text-[19px] font-extrabold text-[var(--text-primary)] tabular-nums leading-tight">
                  {profile.followingCount}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] font-medium mt-0.5">
                  Following
                </div>
              </div>
            </div>
          </div>

          {/* Handle, Name, Squad & Language Flair */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[19px] sm:text-[21px] font-extrabold text-[var(--text-primary)] leading-tight tracking-tight">
                {profile.displayName}
              </h1>
              <span
                data-testid="public-profile-handle"
                className="text-[13.5px] font-bold text-[var(--accent-primary)]"
              >
                @{profile.handle}
              </span>
              {profile.isVerifiedCreator && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[10.5px] font-bold text-emerald-500 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Verified Fan</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--accent-primary)]">
                {profile.languageFlair}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1 font-medium">
                <Users className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{profile.squadName}</span>
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1 font-bold text-amber-500">
                <Flame className="w-3.5 h-3.5" />
                <span>{profile.streakDays}d streak</span>
              </span>
            </div>

            <p className="text-[13.5px] text-[var(--text-secondary)] leading-relaxed pt-0.5">
              {profile.bio}
            </p>
          </div>

          {/* Action Row: Follow / Following Toggle + Message / Squad Pill */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleFollow}
              data-testid="public-profile-follow-btn"
              className={`flex-1 h-9.5 rounded-full font-bold text-[13px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                isOwnProfile
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]/80'
                  : isFollowing
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-[var(--accent-primary)]/40'
                    : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] shadow-xs'
              }`}
            >
              {isOwnProfile ? (
                <>
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Profile &amp; @handle</span>
                </>
              ) : isFollowing ? (
                <>
                  <Check className="w-4 h-4 text-emerald-500" />
                  <span>Following</span>
                </>
              ) : (
                <span>Follow @{profile.handle}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenChatRoom?.();
              }}
              className="h-9.5 px-4 rounded-full bg-[var(--bg-elevated)]/80 hover:bg-[var(--bg-elevated)] text-[13px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Chat</span>
            </button>
          </div>

          {/* Rank XP Progress Strip */}
          <div className="p-3 rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Rank: {profile.rankTier}</span>
              </span>
              <span className="font-bold text-[var(--accent-primary)] tabular-nums">
                {profile.xp} / {profile.xpNextTier} XP
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[var(--accent-primary)] to-emerald-400"
                style={{ width: `${xpPercent}%` }}
              />
            </div>
          </div>

          {/* Top 5 Favorite Dubs Showcase Strip */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Top 5 Favorite Indian Dubs
              </span>
              <span className="text-[11px] text-[var(--accent-primary)] font-semibold">
                Tap to open
              </span>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {profile.favoriteDubs.map((fav, index) => (
                <button
                  key={`${fav.id}_${fav.title}`}
                  type="button"
                  onClick={() => handleOpenFavDub(fav)}
                  className="min-w-[178px] p-2.5 rounded-2xl bg-[var(--bg-elevated)]/50 hover:bg-[var(--bg-elevated)]/80 border border-[var(--border-subtle)]/55 text-left flex items-center gap-2.5 transition-colors shrink-0 cursor-pointer"
                >
                  <AnimePosterThumb
                    catalogList={catalogList}
                    id={fav.id}
                    slug={fav.slug}
                    title={fav.title}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-[var(--accent-primary)]">
                      #{index + 1} · {fav.year}
                    </div>
                    <div className="text-[12.5px] font-bold text-[var(--text-primary)] truncate mt-0.5">
                      {fav.title}
                    </div>
                    <div className="text-[10.5px] text-[var(--text-secondary)] truncate mt-0.5">
                      {fav.language} · {fav.platform}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* 3 Instagram/X-Style Underline Content Tabs (Posts | Tier Lists | Reviews) */}
          <div
            role="tablist"
            aria-label="Profile content tabs"
            className="grid grid-cols-3 border-b border-[var(--border-subtle)]/60 -mx-4 sm:-mx-6 px-4 sm:px-6"
          >
            {(['Posts', 'Tier Lists', 'Reviews'] as const).map((tab) => {
              const active = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab)}
                  className={`relative h-10 text-[13px] transition-colors cursor-pointer ${
                    active
                      ? 'font-bold text-[var(--text-primary)]'
                      : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{tab}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 inset-x-4 h-[2.5px] rounded-full bg-[var(--accent-primary)]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab Panels */}
          <div className="pt-1">
            {activeTab === 'Posts' && (
              <div className="divide-y divide-[var(--border-subtle)]/55">
                {userPosts.length > 0 ? (
                  userPosts.map((post) => (
                    <div key={post.id} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                        <span className="font-bold text-[var(--accent-primary)]">
                          {post.category}
                        </span>
                        <span>{post.timestamp}</span>
                      </div>
                      <h3 className="text-[14.5px] font-bold text-[var(--text-primary)]">
                        {post.title}
                      </h3>
                      <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                        {post.body}
                      </p>
                      <div className="pt-1 flex items-center gap-3 text-[11.5px] font-semibold text-[var(--text-secondary)]">
                        <span>▲ {post.upvotes}</span>
                        <span>· {post.comments.length} replies</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-8 text-center text-[12.5px] text-[var(--text-secondary)]">
                    @{profile.handle} hasn&apos;t published any feed threads yet.
                  </div>
                )}
              </div>
            )}

            {activeTab === 'Tier Lists' && (
              <div className="space-y-3 pt-2">
                {profile.tierLists.length > 0 ? (
                  profile.tierLists.map((tl) => (
                    <div
                      key={tl.id}
                      className="p-3.5 rounded-2xl bg-[var(--bg-elevated)]/45 border border-[var(--border-subtle)]/55 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-[14px] font-bold text-[var(--text-primary)]">
                            {tl.title}
                          </h3>
                          <span className="text-[11px] text-[var(--text-secondary)]">
                            {tl.language} · Updated {tl.updatedAt}
                          </span>
                        </div>
                      </div>
                      <div className="space-y-1.5 text-[12px]">
                        {(['S', 'A', 'B', 'C'] as const).map((tierKey) => {
                          const colors: Record<string, string> = {
                            S: 'bg-rose-500 text-white',
                            A: 'bg-amber-500 text-white',
                            B: 'bg-emerald-500 text-white',
                            C: 'bg-sky-500 text-white',
                          };
                          return (
                            <div
                              key={tierKey}
                              className="flex items-center gap-2 p-1.5 rounded-xl bg-[var(--bg-surface)]/80"
                            >
                              <span
                                className={`w-6 h-6 rounded-lg font-extrabold text-[11px] flex items-center justify-center shrink-0 ${colors[tierKey]}`}
                              >
                                {tierKey}
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {tl.tiers[tierKey].map((item) => (
                                  <span
                                    key={item}
                                    className="px-2 py-0.5 rounded-md bg-[var(--bg-elevated)]/80 text-[11px] font-semibold text-[var(--text-primary)]"
                                  >
                                    {item}
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-8 text-center text-[12.5px] text-[var(--text-secondary)]">
                    No tier lists published yet.
                  </div>
                )}
              </div>
            )}

            {activeTab === 'Reviews' && (
              <div className="divide-y divide-[var(--border-subtle)]/55">
                {profile.reviews.length > 0 ? (
                  profile.reviews.map((rev) => (
                    <div key={rev.id} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[14.5px] font-bold text-[var(--text-primary)] truncate">
                            {rev.animeTitle}
                          </span>
                          <span className="text-[11px] font-semibold text-[var(--accent-primary)] shrink-0">
                            {rev.language} · {rev.platform}
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/12 text-[11px] font-extrabold text-amber-500 inline-flex items-center gap-1 shrink-0">
                          <Star className="w-3 h-3 fill-current" />
                          <span>{rev.rating.toFixed(1)}</span>
                        </span>
                      </div>
                      <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                        {rev.comment}
                      </p>
                      <div className="text-[10.5px] text-[var(--text-secondary)]">{rev.timestamp}</div>
                    </div>
                  ))
                ) : (
                  <div className="py-8 text-center text-[12.5px] text-[var(--text-secondary)]">
                    No regional dub reviews yet.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <MyAnimeCardModal
        isOpen={isAnimeCardModalOpen}
        onClose={() => setIsAnimeCardModalOpen(false)}
        user={currentUser}
        profileOverride={profile}
        catalogList={catalogList}
        onShowToast={onShowToast}
      />
    </div>
  );
};

export interface EditHandleModalProps {
  currentUser?: { id?: string; name?: string; email?: string; avatar?: string } | null;
  onClose: () => void;
  onSaved?: (updated: CommunityProfile) => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export const EditHandleModal: React.FC<EditHandleModalProps> = ({
  currentUser,
  onClose,
  onSaved,
  onShowToast,
}) => {
  const initialProfile = useMemo(() => getOwnCommunityProfile(currentUser), [currentUser]);
  const [handleInput, setHandleInput] = useState(initialProfile.handle);
  const [displayNameInput, setDisplayNameInput] = useState(initialProfile.displayName);
  const [bioInput, setBioInput] = useState(initialProfile.bio);
  const [selectedSquadId, setSelectedSquadId] = useState<SquadId>(initialProfile.squadId);
  const [remoteCheck, setRemoteCheck] = useState<{
    checkedHandle: string;
    available: boolean;
    message: string;
  } | null>(null);
  const [isCheckingHandle, setIsCheckingHandle] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const localValidation = useMemo(
    () => validateUserHandle(handleInput, initialProfile.handle),
    [handleInput, initialProfile.handle]
  );

  // Debounced live D1 handle availability check
  useEffect(() => {
    const normalized = localValidation.normalized;
    setSubmitError(null);
    if (!localValidation.valid || !normalized) {
      setRemoteCheck(null);
      setIsCheckingHandle(false);
      return;
    }

    let cancelled = false;
    setIsCheckingHandle(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkHandleAvailability(normalized);
        if (cancelled) return;
        setRemoteCheck({
          checkedHandle: normalized,
          available: res.available,
          message: res.message,
        });
      } catch {
        if (!cancelled) setRemoteCheck(null);
      } finally {
        if (!cancelled) setIsCheckingHandle(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [localValidation.valid, localValidation.normalized]);

  const effectiveValid =
    localValidation.valid &&
    (!remoteCheck ||
      remoteCheck.checkedHandle !== localValidation.normalized ||
      remoteCheck.available);

  const feedbackMessage = submitError
    ? submitError
    : isCheckingHandle
      ? 'Checking handle availability...'
      : remoteCheck && remoteCheck.checkedHandle === localValidation.normalized
        ? remoteCheck.message
        : localValidation.message;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveValid || isSaving) return;
    setSubmitError(null);

    const squadObj =
      REGIONAL_SQUADS_LIST.find((s) => s.id === selectedSquadId) || REGIONAL_SQUADS_LIST[0];

    const patchPayload = {
      handle: localValidation.normalized,
      displayName: displayNameInput.trim() || initialProfile.displayName,
      bio: bioInput.trim() || initialProfile.bio,
      squadId: selectedSquadId,
      squadName: squadObj.name,
      languageFlair: squadObj.flairLabel,
    };

    if (currentUser?.id) {
      setIsSaving(true);
      try {
        const res = await updateMyProfile({
          handle: patchPayload.handle,
          display_name: patchPayload.displayName,
          bio: patchPayload.bio,
          squad_id: patchPayload.squadId,
          language_flair: patchPayload.languageFlair,
        });
        const merged = saveOwnCommunityProfile(
          mapApiProfileToCommunityProfile(res.profile, initialProfile),
          currentUser
        );
        onSaved?.(merged);
        onShowToast?.(`Saved @${merged.handle} to AniDub India cloud profile!`, 'success');
        onClose();
        return;
      } catch (err: any) {
        if (err instanceof CommunityApiError && err.status === 409) {
          setSubmitError(err.message || `@${patchPayload.handle} is already taken.`);
          onShowToast?.(err.message || 'Handle is already taken.', 'error');
          setIsSaving(false);
          return;
        }
        if (err instanceof CommunityApiError && err.status === 400) {
          setSubmitError(err.message);
          setIsSaving(false);
          return;
        }
        // Fallback to local save if D1 backend is offline in local Vite-only preview
      } finally {
        setIsSaving(false);
      }
    }

    const updated = saveOwnCommunityProfile(patchPayload, currentUser);
    onSaved?.(updated);
    onShowToast?.(`Saved @${updated.handle} community profile!`, 'success');
    onClose();
  };

  return (
    <div
      data-testid="edit-handle-modal"
      className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 text-[var(--text-primary)]"
    >
      <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AtSign className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-[15px] font-bold">Edit Profile &amp; @handle</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit profile modal"
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-[13px]">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              Unique Instagram-Style @handle
            </label>
            <div className="relative flex items-center">
              <span className="absolute left-3.5 text-[14px] font-bold text-[var(--accent-primary)]">
                @
              </span>
              <input
                type="text"
                value={handleInput}
                onChange={(e) => setHandleInput(e.target.value.toLowerCase())}
                placeholder="prasanth"
                aria-label="Unique handle input"
                data-testid="edit-handle-input"
                className="w-full h-10 pl-8 pr-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[14px] font-bold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
            <p
              data-testid="handle-availability-feedback"
              className={`mt-1 text-[11px] font-semibold ${
                submitError
                  ? 'text-[#F87171]'
                  : effectiveValid
                    ? 'text-[#34D399]'
                    : 'text-[#F87171]'
              }`}
            >
              {feedbackMessage}
            </p>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              Display Name
            </label>
            <input
              type="text"
              value={displayNameInput}
              onChange={(e) => setDisplayNameInput(e.target.value)}
              aria-label="Display name input"
              className="w-full h-10 px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              Bio &amp; Favorite Dubs Note
            </label>
            <textarea
              rows={2}
              value={bioInput}
              onChange={(e) => setBioInput(e.target.value)}
              aria-label="Profile bio input"
              className="w-full p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
              Regional Squad &amp; Language Flair
            </label>
            <div className="grid grid-cols-2 gap-2">
              {REGIONAL_SQUADS_LIST.map((sq) => {
                const active = selectedSquadId === sq.id;
                return (
                  <button
                    key={sq.id}
                    type="button"
                    onClick={() => setSelectedSquadId(sq.id)}
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <div className="text-[12px] font-bold text-[var(--text-primary)]">
                      {sq.name}
                    </div>
                    <div className="text-[10px] text-[var(--accent-hover)] font-semibold">
                      {sq.flairLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-secondary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!effectiveValid || isSaving}
              data-testid="save-handle-btn"
              className="h-10 px-5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
            >
              {isSaving ? 'Saving...' : 'Save @handle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
