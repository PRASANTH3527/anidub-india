import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
  Sparkles,
  UserPlus,
  UserCheck,
  Clock,
  MoreHorizontal,
  VolumeX,
  Volume2,
  Ban,
  Edit3,
  Bookmark,
  Grid,
  Star,
  FolderHeart,
  Pin,
  Heart,
  MessageCircle,
  Tv,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Mail,
} from 'lucide-react';
import {
  fetchPublicProfile,
  followUserByHandle,
  unfollowUserByHandle,
  muteUserByHandle,
  unmuteUserByHandle,
  blockUserByHandle,
  unblockUserByHandle,
  pinProfilePost,
  unpinProfilePost,
  fetchSavedPosts,
  toggleAdminVerifyProfile,
  toggleCommunityPostVote,
  toggleCommunityPostReaction,
  saveCommunityPost,
  unsaveCommunityPost,
  mapApiProfileToCommunityProfile,
  mapApiPostToFeedPost,
  CommunityApiError,
  type ApiProfilePayload,
  type ApiFeedPostPayload,
} from '../../../services/communityApi';
import {
  type CommunityProfile,
  type FeedPost,
  type ProfileReviewCard,
  REGIONAL_SQUADS_LIST,
} from '../../../utils/communityHubData';
import { FollowListModal } from './FollowListModal';
import {
  EditSocialProfileModal,
  type CatalogAnimeChoice,
} from './EditSocialProfileModal';

export interface SocialProfilePageProps {
  targetHandle: string;
  ownProfile: CommunityProfile;
  currentUser?: {
    id?: string;
    name: string;
    email: string;
    avatar?: string;
    isAdmin?: boolean;
  } | null;
  catalogChoices: CatalogAnimeChoice[];
  onClose: () => void;
  onSelectProfile: (handle: string) => void;
  onOpenDiscoverPeople?: () => void;
  onOwnProfileUpdated?: (updated: CommunityProfile) => void;
  onSelectAnime?: (animeTitleOrSlug: string) => void;
  onRequireSignIn?: () => void;
  onMessageUser?: (handle: string) => void;
}

type ProfileContentTab = 'posts' | 'collections' | 'reviews' | 'saved';

