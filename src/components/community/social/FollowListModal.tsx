import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  Search,
  CheckCircle2,
  Lock,
  UserPlus,
  UserCheck,
  Clock,
  UserMinus,
  Loader2,
  Check,
} from 'lucide-react';
import {
  fetchProfileFollowers,
  fetchProfileFollowing,
  fetchFollowRequests,
  acceptFollowRequest,
  declineFollowRequest,
  followUserByHandle,
  unfollowUserByHandle,
  removeFollowerByHandle,
  type ApiFollowListItem,
  type ApiFollowRequestItem,
  CommunityApiError,
} from '../../../services/communityApi';

export type FollowListTab = 'followers' | 'following' | 'requests';

export interface FollowListModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetHandle: string;
  initialTab?: FollowListTab;
  isOwnProfile: boolean;
  isAuthenticated: boolean;
  onRequireSignIn?: () => void;
  onSelectProfile: (handle: string) => void;
  onCountsChanged?: (counts: { followersCount?: number; followingCount?: number }) => void;
}

export const FollowListModal: React.FC<FollowListModalProps> = ({
  isOpen,
  onClose,
  targetHandle,
  initialTab = 'followers',
  isOwnProfile,
  isAuthenticated,
  onRequireSignIn,
  onSelectProfile,
  onCountsChanged,
}) => {
  const [activeTab, setActiveTab] = useState<FollowListTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [users, setUsers] = useState<ApiFollowListItem[]>([]);
  const [requests, setRequests] = useState<ApiFollowRequestItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingActionHandles, setPendingActionHandles] = useState<Record<string, boolean>>({});
  const [toastMessage, setToastMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSearchQuery('');
      setDebouncedQuery('');
      setErrorMessage(null);
    }
  }, [isOpen, initialTab, targetHandle]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const showToast = useCallback((text: string, isError = false) => {
    setToastMessage({ text, isError });
    window.setTimeout(() => {
      setToastMessage((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const loadList = useCallback(async () => {
    if (!isOpen || !targetHandle) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      if (activeTab === 'requests') {
        const res = await fetchFollowRequests();
        setRequests(res.requests || []);
      } else if (activeTab === 'followers') {
        const res = await fetchProfileFollowers(targetHandle, {
          q: debouncedQuery || undefined,
          limit: 40,
        });
        setUsers(res.users || []);
      } else {
        const res = await fetchProfileFollowing(targetHandle, {
          q: debouncedQuery || undefined,
          limit: 40,
        });
        setUsers(res.users || []);
      }
    } catch (err) {
      if (err instanceof CommunityApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Could not load list right now.');
      }
      setUsers([]);
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, targetHandle, activeTab, debouncedQuery]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Also load pending request count when own profile opens
  useEffect(() => {
    if (!isOpen || !isOwnProfile || !isAuthenticated) return;
    let cancelled = false;
    fetchFollowRequests()
      .then((res) => {
        if (!cancelled) setRequests(res.requests || []);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isOwnProfile, isAuthenticated]);

  if (!isOpen) return null;

  const handleToggleFollowUser = async (user: ApiFollowListItem) => {
    if (!isAuthenticated) {
      showToast('Please sign in to follow community members.', true);
      onRequireSignIn?.();
      return;
    }

    const handle = user.handle;
    if (pendingActionHandles[handle]) return;

    const prevFollows = user.viewerFollows;
    const prevRequested = user.isRequested;
    const willUnfollow = prevFollows || prevRequested;

    // Optimistic update
    setPendingActionHandles((prev) => ({ ...prev, [handle]: true }));
    setUsers((prev) =>
      prev.map((u) =>
        u.handle === handle
          ? {
              ...u,
              viewerFollows: willUnfollow ? false : !u.isPrivate,
              isRequested: willUnfollow ? false : u.isPrivate,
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
              }
            : u
        )
      );
      showToast(
        res.status === 'following'
          ? `Following @${handle}`
          : res.status === 'requested'
            ? `Follow request sent to @${handle}`
            : `Unfollowed @${handle}`
      );
    } catch (err) {
      // Strict optimistic rollback on failure
      setUsers((prev) =>
        prev.map((u) =>
          u.handle === handle
            ? {
                ...u,
                viewerFollows: prevFollows,
                isRequested: prevRequested,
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
      setPendingActionHandles((prev) => ({ ...prev, [handle]: false }));
    }
  };

  const handleRemoveFollower = async (user: ApiFollowListItem) => {
    const handle = user.handle;
    if (pendingActionHandles[handle]) return;

    const prevUsers = [...users];
    setPendingActionHandles((prev) => ({ ...prev, [handle]: true }));
    setUsers((prev) => prev.filter((u) => u.handle !== handle));

    try {
      const res = await removeFollowerByHandle(handle);
      onCountsChanged?.({
        followersCount: res.followersCount,
        followingCount: res.followingCount,
      });
      showToast(`Removed @${handle} from your followers`);
    } catch (err) {
      setUsers(prevUsers);
      const msg =
        err instanceof CommunityApiError ? err.message : `Failed to remove @${handle}.`;
      showToast(msg, true);
    } finally {
      setPendingActionHandles((prev) => ({ ...prev, [handle]: false }));
    }
  };

  const handleRequestDecision = async (req: ApiFollowRequestItem, decision: 'accept' | 'decline') => {
    const key = req.handle;
    if (pendingActionHandles[key]) return;

    const prevReqs = [...requests];
    setPendingActionHandles((prev) => ({ ...prev, [key]: true }));
    setRequests((prev) => prev.filter((r) => r.requesterId !== req.requesterId));

    try {
      const res =
        decision === 'accept'
          ? await acceptFollowRequest(req.requesterId)
          : await declineFollowRequest(req.requesterId);
      onCountsChanged?.({
        followersCount: res.followersCount,
        followingCount: res.followingCount,
      });
      showToast(
        decision === 'accept'
          ? `Approved @${req.handle}'s follow request`
          : `Declined @${req.handle}'s request`
      );
    } catch (err) {
      setRequests(prevReqs);
      const msg =
        err instanceof CommunityApiError
          ? err.message
          : `Could not ${decision} follow request.`;
      showToast(msg, true);
    } finally {
      setPendingActionHandles((prev) => ({ ...prev, [key]: false }));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center bg-[var(--bg-canvas)]/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-theme bg-surface text-primary shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-theme">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-primary truncate">@{targetHandle}</h3>
            <p className="text-[11px] text-secondary">Community Connections</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close connections modal"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-theme flex items-center justify-center text-secondary hover:text-primary transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Underline Tabs */}
        <div className="flex items-center border-b border-theme px-2 bg-main/30">
          <button
            type="button"
            onClick={() => setActiveTab('followers')}
            className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              activeTab === 'followers'
                ? 'border-[var(--accent-primary)] text-primary'
                : 'border-transparent text-secondary hover:text-primary'
            }`}
          >
            Followers
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('following')}
            className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              activeTab === 'following'
                ? 'border-[var(--accent-primary)] text-primary'
                : 'border-transparent text-secondary hover:text-primary'
            }`}
          >
            Following
          </button>
          {isOwnProfile && (
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                activeTab === 'requests'
                  ? 'border-[var(--accent-primary)] text-primary'
                  : 'border-transparent text-secondary hover:text-primary'
              }`}
            >
              <span>Requests</span>
              {requests.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-black leading-none">
                  {requests.length}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Toast Banner */}
        {toastMessage && (
          <div
            className={`px-4 py-2 text-xs font-semibold border-b ${
              toastMessage.isError
                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
            }`}
          >
            {toastMessage.text}
          </div>
        )}

        {/* Search Input (for Followers / Following tabs) */}
        {activeTab !== 'requests' && (
          <div className="p-3 border-b border-theme">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${activeTab} by @handle or name...`}
                className="w-full pl-8 pr-8 py-2 rounded-xl bg-main border border-theme text-xs text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-primary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Body List */}
        <div className="flex-1 overflow-y-auto divide-y divide-theme/60 min-h-[260px] max-h-[55vh]">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 text-secondary gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-primary)]" />
              <span className="text-xs">Loading {activeTab}...</span>
            </div>
          ) : errorMessage ? (
            <div className="flex flex-col items-center justify-center py-12 px-6 text-center gap-2">
              <Lock className="w-6 h-6 text-muted" />
              <p className="text-xs font-semibold text-primary">{errorMessage}</p>
            </div>
          ) : activeTab === 'requests' ? (
            requests.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="text-xs font-semibold text-primary">No pending follow requests</p>
                <p className="text-[11px] text-secondary mt-1">
                  When your account is private, incoming follow requests appear here.
                </p>
              </div>
            ) : (
              requests.map((req) => (
                <div
                  key={req.requesterId}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-main/40 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProfile(req.handle);
                    }}
                    className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                  >
                    <div className="w-9 h-9 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center text-xs font-black text-primary shrink-0 overflow-hidden">
                      {req.avatar ? (
                        <img
                          src={req.avatar}
                          alt={req.displayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        req.displayName.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-bold text-primary truncate">
                          {req.displayName}
                        </span>
                        {req.isVerifiedCreator && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-secondary truncate">
                        @{req.handle} • {req.languageFlair}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(pendingActionHandles[req.handle])}
                      onClick={() => handleRequestDecision(req, 'accept')}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold hover:bg-[var(--accent-hover)] transition-colors flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" />
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(pendingActionHandles[req.handle])}
                      onClick={() => handleRequestDecision(req, 'decline')}
                      className="px-2.5 py-1.5 rounded-lg border border-theme bg-main text-secondary hover:text-primary text-[11px] font-semibold transition-colors"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))
            )
          ) : users.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <p className="text-xs font-semibold text-primary">
                {debouncedQuery
                  ? `No matches for "${debouncedQuery}"`
                  : activeTab === 'followers'
                    ? 'No followers yet'
                    : 'Not following anyone yet'}
              </p>
              <p className="text-[11px] text-secondary mt-1">
                {activeTab === 'followers'
                  ? 'Followers who connect with this profile will appear here.'
                  : 'Followed anime creators and fans will appear here.'}
              </p>
            </div>
          ) : (
            users.map((u) => {
              const isBusy = Boolean(pendingActionHandles[u.handle]);
              return (
                <div
                  key={u.clerkUserId || u.handle}
                  className="flex items-center justify-between gap-2.5 px-4 py-3 hover:bg-main/40 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProfile(u.handle);
                    }}
                    className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                  >
                    <div className="w-9 h-9 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center text-xs font-black text-primary shrink-0 overflow-hidden">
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
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-xs font-bold text-primary truncate">
                          {u.displayName}
                        </span>
                        {u.isVerifiedCreator && (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                            aria-label="Verified Creator"
                          />
                        )}
                        {u.followsViewer && !u.isSelf && (
                          <span className="px-1.5 py-0.5 rounded bg-main border border-theme text-[9px] font-semibold text-secondary">
                            Follows you
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-secondary truncate">
                        @{u.handle} • {u.languageFlair}
                      </p>
                    </div>
                  </button>

                  {!u.isSelf && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleFollowUser(u)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 ${
                          u.viewerFollows
                            ? 'border border-theme bg-main text-primary hover:border-rose-500/40 hover:text-rose-300'
                            : u.isRequested
                              ? 'border border-amber-500/40 bg-amber-500/10 text-amber-300'
                              : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:bg-[var(--accent-hover)]'
                        }`}
                      >
                        {u.viewerFollows ? (
                          <>
                            <UserCheck className="w-3 h-3" />
                            Following
                          </>
                        ) : u.isRequested ? (
                          <>
                            <Clock className="w-3 h-3" />
                            Requested
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3 h-3" />
                            {u.followsViewer ? 'Follow Back' : 'Follow'}
                          </>
                        )}
                      </button>

                      {isOwnProfile && activeTab === 'followers' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveFollower(u)}
                          title={`Remove @${u.handle} as follower`}
                          className="p-1.5 rounded-lg border border-theme bg-main text-secondary hover:text-rose-400 hover:border-rose-500/40 transition-colors"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
