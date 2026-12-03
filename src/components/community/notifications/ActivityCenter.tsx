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
    const baseClass =
      'w-5 h-5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--accent-primary)] flex items-center justify-center shadow-xs';
    switch (type) {
      case 'follow':
      case 'follow_request':
      case 'follow_accept':
        return (
          <span className={baseClass}>
            <UserPlus className="w-3 h-3" />
          </span>
        );
      case 'post_like':
        return (
          <span className={baseClass}>
            <Heart className="w-3 h-3" />
          </span>
        );
      case 'comment_reply':
        return (
          <span className={baseClass}>
            <MessageCircle className="w-3 h-3" />
          </span>
        );
      case 'mention':
        return (
          <span className={baseClass}>
            <AtSign className="w-3 h-3" />
          </span>
        );
      case 'dm_request':
        return (
          <span className={baseClass}>
            <Mail className="w-3 h-3" />
          </span>
        );
      case 'dub_update':
        return (
          <span className={baseClass}>
            <Radio className="w-3 h-3" />
          </span>
        );
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--bg-canvas)]/80 backdrop-blur-md flex items-center justify-center p-0 sm:p-4"
      data-testid="activity-center-modal"
    >
      <div className="w-full h-full sm:h-[82vh] sm:max-w-xl bg-[var(--bg-surface)] text-[var(--text-primary)] sm:rounded-2xl border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 h-14 min-h-[56px] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[16px] font-bold text-[var(--text-primary)] truncate">
                Activity
              </h2>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold shrink-0">
                  {unreadCount} new
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isAuthenticated && unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                data-testid="activity-mark-all-read-btn"
                className="h-11 min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Activity Center"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 44px Underline Filter Tabs */}
        <div className="px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center gap-4 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'follows', label: 'Follows' },
              { id: 'replies', label: 'Replies' },
              { id: 'mentions', label: 'Mentions' },
            ] as const
          ).map((item) => {
            const isActive = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                data-testid={`activity-tab-${item.id}`}
                className={`h-11 min-h-[44px] px-1 text-[13px] font-semibold border-b-2 transition-colors shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="px-4 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {!isAuthenticated ? (
            <div className="p-10 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] mx-auto mb-3">
                <Bell className="w-6 h-6" />
              </div>
              <h3 className="text-[16px] font-bold text-[var(--text-primary)]">
                Sign in to view your Activity
              </h3>
              <p className="text-[13px] text-[var(--text-secondary)] mt-1 mb-5">
                Get alerts when fans follow you, reply to your threads, or mention your @handle.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireAuth?.();
                }}
                className="h-11 min-h-[44px] px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-semibold text-[13px] cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center py-14 text-[var(--text-secondary)] gap-2 text-[13px]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
              <span>Loading notifications...</span>
            </div>
          ) : notifications.length === 0 ? (
            <div className="p-12 text-center">
              <Bell className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2.5" />
              <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                No activity in this tab yet
              </p>
              <p className="text-[12px] text-[var(--text-secondary)] mt-1">
                When community members follow you, like your posts, or mention your @handle, you’ll see it here.
              </p>
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.id}
                data-testid={`activity-item-${notif.type}`}
                className={`px-4 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                  !notif.isRead
                    ? 'bg-[var(--bg-elevated)]/80'
                    : 'hover:bg-[var(--bg-elevated)]/40'
                }`}
              >
                <div
                  onClick={() => void handleRowClick(notif)}
                  className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <div className="w-11 h-11 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center font-semibold text-[13px] text-[var(--text-primary)] overflow-hidden">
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
                    <div className="absolute -bottom-0.5 -right-0.5">
                      {renderIconBadge(notif.type)}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-[var(--text-primary)] leading-snug">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {notif.actor.displayName}
                      </span>{' '}
                      {notif.actor.handle && (
                        <span className="text-[var(--text-secondary)]">
                          @{notif.actor.handle}{' '}
                        </span>
                      )}
                      {notif.type === 'follow' && <span>started following you.</span>}
                      {notif.type === 'follow_request' && (
                        <span>requested to follow you.</span>
                      )}
                      {notif.type === 'follow_accept' && (
                        <span>accepted your follow request.</span>
                      )}
                      {notif.type === 'post_like' && <span>liked your post.</span>}
                      {notif.type === 'comment_reply' && (
                        <span>replied to your thread:</span>
                      )}
                      {notif.type === 'mention' && <span>mentioned you:</span>}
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
                      <p className="text-[12px] text-[var(--text-secondary)] mt-1 line-clamp-2">
                        “{notif.previewText}”
                      </p>
                    )}

                    <span className="text-[11px] text-[var(--text-muted)] mt-1 block">
                      {new Date(notif.createdAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                {/* Inline Action Controls (44px touch targets) */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {notif.type === 'follow_request' &&
                    notif.hasPendingFollowRequestFromActor && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === notif.id}
                          onClick={() => void handleAcceptFollowRequest(notif)}
                          data-testid="activity-accept-follow-btn"
                          className="h-11 min-h-[44px] px-3 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-semibold text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === notif.id}
                          onClick={() => void handleDeclineFollowRequest(notif)}
                          data-testid="activity-decline-follow-btn"
                          className="h-11 min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold text-[12px] cursor-pointer"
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
                        className="h-11 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-semibold text-[12px] transition-opacity hover:opacity-95 cursor-pointer"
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
