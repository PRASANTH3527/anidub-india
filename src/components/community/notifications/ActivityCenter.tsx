import React, { useState, useEffect, useCallback } from 'react';
import {
  Bell,
  UserPlus,
  Heart,
  MessageCircle,
  AtSign,
  Radio,
  Check,
  X,
  Loader2,
  CheckCheck,
  Mail,
} from 'lucide-react';
import {
  ApiSocialNotification,
  fetchSocialNotifications,
  markSocialNotificationsRead,
  acceptFollowRequest,
  declineFollowRequest,
  followUserByHandle,
} from '../../../services/communityApi';

export interface ActivityCenterProps {
  isOpen: boolean;
  onClose: () => void;
  isAuthenticated: boolean;
  onRequireAuth?: () => void;
  onOpenProfile?: (handle: string) => void;
  onOpenDmWithHandle?: (handle: string) => void;
  onNavigateTab?: (tab: 'feed' | 'chat' | 'arena' | 'parties') => void;
  onUnreadCountChange?: (unreadCount: number) => void;
}

type ActivityTab = 'all' | 'follows' | 'replies' | 'mentions';

export const ActivityCenter: React.FC<ActivityCenterProps> = ({
  isOpen,
  onClose,
  isAuthenticated,
  onRequireAuth,
  onOpenProfile,
  onOpenDmWithHandle,
  onNavigateTab,
  onUnreadCountChange,
}) => {
  const [tab, setTab] = useState<ActivityTab>('all');
  const [notifications, setNotifications] = useState<ApiSocialNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(
    async (silent = false) => {
      if (!isAuthenticated) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetchSocialNotifications({ tab, limit: 40 });
        setNotifications(res.notifications || []);
        setUnreadCount(res.unreadCount || 0);
        onUnreadCountChange?.(res.unreadCount || 0);
        if (!silent) setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load activity feed.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isAuthenticated, onUnreadCountChange, tab]
  );

  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    void loadNotifications(false);
  }, [isOpen, isAuthenticated, loadNotifications]);

  const handleMarkAllRead = async () => {
    if (!isAuthenticated) return;
    try {
      const res = await markSocialNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(res.unreadCount || 0);
      onUnreadCountChange?.(res.unreadCount || 0);
    } catch {
      // ignore
    }
  };

  const handleMarkOneRead = async (notif: ApiSocialNotification) => {
    if (!notif.isRead) {
      try {
        const res = await markSocialNotificationsRead([notif.id]);
        setNotifications((prev) =>
          prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n))
        );
        setUnreadCount(res.unreadCount || 0);
        onUnreadCountChange?.(res.unreadCount || 0);
      } catch {
        // ignore
      }
    }
  };

  const handleAcceptFollowRequest = async (notif: ApiSocialNotification) => {
    if (busyId) return;
    setBusyId(notif.id);
    try {
      await acceptFollowRequest(notif.actorId);
      await handleMarkOneRead(notif);
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === notif.id
            ? {
                ...n,
                hasPendingFollowRequestFromActor: false,
                previewText: 'Follow request accepted',
              }
            : n
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept follow request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineFollowRequest = async (notif: ApiSocialNotification) => {
    if (busyId) return;
    setBusyId(notif.id);
    try {
      await declineFollowRequest(notif.actorId);
      await handleMarkOneRead(notif);
      setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decline follow request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleFollowBack = async (notif: ApiSocialNotification) => {
    if (busyId || !notif.actor.handle) return;
    setBusyId(notif.id);
    try {
      await followUserByHandle(notif.actor.handle);
      await handleMarkOneRead(notif);
      setNotifications((prev) =>
        prev.map((n) =>
          n.actorId === notif.actorId ? { ...n, viewerFollowsActor: true } : n
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not follow user.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRowClick = async (notif: ApiSocialNotification) => {
    await handleMarkOneRead(notif);
    if (notif.type === 'dm_request') {
      onClose();
      if (notif.actor.handle) {
        onOpenDmWithHandle?.(notif.actor.handle);
      }
      return;
    }
    if (notif.type === 'dub_update') {
      onClose();
      onNavigateTab?.('chat');
      return;
    }
    if (notif.type === 'post_like' || notif.type === 'comment_reply') {
      onClose();
      onNavigateTab?.('feed');
      return;
    }
    if (notif.type === 'mention') {
      onClose();
      if (notif.entityType === 'chat_message') {
        onNavigateTab?.('chat');
      } else {
        onNavigateTab?.('feed');
      }
      return;
    }
    if (notif.actor.handle) {
      onClose();
      onOpenProfile?.(notif.actor.handle);
    }
  };

  const renderIconBadge = (type: ApiSocialNotification['type']) => {
    switch (type) {
      case 'follow':
      case 'follow_request':
      case 'follow_accept':
        return (
          <span className="w-6 h-6 rounded-full bg-sky-500/20 border border-sky-500/40 text-sky-400 flex items-center justify-center">
            <UserPlus className="w-3.5 h-3.5" />
          </span>
        );
      case 'post_like':
        return (
          <span className="w-6 h-6 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-400 flex items-center justify-center">
            <Heart className="w-3.5 h-3.5" />
          </span>
        );
      case 'comment_reply':
        return (
          <span className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center">
            <MessageCircle className="w-3.5 h-3.5" />
          </span>
        );
      case 'mention':
        return (
          <span className="w-6 h-6 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center">
            <AtSign className="w-3.5 h-3.5" />
          </span>
        );
      case 'dm_request':
        return (
          <span className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/40 text-purple-400 flex items-center justify-center">
            <Mail className="w-3.5 h-3.5" />
          </span>
        );
      case 'dub_update':
        return (
          <span className="w-6 h-6 rounded-full bg-orange-500/20 border border-orange-500/40 text-orange-400 flex items-center justify-center">
            <Radio className="w-3.5 h-3.5" />
          </span>
        );
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-0 sm:p-4"
      data-testid="activity-center-modal"
    >
      <div className="w-full h-full sm:h-[82vh] sm:max-w-xl bg-surface text-primary sm:rounded-3xl border border-theme shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-theme bg-[var(--bg-elevated)]/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[var(--accent-primary)] flex items-center justify-center text-[var(--accent-on-primary)] font-black">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-primary">Activity</h2>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-black">
                    {unreadCount} new
                  </span>
                )}
              </div>
              <p className="text-xs text-secondary">
                Follows, replies, @mentions & Dub Radar alerts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAuthenticated && unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                data-testid="activity-mark-all-read-btn"
                className="px-2.5 py-1.5 rounded-xl bg-main hover:bg-[var(--bg-elevated)] border border-theme text-xs font-semibold text-primary inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Mark all as read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Activity Center"
              className="min-w-[38px] min-h-[38px] p-2 rounded-xl bg-main hover:bg-[var(--bg-elevated)] border border-theme text-secondary hover:text-primary transition-colors flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="px-4 py-2.5 border-b border-theme bg-main/40 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'follows', label: 'Follows' },
              { id: 'replies', label: 'Replies' },
              { id: 'mentions', label: 'Mentions' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              data-testid={`activity-tab-${item.id}`}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
                  : 'bg-surface border border-theme text-secondary hover:text-primary'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-300 flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-rose-300 hover:text-primary"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-theme/60">
          {!isAuthenticated ? (
            <div className="p-10 text-center">
              <Bell className="w-10 h-10 text-[var(--accent-primary)] mx-auto mb-3" />
              <h3 className="text-base font-bold text-primary">
                Sign in to view your Social Activity
              </h3>
              <p className="text-xs text-secondary mt-1 mb-5">
                Get real-time alerts when fans follow you, reply to your threads, or mention your @handle.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireAuth?.();
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-xs cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center py-14 text-secondary gap-2 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
              <span>Loading notifications...</span>
            </div>
          ) : notifications.length === 0 ? (
            <div className="p-12 text-center">
              <Bell className="w-9 h-9 text-muted mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-primary">
                No activity in this tab yet
              </p>
              <p className="text-xs text-secondary mt-1">
                When community members follow you, like your posts, or mention your @handle, you’ll see it here.
              </p>
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.id}
                data-testid={`activity-item-${notif.type}`}
                className={`p-4 flex items-start justify-between gap-3 transition-colors ${
                  !notif.isRead ? 'bg-[var(--accent-primary)]/10' : 'hover:bg-main/50'
                }`}
              >
                <div
                  onClick={() => void handleRowClick(notif)}
                  className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <div className="w-10 h-10 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center font-bold text-xs text-primary overflow-hidden">
                      {notif.actor.avatarUrl ? (
                        <img
                          src={notif.actor.avatarUrl}
                          alt={notif.actor.displayName}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        notif.actor.displayName.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="absolute -bottom-1 -right-1">
                      {renderIconBadge(notif.type)}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-primary leading-relaxed">
                      <span className="font-bold text-primary">
                        {notif.actor.displayName}
                      </span>{' '}
                      {notif.actor.handle && (
                        <span className="text-secondary">@{notif.actor.handle} </span>
                      )}
                      {notif.type === 'follow' && (
                        <span>started following you.</span>
                      )}
                      {notif.type === 'follow_request' && (
                        <span>requested to follow you.</span>
                      )}
                      {notif.type === 'follow_accept' && (
                        <span>accepted your follow request.</span>
                      )}
                      {notif.type === 'post_like' && (
                        <span>liked your post.</span>
                      )}
                      {notif.type === 'comment_reply' && (
                        <span>replied to your thread:</span>
                      )}
                      {notif.type === 'mention' && (
                        <span>mentioned you:</span>
                      )}
                      {notif.type === 'dm_request' && (
                        <span>sent you a message request:</span>
                      )}
                      {notif.type === 'dub_update' && (
                        <span className="text-[var(--accent-primary)] font-semibold">
                          published a Dub Radar update:
                        </span>
                      )}
                    </div>

                    {notif.previewText && (
                      <p className="text-xs text-secondary mt-1 line-clamp-2">
                        “{notif.previewText}”
                      </p>
                    )}

                    <span className="text-[10px] text-muted mt-1 block">
                      {new Date(notif.createdAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                {/* Inline Action Controls */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {notif.type === 'follow_request' &&
                    notif.hasPendingFollowRequestFromActor && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === notif.id}
                          onClick={() => void handleAcceptFollowRequest(notif)}
                          data-testid="activity-accept-follow-btn"
                          className="px-2.5 py-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === notif.id}
                          onClick={() => void handleDeclineFollowRequest(notif)}
                          data-testid="activity-decline-follow-btn"
                          className="px-2.5 py-1.5 rounded-xl bg-main border border-theme hover:bg-[var(--bg-elevated)] text-secondary hover:text-primary font-semibold text-xs cursor-pointer"
                        >
                          Decline
                        </button>
                      </>
                    )}

                  {notif.type === 'follow' &&
                    !notif.viewerFollowsActor &&
                    notif.actor.handle && (
                      <button
                        type="button"
                        disabled={busyId === notif.id}
                        onClick={() => void handleFollowBack(notif)}
                        data-testid="activity-follow-back-btn"
                        className="px-3 py-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-xs transition-colors cursor-pointer"
                      >
                        Follow Back
                      </button>
                    )}

                  {!notif.isRead && (
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--accent-primary)] shrink-0"
                      title="Unread"
                    />
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
