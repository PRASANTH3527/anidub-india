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
    <div className="w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-3 px-4 h-14 min-h-[56px] border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to Community Hub"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0 cursor-pointer"
            >
              {isModal ? <X className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)] truncate">
                Discover People
              </h2>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)] truncate">
              Regional dub reviewers, squad members, and fans with matching anime taste
            </p>
          </div>
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="px-4 py-2.5 text-[12px] font-medium border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
          {toast.text}
        </div>
      )}

      {/* Search + 44px Underline Filter Controls */}
      <div className="px-4 pt-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search people by @handle, display name, or language bio..."
            className="w-full h-11 min-h-[44px] pl-10 pr-10 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="w-9 h-9 rounded-lg flex items-center justify-center absolute right-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 44px Underline Filter Bar */}
        <div className="flex items-center gap-5 overflow-x-auto no-scrollbar mt-2">
          {FILTER_TABS.map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`h-11 min-h-[44px] px-1 text-[13px] font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results List with subtle row dividers (zero heavy nested bordered cards) */}
      <div className="divide-y divide-[var(--border-subtle)]">
        {isLoading ? (
          <div
            data-testid="discover-people-skeletons"
            aria-label="Loading community profiles"
            className="divide-y divide-[var(--border-subtle)]/60 animate-pulse"
          >
            {[0, 1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="px-4 py-3.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-12 h-12 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0" />
                  <div className="flex-1 space-y-2 min-w-0">
                    <div className="w-32 h-3.5 rounded bg-[var(--bg-elevated)]" />
                    <div className="w-24 h-2.5 rounded bg-[var(--bg-elevated)]/80" />
                    <div className="w-48 max-w-full h-2.5 rounded bg-[var(--bg-elevated)]/60" />
                  </div>
                </div>
                <div className="w-24 h-10 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0" />
              </div>
            ))}
          </div>
        ) : users.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <p className="text-[14px] font-semibold text-[var(--text-primary)]">
              {debouncedQuery
                ? `No community profiles matching "${debouncedQuery}"`
                : 'No community profiles found for this filter yet'}
            </p>
            <p className="text-[12px] text-[var(--text-secondary)] mt-1">
              Try searching a different @handle or switch to the "For You" tab.
            </p>
          </div>
        ) : (
          users.map((u) => {
            const isBusy = Boolean(pendingFollowHandles[u.handle]);
            return (
              <div
                key={u.clerkUserId || u.handle}
                className="px-4 py-3.5 hover:bg-[var(--bg-elevated)]/50 transition-colors flex items-start justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectProfile(u.handle)}
                  className="flex items-start gap-3 min-w-0 text-left flex-1 group cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[13px] font-semibold text-[var(--text-primary)] shrink-0 overflow-hidden">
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
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[15px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors truncate">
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
                          className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                          aria-label="Private Account"
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="text-[13px] text-[var(--text-secondary)] truncate">
                        @{u.handle}
                      </span>
                      {u.followsViewer && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-medium text-[var(--text-secondary)]">
                          Follows you
                        </span>
                      )}
                      {u.tasteMatchPct !== null && u.tasteMatchPct !== undefined && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent-primary)] text-[11px] font-semibold"
                          title="Calculated from shared favorite anime, watchlist & dub language preferences"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>{u.tasteMatchPct}% Match</span>
                        </span>
                      )}
                    </div>

                    {u.bio && (
                      <p className="text-[13px] text-[var(--text-secondary)] line-clamp-1 mt-1">
                        {u.bio}
                      </p>
                    )}

                    <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] mt-1 flex-wrap">
                      <span className="font-medium text-[var(--text-secondary)]">
                        {u.languageFlair}
                      </span>
                      <span>•</span>
                      <span>
                        <strong className="text-[var(--text-primary)] font-semibold">
                          {u.followersCount}
                        </strong>{' '}
                        followers
                      </span>
                      {u.mutualFollowersCount > 0 && (
                        <>
                          <span>•</span>
                          <span className="truncate">
                            Followed by @{u.mutualFollowerHandles[0]}
                            {u.mutualFollowersCount > 1
                              ? ` +${u.mutualFollowersCount - 1}`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                {/* 44px Follow Action Button */}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleToggleFollow(u)}
                  className={`h-11 min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer ${
                    u.viewerFollows
                      ? 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40'
                      : u.isRequested
                        ? 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-95'
                  }`}
                >
                  {u.viewerFollows ? (
                    <>
                      <UserCheck className="w-4 h-4" />
                      <span>Following</span>
                    </>
                  ) : u.isRequested ? (
                    <>
                      <Clock className="w-4 h-4" />
                      <span>Requested</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-4 h-4" />
                      <span>{u.followsViewer ? 'Follow Back' : 'Follow'}</span>
                    </>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
