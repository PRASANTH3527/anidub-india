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
  const isOwnLocal = Boolean(
    currentUser?.id &&
      ownProfile.handle &&
      cleanTargetHandle === ownProfile.handle.toLowerCase()
  );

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
      ? 'from-amber-500/35 via-amber-500/15 to-[var(--bg-surface)]'
      : profile.coverTheme === 'sakura'
      ? 'from-pink-500/35 via-purple-500/15 to-[var(--bg-surface)]'
      : profile.coverTheme === 'cyber'
      ? 'from-emerald-500/35 via-teal-500/15 to-[var(--bg-surface)]'
      : profile.coverTheme === 'minimal'
      ? 'from-[var(--bg-elevated)] via-[var(--bg-surface)] to-[var(--bg-canvas)]'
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
  const xpPercent = Math.min(
    100,
    Math.max(8, Math.round((profile.xp / Math.max(1, profile.xpNextTier || 1000)) * 100))
  );

  return (
    <div
      data-testid="social-profile-page"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden"
    >
      {/* 1. Top Cover Header (120px mobile / 180px desktop) */}
      <div
        className={`relative h-[120px] sm:h-[180px] bg-gradient-to-r ${coverGradient} border-b border-[var(--border-subtle)] p-3 sm:p-4`}
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Community Hub"
            className="h-11 min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)]/90 hover:bg-[var(--bg-elevated)] backdrop-blur-md border border-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2">
            {/* Taste Match Badge */}
            {!isOwn &&
              typeof tasteMatchPct === 'number' &&
              tasteMatchPct >= 0 && (
                <div
                  data-testid="taste-match-badge"
                  className="h-9 px-3 rounded-full bg-[var(--bg-elevated)]/90 backdrop-blur-md border border-[var(--border-subtle)] text-[var(--accent-primary)] text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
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
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)]/90 hover:bg-[var(--bg-elevated)] backdrop-blur-md border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {isSafetyMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-48 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl py-1.5 z-30 text-xs">
                    {!isOwn && (
                      <>
                        <button
                          type="button"
                          onClick={handleMuteToggle}
                          className="w-full h-11 px-3.5 text-left hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-[var(--text-primary)] font-semibold cursor-pointer"
                        >
                          {isMuted ? (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                              <span>Unmute @{profile.handle}</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                              <span>Mute @{profile.handle}</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleBlockToggle}
                          className="w-full h-11 px-3.5 text-left hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-[var(--text-primary)] font-semibold cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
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
                        className="w-full h-11 px-3.5 text-left hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-[var(--accent-primary)] font-semibold border-t border-[var(--border-subtle)] mt-1 pt-2 cursor-pointer"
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

      {/* 2. Avatar (84px mobile / 96px desktop), Bio, Actions & Stats Header */}
      <div className="px-4 sm:px-6 pb-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-10 sm:-mt-12 mb-3">
          <div className="flex items-end gap-3.5">
            <div className="w-[84px] h-[84px] sm:w-24 sm:h-24 rounded-full ring-2 ring-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-center text-xl font-bold text-[var(--text-primary)] overflow-hidden shrink-0">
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

            <div className="pb-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-[22px] font-bold text-[var(--text-primary)] leading-tight truncate">
                  {profile.displayName}
                </h1>
                {profile.isVerifiedCreator && (
                  <span
                    data-testid="verified-creator-badge"
                    title="Verified AniDub India Creator"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent-primary)] text-[11px] font-semibold"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Verified</span>
                  </span>
                )}
                {profile.isPrivate && (
                  <span
                    title="Private Account"
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] text-[11px] font-medium"
                  >
                    <Lock className="w-2.5 h-2.5" />
                    <span>Private</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <span className="text-[14px] font-medium text-[var(--text-secondary)]">
                  @{profile.handle}
                </span>
                {followsViewer && !isOwn && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-secondary)]">
                    Follows you
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Primary Action Buttons (44-48px height, semantic accent/surface tokens) */}
          <div className="flex items-center gap-2 self-start sm:self-end">
            {isOwn ? (
              <button
                type="button"
                data-testid="edit-social-profile-btn"
                onClick={() => setIsEditProfileOpen(true)}
                className="h-11 sm:h-12 min-h-[44px] px-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/50 text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Edit3 className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Edit Profile</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="profile-follow-btn"
                  disabled={isActionPending || isBlocked}
                  onClick={handleFollowToggle}
                  className={`h-11 sm:h-12 min-h-[44px] px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                    isFollowing
                      ? 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                      : followRequestStatus === 'PENDING'
                      ? 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      : 'bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary)]'
                  }`}
                >
                  {isFollowing ? (
                    <>
                      <UserCheck className="w-4 h-4" />
                      <span>Following</span>
                    </>
                  ) : followRequestStatus === 'PENDING' ? (
                    <>
                      <Clock className="w-4 h-4" />
                      <span>Requested</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-4 h-4" />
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
                    className="h-11 sm:h-12 min-h-[44px] px-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/50 text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Mail className="w-4 h-4 text-[var(--accent-primary)]" />
                    <span>Message</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Bio & Currently Watching Status Pill */}
        {profile.bio && (
          <p className="text-[14px] text-[var(--text-primary)] leading-relaxed mb-3 max-w-2xl">
            {profile.bio}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)]">
            {squadObj.shortScript} {profile.languageFlair || squadObj.name}
          </span>

          {(profile.watchingNow?.title || profile.watchingNowLabel) && (
            <button
              type="button"
              onClick={() =>
                profile.watchingNow?.title && onSelectAnime?.(profile.watchingNow.title)
              }
              className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent-primary)] text-[12px] font-medium inline-flex items-center gap-1.5 hover:border-[var(--accent-primary)]/50 transition-colors cursor-pointer"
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
            className="text-[12px] text-[var(--text-secondary)] mb-3 flex items-center gap-1.5"
          >
            <span>Followed by</span>
            {mutualHandles.slice(0, 2).map((handleStr: string, idx: number) => (
              <button
                key={handleStr}
                type="button"
                onClick={() => onSelectProfile(handleStr)}
                className="font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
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

        {/* 20px Bold Stats Bar (Posts, Followers, Following) with 12-13px muted labels */}
        <div className="grid grid-cols-3 gap-2 py-3 border-y border-[var(--border-subtle)] text-center mb-3">
          <div className="py-1">
            <div className="text-[20px] font-bold text-[var(--text-primary)] tabular-nums leading-tight">
              {profile.postsCount ?? posts.length}
            </div>
            <div className="text-[12.5px] text-[var(--text-muted)] font-medium mt-0.5">
              Posts
            </div>
          </div>

          <button
            type="button"
            data-testid="open-followers-modal-btn"
            onClick={() => canViewContent && setFollowModalMode('followers')}
            className="hover:bg-[var(--bg-elevated)]/60 rounded-xl py-1 transition-colors cursor-pointer"
          >
            <div className="text-[20px] font-bold text-[var(--text-primary)] tabular-nums leading-tight">
              {profile.followersCount}
            </div>
            <div className="text-[12.5px] text-[var(--text-muted)] font-medium mt-0.5">
              Followers
            </div>
          </button>

          <button
            type="button"
            data-testid="open-following-modal-btn"
            onClick={() => canViewContent && setFollowModalMode('following')}
            className="hover:bg-[var(--bg-elevated)]/60 rounded-xl py-1 transition-colors cursor-pointer"
          >
            <div className="text-[20px] font-bold text-[var(--text-primary)] tabular-nums leading-tight">
              {profile.followingCount}
            </div>
            <div className="text-[12.5px] text-[var(--text-muted)] font-medium mt-0.5">
              Following
            </div>
          </button>
        </div>

        {/* Compact 2:3 Favorite Anime Poster Strip */}
        {profile.favoriteDubs && profile.favoriteDubs.length > 0 && (
          <div className="mb-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                Favorite Dubs
              </span>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {profile.favoriteDubs.map((fav) => (
                <button
                  key={`${fav.id}_${fav.title}`}
                  type="button"
                  onClick={() => onSelectAnime?.(fav.title)}
                  className="group flex flex-col items-start w-[76px] shrink-0 text-left cursor-pointer"
                >
                  <div className="w-[76px] aspect-[2/3] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden flex items-center justify-center text-[12px] font-bold text-[var(--text-secondary)] group-hover:border-[var(--accent-primary)] transition-colors">
                    <span className="px-1.5 text-center line-clamp-2">{fav.title}</span>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--text-primary)] truncate w-full mt-1">
                    {fav.title}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Sleek Collapsible XP & Achievements Row */}
        <details className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-3.5 py-2.5 text-[12.5px]">
          <summary className="flex items-center justify-between cursor-pointer list-none font-semibold text-[var(--text-primary)]">
            <span className="inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>
                Rank: {profile.rankTier} • {profile.xp} XP
              </span>
            </span>
            <span className="text-[11px] text-[var(--text-muted)] group-open:hidden">
              View XP details ▾
            </span>
            <span className="text-[11px] text-[var(--text-muted)] hidden group-open:inline">
              Hide ▴
            </span>
          </summary>
          <div className="mt-2.5 pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5 text-[12px] text-[var(--text-secondary)]">
            <div className="flex items-center justify-between">
              <span>Progress to next tier</span>
              <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                {profile.xp} / {profile.xpNextTier || 1000} XP ({xpPercent}%)
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent-primary)]"
                style={{ width: `${xpPercent}%` }}
              />
            </div>
          </div>
        </details>
      </div>

      {/* 3. Content Tabs (Posts | Collections | Dub Reviews | Saved) */}
      <div className="border-t border-b border-[var(--border-subtle)] px-4 sm:px-6 flex items-center gap-4 overflow-x-auto no-scrollbar">
        <button
          type="button"
          data-testid="profile-tab-posts"
          onClick={() => setActiveTab('posts')}
          className={`h-11 min-h-[44px] text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'posts'
              ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Grid className="w-3.5 h-3.5" />
          <span>Posts ({posts.length})</span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-collections"
          onClick={() => setActiveTab('collections')}
          className={`h-11 min-h-[44px] text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'collections'
              ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <FolderHeart className="w-3.5 h-3.5" />
          <span>Dub Lists ({collections.length})</span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-reviews"
          onClick={() => setActiveTab('reviews')}
          className={`h-11 min-h-[44px] text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
            activeTab === 'reviews'
              ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
            className={`h-11 min-h-[44px] text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer shrink-0 ${
              activeTab === 'saved'
                ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