export const SocialProfilePage: React.FC<SocialProfilePageProps> = ({
  targetHandle,
  ownProfile,
  currentUser,
  catalogChoices,
  onClose,
  onSelectProfile,
  onOpenDiscoverPeople,
  onOwnProfileUpdated,
  onSelectAnime,
  onRequireSignIn,
  onMessageUser,
}) => {
  const cleanTargetHandle = targetHandle.replace(/^@+/, '').trim().toLowerCase();
  const isOwnLocal = cleanTargetHandle === ownProfile.handle.toLowerCase();

  const [isLoading, setIsLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [apiProfile, setApiProfile] = useState<ApiProfilePayload | null>(null);
  const [profile, setProfile] = useState<CommunityProfile | null>(
    isOwnLocal ? ownProfile : null
  );
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [reviews, setReviews] = useState<ProfileReviewCard[]>([]);
  const [savedPosts, setSavedPosts] = useState<FeedPost[]>([]);
  const [isLoadingSaved, setIsLoadingSaved] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileContentTab>('posts');

  // Social Relationship State
  const [isFollowing, setIsFollowing] = useState(false);
  const [followRequestStatus, setFollowRequestStatus] = useState<
    'NONE' | 'PENDING' | 'ACCEPTED' | 'DECLINED'
  >('NONE');
  const [followsViewer, setFollowsViewer] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [isActionPending, setIsActionPending] = useState(false);
  const [isSafetyMenuOpen, setIsSafetyMenuOpen] = useState(false);

  // Sub-modals
  const [followModalMode, setFollowModalMode] = useState<'followers' | 'following' | null>(
    null
  );
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);

  const loadProfile = useCallback(async () => {
    setIsLoading(true);
    setNotFound(false);
    try {
      const res = await fetchPublicProfile(cleanTargetHandle);
      setApiProfile(res.profile);
      const mapped = mapApiProfileToCommunityProfile(
        res.profile,
        isOwnLocal ? ownProfile : undefined
      );
      setProfile(mapped);
      setIsFollowing(Boolean(res.profile.isFollowing));
      setFollowRequestStatus(
        res.profile.isRequested || res.profile.followStatus === 'requested'
          ? 'PENDING'
          : 'NONE'
      );
      setFollowsViewer(Boolean(res.profile.followsViewer));
      setIsMuted(Boolean(res.profile.isMuted));
      setIsBlocked(Boolean(res.profile.isBlocked || res.profile.isBlockedByViewer));
      setPosts((res.posts || []).map((p: ApiFeedPostPayload) => mapApiPostToFeedPost(p)));
      setReviews(res.reviews || res.profile.reviews || []);
    } catch (err) {
      if (err instanceof CommunityApiError && err.status === 404) {
        if (isOwnLocal) {
          setProfile(ownProfile);
          setNotFound(false);
        } else {
          setProfile(null);
          setNotFound(true);
        }
      } else if (isOwnLocal) {
        setProfile(ownProfile);
      } else {
        setNotFound(true);
      }
    } finally {
      setIsLoading(false);
    }
  }, [cleanTargetHandle, isOwnLocal, ownProfile]);

  useEffect(() => {
    setActiveTab('posts');
    setIsSafetyMenuOpen(false);
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (activeTab === 'saved' && isOwnLocal && currentUser?.id) {
      setIsLoadingSaved(true);
      fetchSavedPosts()
        .then((res) => {
          setSavedPosts(
            (res.posts || []).map((p: ApiFeedPostPayload) => mapApiPostToFeedPost(p))
          );
        })
        .catch(() => {
          setSavedPosts([]);
        })
        .finally(() => setIsLoadingSaved(false));
    }
  }, [activeTab, isOwnLocal, currentUser?.id]);

  const handleFollowToggle = async () => {
    if (!profile) return;
    if (!currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    setIsActionPending(true);
    try {
      if (isFollowing || followRequestStatus === 'PENDING') {
        const res = await unfollowUserByHandle(profile.handle);
        setIsFollowing(res.isFollowing);
        setFollowRequestStatus(
          res.isRequested || res.status === 'requested' ? 'PENDING' : 'NONE'
        );
        setProfile((prev) =>
          prev ? { ...prev, followersCount: res.followersCount } : prev
        );
      } else {
        const res = await followUserByHandle(profile.handle);
        setIsFollowing(res.isFollowing);
        setFollowRequestStatus(
          res.isRequested || res.status === 'requested' ? 'PENDING' : 'NONE'
        );
        setProfile((prev) =>
          prev ? { ...prev, followersCount: res.followersCount } : prev
        );
      }
    } catch {
      // ignore
    } finally {
      setIsActionPending(false);
    }
  };

  const handleMuteToggle = async () => {
    if (!profile || !currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    setIsSafetyMenuOpen(false);
    try {
      if (isMuted) {
        await unmuteUserByHandle(profile.handle);
        setIsMuted(false);
      } else {
        await muteUserByHandle(profile.handle);
        setIsMuted(true);
      }
    } catch {
      // ignore
    }
  };

  const handleBlockToggle = async () => {
    if (!profile || !currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    setIsSafetyMenuOpen(false);
    try {
      if (isBlocked) {
        await unblockUserByHandle(profile.handle);
        setIsBlocked(false);
      } else {
        await blockUserByHandle(profile.handle);
        setIsBlocked(true);
        setIsFollowing(false);
        setFollowRequestStatus('NONE');
      }
    } catch {
      // ignore
    }
  };

  const handleAdminVerifyToggle = async () => {
    if (!profile || !currentUser?.isAdmin) return;
    setIsSafetyMenuOpen(false);
    try {
      const res = await toggleAdminVerifyProfile(
        profile.handle,
        !profile.isVerifiedCreator
      );
      setProfile((prev) =>
        prev ? { ...prev, isVerifiedCreator: res.isVerifiedCreator } : prev
      );
    } catch {
      // ignore
    }
  };

  const handleTogglePinPost = async (postId: string, currentlyPinned: boolean) => {
    if (!profile || !isOwnLocal) return;
    try {
      const res = currentlyPinned
        ? await unpinProfilePost(postId)
        : await pinProfilePost(postId);
      setProfile((prev) =>
        prev ? { ...prev, pinnedPostIds: res.pinnedPostIds } : prev
      );
    } catch {
      // ignore
    }
  };

  const handlePostUpvote = async (postId: string) => {
    if (!currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    try {
      const res = await toggleCommunityPostVote(postId);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, upvoted: res.hasUpvoted, upvotes: res.upvotesCount }
            : p
        )
      );
    } catch {
      // ignore
    }
  };

  const handlePostReaction = async (postId: string, emoji: '🔥' | '❤️' | '💯' | '😂') => {
    if (!currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    try {
      const res = await toggleCommunityPostReaction(postId, emoji);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, reactions: res.reactions as any } : p
        )
      );
    } catch {
      // ignore
    }
  };

  const handlePostSaveToggle = async (post: FeedPost) => {
    if (!currentUser?.id) {
      onRequireSignIn?.();
      return;
    }
    try {
      if (post.isSaved) {
        await unsaveCommunityPost(post.id);
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? { ...p, isSaved: false } : p))
        );
        setSavedPosts((prev) => prev.filter((p) => p.id !== post.id));
      } else {
        await saveCommunityPost(post.id);
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? { ...p, isSaved: true } : p))
        );
      }
    } catch {
      // ignore
    }
  };

  // 1. Honest 404 Not Found State (Zero Fake Fallback Profiles)
  if (!isLoading && (notFound || !profile)) {
    return (
      <div
        data-testid="social-profile-not-found"
        className="rounded-2xl border border-theme bg-surface p-6 sm:p-10 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-md mx-auto">
          <h2 className="text-lg sm:text-xl font-black text-primary">
            Profile not found
          </h2>
          <p className="text-xs sm:text-sm text-secondary">
            The handle <span className="font-bold text-primary">@{cleanTargetHandle}</span> does
            not exist on AniDub India or may have changed their @handle.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-theme bg-main text-xs font-bold text-secondary hover:text-primary transition-colors cursor-pointer"
          >
            Back to Community
          </button>
          {onOpenDiscoverPeople && (
            <button
              type="button"
              onClick={onOpenDiscoverPeople}
              className="px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-colors cursor-pointer"
            >
              Discover Active Creators
            </button>
          )}
        </div>
      </div>
    );
  }

  if (isLoading || !profile) {
    return (
      <div className="rounded-2xl border border-theme bg-surface p-10 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 text-[var(--accent-primary)] animate-spin" />
        <p className="text-xs text-secondary font-medium">
          Loading @{cleanTargetHandle} profile...
        </p>
      </div>
    );
  }

  const isOwn = Boolean(
    isOwnLocal ||
      (currentUser?.id && profile.clerkUserId === currentUser.id)
  );
  const canViewContent = isOwn || apiProfile?.canViewContent !== false;
  const squadObj =
    REGIONAL_SQUADS_LIST.find((s) => s.id === profile.squadId) || REGIONAL_SQUADS_LIST[0];

  const coverGradient =
    profile.coverTheme === 'gold'
      ? 'from-amber-500/35 via-orange-600/20 to-[var(--bg-surface)]'
      : profile.coverTheme === 'sakura'
      ? 'from-pink-500/35 via-purple-600/20 to-[var(--bg-surface)]'
      : profile.coverTheme === 'cyber'
      ? 'from-emerald-500/35 via-teal-600/20 to-[var(--bg-surface)]'
      : profile.coverTheme === 'minimal'
      ? 'from-sky-500/30 via-slate-800/30 to-[var(--bg-surface)]'
      : 'from-[var(--accent-primary)]/40 via-[var(--accent-primary)]/15 to-[var(--bg-surface)]';

  const pinnedIds = new Set(profile.pinnedPostIds || []);
  const sortedPosts = [...posts].sort((a, b) => {
    const aPin = pinnedIds.has(a.id) ? 1 : 0;
    const bPin = pinnedIds.has(b.id) ? 1 : 0;
    return bPin - aPin;
  });

  const collections = profile.animeCollections || [];
  const tasteMatchPct = (profile as { tasteMatchPercentage?: number }).tasteMatchPercentage ?? null;
  const mutualHandles = profile.mutualFollowers?.handles || [];
  const mutualTotalCount = profile.mutualFollowers?.count || mutualHandles.length;

  return (
    <div
      data-testid="social-profile-page"
      className="rounded-2xl border border-theme bg-surface text-primary overflow-hidden shadow-xl"
    >
      {/* 1. Top Cover Header */}
      <div className={`relative h-28 sm:h-36 bg-gradient-to-r ${coverGradient} p-3 sm:p-4`}>
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Community Hub"
            className="h-8 px-3 rounded-xl bg-[var(--bg-elevated)]/85 hover:bg-[var(--bg-elevated)] backdrop-blur-md border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2">
            {/* Taste Match Badge */}
            {!isOwn &&
              typeof tasteMatchPct === 'number' &&
              tasteMatchPct >= 0 && (
                <div
                  data-testid="taste-match-badge"
                  className="px-2.5 py-1 rounded-full bg-[var(--bg-elevated)]/90 backdrop-blur-md border border-emerald-400/40 text-emerald-400 text-[11px] font-extrabold inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{tasteMatchPct}% Dub Taste Match</span>
                </div>
              )}

            {/* Safety Menu (Mute / Block / Admin Verify) */}
            {(!isOwn || currentUser?.isAdmin) && (
              <div className="relative">
                <button
                  type="button"
                  data-testid="profile-safety-menu-btn"
                  onClick={() => setIsSafetyMenuOpen((prev) => !prev)}
                  aria-label="Profile options"
                  className="w-8 h-8 rounded-xl bg-[var(--bg-elevated)]/85 hover:bg-[var(--bg-elevated)] backdrop-blur-md border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {isSafetyMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-48 rounded-xl border border-theme bg-surface shadow-2xl py-1.5 z-30 text-xs">
                    {!isOwn && (
                      <>
                        <button
                          type="button"
                          onClick={handleMuteToggle}
                          className="w-full px-3.5 py-2 text-left hover:bg-main flex items-center gap-2 text-primary font-semibold"
                        >
                          {isMuted ? (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Unmute @{profile.handle}</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-amber-400" />
                              <span>Mute @{profile.handle}</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleBlockToggle}
                          className="w-full px-3.5 py-2 text-left hover:bg-main flex items-center gap-2 text-rose-400 font-semibold"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>
                            {isBlocked ? `Unblock @${profile.handle}` : `Block @${profile.handle}`}
                          </span>
                        </button>
                      </>
                    )}
                    {currentUser?.isAdmin && (
                      <button
                        type="button"
                        onClick={handleAdminVerifyToggle}
                        className="w-full px-3.5 py-2 text-left hover:bg-main flex items-center gap-2 text-sky-400 font-semibold border-t border-theme mt-1 pt-2"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          {profile.isVerifiedCreator
                            ? 'Revoke Verified Badge'
                            : 'Grant Verified Badge'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Avatar, Bio, Actions & Stats Header */}
      <div className="px-4 sm:px-6 pb-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 -mt-10 sm:-mt-12 mb-3">
          <div className="flex items-end gap-3.5">
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full p-1 bg-[var(--accent-primary)] shadow-xl shrink-0">
              <div className="w-full h-full rounded-full bg-surface flex items-center justify-center text-xl font-black text-[var(--accent-primary)] overflow-hidden">
                {profile.avatar ? (
                  <img
                    src={profile.avatar}
                    alt={profile.displayName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  profile.displayName.slice(0, 2).toUpperCase()
                )}
              </div>
            </div>

            <div className="pb-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-base sm:text-xl font-black text-primary truncate">
                  {profile.displayName}
                </h1>
                {profile.isVerifiedCreator && (
                  <span
                    data-testid="verified-creator-badge"
                    title="Verified AniDub India Creator"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-400 text-[10px] font-extrabold"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Verified</span>
                  </span>
                )}
                {profile.isPrivate && (
                  <span
                    title="Private Account"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold"
                  >
                    <Lock className="w-2.5 h-2.5" />
                    <span>Private</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <span className="text-xs sm:text-sm font-bold text-secondary">
                  @{profile.handle}
                </span>
                {followsViewer && !isOwn && (
                  <span className="px-1.5 py-0.5 rounded bg-main border border-theme text-[10px] font-bold text-secondary">
                    Follows you
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[var(--accent-primary)] text-[10px] font-extrabold">
                  {profile.rankTier} • {profile.xp} XP
                </span>
              </div>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex items-center gap-2 self-start sm:self-end">
            {isOwn ? (
              <button
                type="button"
                data-testid="edit-social-profile-btn"
                onClick={() => setIsEditProfileOpen(true)}
                className="px-4 py-2 rounded-xl border border-theme bg-main hover:border-[var(--accent-primary)]/50 text-xs font-bold text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Edit Profile</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="profile-follow-btn"
                  disabled={isActionPending || isBlocked}
                  onClick={handleFollowToggle}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                    isFollowing
                      ? 'border border-theme bg-main text-primary hover:border-rose-500/50 hover:text-rose-400'
                      : followRequestStatus === 'PENDING'
                      ? 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] shadow-md'
                  }`}
                >
                  {isFollowing ? (
                    <>
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Following</span>
                    </>
                  ) : followRequestStatus === 'PENDING' ? (
                    <>
                      <Clock className="w-3.5 h-3.5" />
                      <span>Requested</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{followsViewer ? 'Follow Back' : 'Follow'}</span>
                    </>
                  )}
                </button>

                {onMessageUser && !isBlocked && (
                  <button
                    type="button"
                    data-testid="profile-message-btn"
                    onClick={() => {
                      if (!currentUser?.id) {
                        onRequireSignIn?.();
                        return;
                      }
                      onMessageUser(profile.handle);
                    }}
                    className="px-3.5 py-2 rounded-xl border border-theme bg-main hover:border-[var(--accent-primary)]/50 text-xs font-bold text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>Message</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Bio & Currently Watching Status Pill */}
        {profile.bio && (
          <p className="text-xs sm:text-sm text-primary/90 leading-relaxed mb-3 max-w-2xl">
            {profile.bio}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <span className="px-2.5 py-1 rounded-lg bg-main border border-theme text-[11px] font-bold text-secondary">
            {squadObj.shortScript} {profile.languageFlair || squadObj.name}
          </span>

          {(profile.watchingNow?.title || profile.watchingNowLabel) && (
            <button
              type="button"
              onClick={() =>
                profile.watchingNow?.title && onSelectAnime?.(profile.watchingNow.title)
              }
              className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1.5 hover:bg-emerald-500/20 transition-colors cursor-pointer"
            >
              <Tv className="w-3.5 h-3.5" />
              <span>
                Watching: {profile.watchingNow?.title || profile.watchingNowAnimeId}
                {profile.watchingNow?.label || profile.watchingNowLabel
                  ? ` (${profile.watchingNow?.label || profile.watchingNowLabel})`
                  : ''}
              </span>
            </button>
          )}
        </div>

        {/* Mutual Followers Line ("Followed by @a, @b + N others") */}
        {!isOwn && mutualHandles.length > 0 && (
          <div
            data-testid="mutual-followers-line"
            className="text-[11px] text-secondary mb-3 flex items-center gap-1.5"
          >
            <span>Followed by</span>
            {mutualHandles.slice(0, 2).map((handleStr: string, idx: number) => (
              <button
                key={handleStr}
                type="button"
                onClick={() => onSelectProfile(handleStr)}
                className="font-bold text-primary hover:text-[var(--accent-primary)] cursor-pointer"
              >
                @{handleStr}
                {idx < Math.min(2, mutualHandles.length) - 1 ? ',' : ''}
              </button>
            ))}
            {mutualTotalCount > 2 && (
              <span>+ {mutualTotalCount - 2} others you follow</span>
            )}
          </div>
        )}

        {/* Clickable Instagram Stats Bar */}
        <div className="grid grid-cols-4 gap-2 p-3 rounded-xl bg-main/70 border border-theme text-center">
          <div>
            <div className="text-sm sm:text-base font-black text-primary">
              {profile.postsCount ?? posts.length}
            </div>
            <div className="text-[10px] sm:text-[11px] text-secondary font-semibold">
              Posts
            </div>
          </div>

          <button
            type="button"
            data-testid="open-followers-modal-btn"
            onClick={() => canViewContent && setFollowModalMode('followers')}
            className="hover:bg-surface/80 rounded-lg py-0.5 transition-colors cursor-pointer"
          >
            <div className="text-sm sm:text-base font-black text-primary">
              {profile.followersCount}
            </div>
            <div className="text-[10px] sm:text-[11px] text-secondary font-semibold">
              Followers
            </div>
          </button>

          <button
            type="button"
            data-testid="open-following-modal-btn"
            onClick={() => canViewContent && setFollowModalMode('following')}
            className="hover:bg-surface/80 rounded-lg py-0.5 transition-colors cursor-pointer"
          >
            <div className="text-sm sm:text-base font-black text-primary">
              {profile.followingCount}
            </div>
            <div className="text-[10px] sm:text-[11px] text-secondary font-semibold">
              Following
            </div>
          </button>

          <div>
            <div className="text-sm sm:text-base font-black text-[var(--accent-primary)]">
              {profile.xp}
            </div>
            <div className="text-[10px] sm:text-[11px] text-secondary font-semibold">
              Dub XP
            </div>
          </div>
        </div>
      </div>

      {/* 3. Content Tabs (Posts | Collections | Dub Reviews | Saved) */}
      <div className="border-t border-b border-theme px-4 sm:px-6 flex items-center gap-4 overflow-x-auto no-scrollbar">
        <button
          type="button"
          data-testid="profile-tab-posts"
          onClick={() => setActiveTab('posts')}
          className={`h-10 text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'posts'
              ? 'border-[var(--accent-primary)] text-primary'
              : 'border-transparent text-secondary hover:text-primary'
          }`}
        >
          <Grid className="w-3.5 h-3.5" />
          <span>Posts ({posts.length})</span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-collections"
          onClick={() => setActiveTab('collections')}
          className={`h-10 text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'collections'
              ? 'border-[var(--accent-primary)] text-primary'
              : 'border-transparent text-secondary hover:text-primary'
          }`}
        >
          <FolderHeart className="w-3.5 h-3.5" />
          <span>Dub Lists ({collections.length})</span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-reviews"
          onClick={() => setActiveTab('reviews')}
          className={`h-10 text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'reviews'
              ? 'border-[var(--accent-primary)] text-primary'
              : 'border-transparent text-secondary hover:text-primary'
          }`}
        >
          <Star className="w-3.5 h-3.5" />
          <span>Dub Reviews ({reviews.length})</span>
        </button>

        {isOwn && (
          <button
            type="button"
            data-testid="profile-tab-saved"
            onClick={() => setActiveTab('saved')}
            className={`h-10 text-xs font-extrabold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'saved'
                ? 'border-[var(--accent-primary)] text-primary'
                : 'border-transparent text-secondary hover:text-primary'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span>Saved</span>
          </button>
        )}
      </div>

      {/* 4. Tab Content Area */}
      <div className="p-4 sm:p-6">
        {!canViewContent ? (
          <div
            data-testid="private-account-gate"
            className="py-10 text-center space-y-2.5"
          >
            <Lock className="w-8 h-8 text-amber-400 mx-auto" />
            <h3 className="text-sm font-black text-primary">This Account is Private</h3>
            <p className="text-xs text-secondary max-w-sm mx-auto">
              Follow @{profile.handle} to see their anime dub posts, curated collections, and
              reviews.
            </p>
          </div>
        ) : activeTab === 'posts' ? (
          sortedPosts.length === 0 ? (
            <div className="py-8 text-center text-xs text-secondary">
              No community posts shared by @{profile.handle} yet.
            </div>
          ) : (
            <div className="space-y-3">
              {sortedPosts.map((post) => {
                const isPinned = pinnedIds.has(post.id);
                return (
                  <article
                    key={post.id}
                    className="p-4 rounded-xl border border-theme bg-main/50 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-[10px] font-extrabold">
                          {post.category}
                        </span>
                        {isPinned && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-400">
                            <Pin className="w-3 h-3" /> Pinned
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {isOwn && (
                          <button
                            type="button"
                            onClick={() => handleTogglePinPost(post.id, isPinned)}
                            className="text-[11px] font-bold text-secondary hover:text-primary cursor-pointer"
                          >
                            {isPinned ? 'Unpin' : 'Pin to top'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePostSaveToggle(post)}
                          aria-label={post.isSaved ? 'Unsave post' : 'Save post'}
                          className={`p-1 rounded hover:bg-surface cursor-pointer ${
                            post.isSaved ? 'text-[var(--accent-primary)]' : 'text-secondary'
                          }`}
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <h4 className="text-sm font-extrabold text-primary">{post.title}</h4>
                    <p className="text-xs text-secondary leading-relaxed whitespace-pre-line">
                      {post.body}
                    </p>

                    <div className="flex items-center justify-between pt-2 border-t border-theme/60">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePostUpvote(post.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                            post.upvoted
                              ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                              : 'bg-surface text-secondary hover:text-primary'
                          }`}
                        >
                          <Heart className="w-3.5 h-3.5" />
                          <span>{post.upvotes}</span>
                        </button>

                        {(['🔥', '❤️', '💯', '😂'] as const).map((emoji) => {
                          const r = post.reactions?.[emoji];
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => handlePostReaction(post.id, emoji)}
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border ${
                                r?.reacted
                                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-primary'
                                  : 'border-theme bg-surface text-secondary'
                              }`}
                            >
                              <span>{emoji}</span>
                              {(r?.count || 0) > 0 && <span>{r?.count}</span>}
                            </button>
                          );
                        })}
                      </div>

                      <span className="text-[11px] text-secondary inline-flex items-center gap-1">
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>{post.commentsCount ?? post.comments.length}</span>
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : activeTab === 'collections' ? (
          collections.length === 0 ? (
            <div className="py-8 text-center text-xs text-secondary">
              No curated Anime Dub Lists created yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {collections.map((col) => (
                <div
                  key={col.id}
                  className="p-4 rounded-xl border border-theme bg-main/60 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-black text-primary">{col.title}</h4>
                    <span className="px-2 py-0.5 rounded bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-[10px] font-extrabold">
                      {col.language || 'Regional Dubs'}
                    </span>
                  </div>
                  {col.description && (
                    <p className="text-xs text-secondary">{col.description}</p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {col.animeIds.map((aid) => {
                      const found = catalogChoices.find(
                        (c) => String(c.id) === String(aid)
                      );
                      const label = found?.title || String(aid);
                      return (
                        <button
                          key={String(aid)}
                          type="button"
                          onClick={() => onSelectAnime?.(label)}
                          className="px-2 py-0.5 rounded-md bg-surface border border-theme text-[11px] font-semibold text-primary hover:border-[var(--accent-primary)] cursor-pointer"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'reviews' ? (
          reviews.length === 0 ? (
            <div className="py-8 text-center text-xs text-secondary">
              No regional dub reviews published by @{profile.handle} yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {reviews.map((rev: ProfileReviewCard) => (
                <div
                  key={rev.id}
                  className="p-3.5 rounded-xl border border-theme bg-main/50 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectAnime?.(rev.animeTitle)}
                        className="text-xs sm:text-sm font-extrabold text-primary hover:text-[var(--accent-primary)] cursor-pointer"
                      >
                        {rev.animeTitle}
                      </button>
                      <span className="px-2 py-0.5 rounded bg-surface border border-theme text-[10px] font-bold text-secondary">
                        {rev.language}
                      </span>
                    </div>
                    {rev.comment && (
                      <p className="text-xs text-secondary">{rev.comment}</p>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-400 text-xs font-black shrink-0">
                    ★ {rev.rating}/5
                  </span>
                </div>
              ))}
            </div>
          )
        ) : (
          /* Saved Bookmarks Tab (Owner Only) */
          <div>
            {isLoadingSaved ? (
              <div className="py-8 flex justify-center">
                <Loader2 className="w-5 h-5 text-[var(--accent-primary)] animate-spin" />
              </div>
            ) : savedPosts.length === 0 ? (
              <div className="py-8 text-center text-xs text-secondary">
                You haven&apos;t bookmarked any community posts yet.
              </div>
            ) : (
              <div className="space-y-3">
                {savedPosts.map((sp) => (
                  <div
                    key={sp.id}
                    className="p-3.5 rounded-xl border border-theme bg-main/50 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-[11px] text-secondary">
                        <span className="font-bold text-primary">@{sp.authorHandle}</span>
                        <span>•</span>
                        <span>{sp.category}</span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-extrabold text-primary">
                        {sp.title}
                      </h4>
                      <p className="text-xs text-secondary line-clamp-2">{sp.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePostSaveToggle({ ...sp, isSaved: true })}
                      className="text-xs font-bold text-rose-400 hover:underline shrink-0 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Followers / Following Modal */}
      {followModalMode && (
        <FollowListModal
          isOpen={Boolean(followModalMode)}
          initialTab={followModalMode}
          targetHandle={profile.handle}
          isOwnProfile={isOwn}
          isAuthenticated={Boolean(currentUser?.id)}
          onClose={() => setFollowModalMode(null)}
          onSelectProfile={(h: string) => {
            setFollowModalMode(null);
            onSelectProfile(h);
          }}
          onRequireSignIn={onRequireSignIn}
        />
      )}

      {/* Edit Own Profile Modal */}
      {isEditProfileOpen && isOwn && (
        <EditSocialProfileModal
          isOpen={isEditProfileOpen}
          profile={profile}
          catalogChoices={catalogChoices}
          onClose={() => setIsEditProfileOpen(false)}
          onSaved={(updated) => {
            setProfile(updated);
            onOwnProfileUpdated?.(updated);
          }}
        />
      )}
    </div>
  );
};
