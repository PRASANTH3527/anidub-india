import React, { useEffect, useState, useCallback } from 'react';
import {
  Search,
  X,
  CheckCircle2,
  UserPlus,
  UserCheck,
  Clock,
  Sparkles,
  Users,
  Lock,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import {
  fetchSocialDiscover,
  followUserByHandle,
  unfollowUserByHandle,
  type ApiDiscoverUserItem,
  type DiscoverPeopleFilter,
  CommunityApiError,
} from '../../../services/communityApi';

export interface DiscoverPeopleViewProps {
  isAuthenticated: boolean;
  onRequireSignIn?: () => void;
  onSelectProfile: (handle: string) => void;
  onClose?: () => void;
  isModal?: boolean;
}

const FILTER_TABS: Array<{ id: DiscoverPeopleFilter; label: string }> = [
  { id: 'for_you', label: 'For You' },
  { id: 'similar_taste', label: 'Similar Taste' },
  { id: 'same_language', label: 'Same Language' },
  { id: 'new_members', label: 'New Members' },
];

export const DiscoverPeopleView: React.FC<DiscoverPeopleViewProps> = ({
  isAuthenticated,
  onRequireSignIn,
  onSelectProfile,
  onClose,
  isModal = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<DiscoverPeopleFilter>('for_you');
  const [users, setUsers] = useState<ApiDiscoverUserItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [pendingFollowHandles, setPendingFollowHandles] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const loadDiscoverUsers = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchSocialDiscover({
        q: debouncedQuery || undefined,
        filter: activeFilter,
        limit: 28,
      });
      setUsers(res.users || []);
    } catch {
      setUsers([]);
    } finally {
      setIsLoading(false);
    }
  }, [debouncedQuery, activeFilter]);

  useEffect(() => {
    void loadDiscoverUsers();
  }, [loadDiscoverUsers]);

  const handleToggleFollow = async (user: ApiDiscoverUserItem) => {
    if (!isAuthenticated) {
      showToast('Please sign in to follow community members.', true);
      onRequireSignIn?.();
      return;
    }

    const handle = user.handle;
    if (pendingFollowHandles[handle]) return;

    const prevFollows = user.viewerFollows;
    const prevRequested = user.isRequested;
    const prevCount = user.followersCount;
    const willUnfollow = prevFollows || prevRequested;

    // Optimistic update
    setPendingFollowHandles((prev) => ({ ...prev, [handle]: true }));
    setUsers((prev) =>
      prev.map((u) =>
        u.handle === handle
          ? {
              ...u,
              viewerFollows: willUnfollow ? false : !u.isPrivate,
              isRequested: willUnfollow ? false : u.isPrivate,
              followersCount: willUnfollow
                ? Math.max(0, prevCount - (prevFollows ? 1 : 0))
                : u.isPrivate
                  ? prevCount
                  : prevCount + 1,
            }
          : u
      )
    );

    try {
      const res = willUnfollow
        ? await unfollowUserByHandle(handle)
        : await followUserByHandle(handle);

      setUsers((prev) =>
        prev.map((u) =>
          u.handle === handle
            ? {
                ...u,
                viewerFollows: res.isFollowing,
                isRequested: res.isRequested,
                followersCount: res.followersCount,
              }
            : u
        )
      );
      showToast(
        res.status === 'following'
          ? `Now following @${handle}`
          : res.status === 'requested'
            ? `Follow request sent to @${handle}`
            : `Unfollowed @${handle}`
      );
    } catch (err) {
      // Strict optimistic rollback on error
      setUsers((prev) =>
        prev.map((u) =>
          u.handle === handle
            ? {
                ...u,
                viewerFollows: prevFollows,
                isRequested: prevRequested,
                followersCount: prevCount,
              }
            : u
        )
      );
      const msg =
        err instanceof CommunityApiError
          ? err.message
          : `Could not update follow status for @${handle}.`;
      showToast(msg, true);
    } finally {
      setPendingFollowHandles((prev) => ({ ...prev, [handle]: false }));
    }
  };

  return (
    <div className="w-full rounded-2xl border border-theme bg-surface text-primary overflow-hidden">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-theme">
        <div className="flex items-center gap-2.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to Community Hub"
              className="w-8 h-8 rounded-lg border border-theme bg-main flex items-center justify-center text-secondary hover:text-primary transition-colors shrink-0"
            >
              {isModal ? <X className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <h2 className="text-sm sm:text-base font-black text-primary truncate">
                Discover Anime Fans & Creators
              </h2>
            </div>
            <p className="text-[11px] text-secondary truncate">
              Find regional dub reviewers, squad members, and fans with matching anime taste
            </p>
          </div>
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`px-4 py-2 text-xs font-semibold border-b ${
            toast.isError
              ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Search + Filter Controls */}
      <div className="p-3 sm:p-4 border-b border-theme space-y-3 bg-main/30">
        <div className="relative">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search people by @handle, display name, or language bio..."
            className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-main border border-theme text-xs sm:text-sm text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-primary"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Underline Filter Bar */}
        <div className="flex items-center gap-4 overflow-x-auto no-scrollbar border-b border-theme/60">
          {FILTER_TABS.map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`pb-2 text-xs font-bold whitespace-nowrap border-b-2 transition-colors ${
                  isActive
                    ? 'border-[var(--accent-primary)] text-primary'
                    : 'border-transparent text-secondary hover:text-primary'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Grid */}
      <div className="p-3 sm:p-4">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 gap-2 text-secondary">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" />
            <span className="text-xs font-medium">Searching community members...</span>
          </div>
        ) : users.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <p className="text-sm font-bold text-primary">
              {debouncedQuery
                ? `No community profiles matching "${debouncedQuery}"`
                : 'No community profiles found for this filter yet'}
            </p>
            <p className="text-xs text-secondary mt-1">
              Try searching a different @handle or switch to the "For You" tab.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {users.map((u) => {
              const isBusy = Boolean(pendingFollowHandles[u.handle]);
              return (
                <div
                  key={u.clerkUserId || u.handle}
                  className="p-3.5 rounded-xl border border-theme bg-main/50 hover:border-[var(--accent-primary)]/40 transition-all flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectProfile(u.handle)}
                      className="flex items-start gap-2.5 min-w-0 text-left flex-1 group"
                    >
                      <div className="w-11 h-11 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center text-xs font-black text-primary shrink-0 overflow-hidden">
                        {u.avatar ? (
                          <img
                            src={u.avatar}
                            alt={u.displayName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          u.displayName.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-xs sm:text-sm font-bold text-primary group-hover:text-[var(--accent-primary)] transition-colors truncate">
                            {u.displayName}
                          </span>
                          {u.isVerifiedCreator && (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                              aria-label="Verified Creator"
                            />
                          )}
                          {u.isPrivate && (
                            <Lock
                              className="w-3 h-3 text-muted shrink-0"
                              aria-label="Private Account"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span className="text-[11px] text-secondary truncate">@{u.handle}</span>
                          {u.followsViewer && (
                            <span className="px-1.5 py-0.5 rounded bg-surface border border-theme text-[9px] font-semibold text-secondary">
                              Follows you
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Follow Action Button */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleFollow(u)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 shrink-0 ${
                        u.viewerFollows
                          ? 'border border-theme bg-surface text-primary hover:border-rose-500/40 hover:text-rose-300'
                          : u.isRequested
                            ? 'border border-amber-500/40 bg-amber-500/10 text-amber-300'
                            : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:bg-[var(--accent-hover)]'
                      }`}
                    >
                      {u.viewerFollows ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          Following
                        </>
                      ) : u.isRequested ? (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          Requested
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          {u.followsViewer ? 'Follow Back' : 'Follow'}
                        </>
                      )}
                    </button>
                  </div>

                  {/* Bio */}
                  {u.bio && (
                    <p className="text-xs text-secondary line-clamp-2 leading-relaxed">{u.bio}</p>
                  )}

                  {/* Footer Meta: Language Flair, Followers, Mutuals & Deterministic Taste Match % */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-theme/60 flex-wrap">
                    <div className="flex items-center gap-2 text-[11px] text-secondary flex-wrap">
                      <span className="font-semibold text-primary">{u.languageFlair}</span>
                      <span>•</span>
                      <span>
                        <strong className="text-primary">{u.followersCount}</strong> followers
                      </span>
                      {u.mutualFollowersCount > 0 && (
                        <>
                          <span>•</span>
                          <span className="text-secondary truncate">
                            Followed by @{u.mutualFollowerHandles[0]}
                            {u.mutualFollowersCount > 1
                              ? ` +${u.mutualFollowersCount - 1}`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>

                    {u.tasteMatchPct !== null && u.tasteMatchPct !== undefined && (
                      <div
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-[10px] font-bold"
                        title="Calculated from shared favorite anime, watchlist & dub language preferences"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{u.tasteMatchPct}% Taste Match</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
