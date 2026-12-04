import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Send,
  ShieldAlert,
  Check,
  CheckCheck,
  Reply,
  Trash2,
  Flag,
  Film,
  X,
  Loader2,
  Lock,
  Ban,
  Plus,
  MoreHorizontal,
  CheckCircle2,
} from 'lucide-react';
import { Anime } from '../../../types';
import {
  ApiDmConversation,
  ApiDmMessage,
  fetchDmMessages,
  sendDmMessage,
  markDmConversationRead,
  acceptDmRequest,
  declineDmRequest,
  toggleDmMessageReaction,
  deleteDmMessage,
  reportDmMessage,
  blockCommunityUser,
} from '../../../services/communityApi';
import { AdaptivePoller, attachAdaptivePollerListeners } from '../../../utils/adaptivePolling';

const ALLOWED_DM_REACTIONS = ['🔥', '❤️', '😂', '😮', '👍'] as const;
const GROUP_WINDOW_MS = 5 * 60 * 1000;

export interface DMConversationProps {
  conversation: ApiDmConversation;
  currentUserId: string | null;
  animeList: Anime[];
  onBack?: () => void;
  onSelectAnime?: (anime: Anime) => void;
  onOpenProfile?: (handle: string) => void;
  onConversationUpdated?: (updated: Partial<ApiDmConversation> & { id: string }) => void;
  onConversationRemoved?: (conversationId: string) => void;
}

export const DMConversation: React.FC<DMConversationProps> = ({
  conversation,
  currentUserId,
  animeList,
  onBack,
  onSelectAnime,
  onOpenProfile,
  onConversationUpdated,
  onConversationRemoved,
}) => {
  const [messages, setMessages] = useState<ApiDmMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [replyTo, setReplyTo] = useState<ApiDmMessage | null>(null);
  const [attachedAnime, setAttachedAnime] = useState<Anime | null>(null);
  const [showAnimePicker, setShowAnimePicker] = useState(false);
  const [animeQuery, setAnimeQuery] = useState('');
  const [recipientLastReadId, setRecipientLastReadId] = useState<number>(
    conversation.recipientLastReadMessageId || 0
  );
  const [requestStatus, setRequestStatus] = useState<'ACCEPTED' | 'PENDING' | 'DECLINED'>(
    conversation.requestStatus
  );
  const [actionBusy, setActionBusy] = useState(false);
  const [hoveredMsgId, setHoveredMsgId] = useState<number | null>(null);
  const [actionSheetMsg, setActionSheetMsg] = useState<ApiDmMessage | null>(null);
  const [reportingMsg, setReportingMsg] = useState<ApiDmMessage | null>(null);
  const [reportReason, setReportReason] = useState('harassment');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSuccess, setReportSuccess] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMaxIdRef = useRef<number>(0);

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // Initial load of conversation messages
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorBanner(null);
    setRequestStatus(conversation.requestStatus);

    fetchDmMessages(conversation.id, { limit: 50 })
      .then((res) => {
        if (cancelled) return;
        const list = res.messages || [];
        setMessages(list);
        setRecipientLastReadId(res.recipientLastReadMessageId || 0);
        if (res.conversation?.requestStatus) {
          setRequestStatus(res.conversation.requestStatus);
        }
        const maxId = list.reduce((acc, m) => Math.max(acc, m.id), 0);
        lastMaxIdRef.current = maxId;
        if (maxId > 0) {
          markDmConversationRead(conversation.id, maxId).catch(() => {});
          onConversationUpdated?.({
            id: conversation.id,
            unreadCount: 0,
            lastReadMessageId: maxId,
          });
        }
        setTimeout(() => scrollToBottom(false), 30);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(err instanceof Error ? err.message : 'Unable to load conversation.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [conversation.id, conversation.requestStatus, onConversationUpdated, scrollToBottom]);

  const dmPollerRef = useRef<AdaptivePoller | null>(null);

  // Adaptive Visibility-Aware D1 Smart Cursor Polling (?after_id=: 5s active -> 12s quiet -> 28s deep idle; paused when hidden/offline)
  useEffect(() => {
    let cancelled = false;

    const pollLatest = async (): Promise<boolean> => {
      if (cancelled) return false;
      if (typeof document !== 'undefined' && document.hidden) {
        return false;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false;
      }
      try {
        const res = await fetchDmMessages(conversation.id, {
          afterId: lastMaxIdRef.current > 0 ? lastMaxIdRef.current : undefined,
          limit: 40,
        });
        if (cancelled) return false;
        if (res.recipientLastReadMessageId !== undefined) {
          setRecipientLastReadId(res.recipientLastReadMessageId);
        }
        if (res.conversation?.requestStatus) {
          setRequestStatus(res.conversation.requestStatus);
        }
        if (res.messages && res.messages.length > 0) {
          setMessages((prev) => {
            const existingIds = new Set(prev.map((m) => m.id));
            const appended = [...prev];
            for (const msg of res.messages) {
              if (!existingIds.has(msg.id)) {
                appended.push(msg);
              }
            }
            return appended;
          });
          const newestId = res.messages.reduce(
            (acc, m) => Math.max(acc, m.id),
            lastMaxIdRef.current
          );
          if (newestId > lastMaxIdRef.current) {
            lastMaxIdRef.current = newestId;
            markDmConversationRead(conversation.id, newestId).catch(() => {});
            onConversationUpdated?.({
              id: conversation.id,
              lastMessageId: newestId,
              lastMessagePreview: res.messages[res.messages.length - 1]?.content || '',
              lastMessageAt: res.messages[res.messages.length - 1]?.createdAt || null,
              unreadCount: 0,
            });
            setTimeout(() => scrollToBottom(true), 40);
          }
          return true;
        }
        return false;
      } catch {
        // Ignore transient network poll errors
        return false;
      }
    };

    const poller = new AdaptivePoller({
      onPoll: pollLatest,
    });
    dmPollerRef.current = poller;
    poller.start(false);
    const detachListeners = attachAdaptivePollerListeners(poller, { resetOnFocus: true });

    return () => {
      cancelled = true;
      poller.stop();
      if (dmPollerRef.current === poller) {
        dmPollerRef.current = null;
      }
      detachListeners();
    };
  }, [conversation.id, onConversationUpdated, scrollToBottom]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if ((!trimmed && !attachedAnime) || sending) return;

    setSending(true);
    setErrorBanner(null);
    const clientMsgId = `dm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await sendDmMessage(conversation.id, {
        content: trimmed,
        attachedAnimeId: attachedAnime ? String(attachedAnime.id) : null,
        replyToId: replyTo ? replyTo.id : null,
        clientMsgId,
      });

      setMessages((prev) => {
        if (prev.some((m) => m.id === res.message.id)) return prev;
        return [...prev, res.message];
      });
      lastMaxIdRef.current = Math.max(lastMaxIdRef.current, res.message.id);
      dmPollerRef.current?.recordActivity();
      setContent('');
      setReplyTo(null);
      setAttachedAnime(null);
      onConversationUpdated?.({
        id: conversation.id,
        lastMessageId: res.message.id,
        lastMessagePreview:
          res.message.content || `[Shared Anime: ${res.message.attachedAnime?.title || 'Anime'}]`,
        lastMessageAt: res.message.createdAt,
        unreadCount: 0,
      });
      setTimeout(() => scrollToBottom(true), 40);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send direct message.');
    } finally {
      setSending(false);
    }
  };

  const handleAcceptRequest = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    try {
      await acceptDmRequest(conversation.id);
      setRequestStatus('ACCEPTED');
      onConversationUpdated?.({
        id: conversation.id,
        requestStatus: 'ACCEPTED',
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to accept message request.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeclineRequest = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    try {
      await declineDmRequest(conversation.id);
      setRequestStatus('DECLINED');
      onConversationRemoved?.(conversation.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to decline message request.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBlockOtherUser = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    try {
      await blockCommunityUser(conversation.otherParticipant.userId);
      onConversationRemoved?.(conversation.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to block user.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleReaction = async (msgId: number, emoji: string) => {
    setActionSheetMsg(null);
    dmPollerRef.current?.recordActivity();
    try {
      const res = await toggleDmMessageReaction(msgId, emoji);
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, reactions: res.reactions } : m))
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to react to message.');
    }
  };

  const handleDeleteMessage = async (msgId: number) => {
    setActionSheetMsg(null);
    try {
      await deleteDmMessage(msgId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                content: '[Message unsent]',
                isDeleted: true,
                deletedAt: new Date().toISOString(),
                attachedAnime: null,
              }
            : m
        )
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to unsend message.');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingMsg || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await reportDmMessage(reportingMsg.id, reportReason);
      setReportSuccess('Report submitted to AniDub Safety moderators.');
      setTimeout(() => {
        setReportingMsg(null);
        setReportSuccess(null);
      }, 1500);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to report message.');
      setReportingMsg(null);
    } finally {
      setReportSubmitting(false);
    }
  };

  const other = conversation.otherParticipant;
  const isRecipientOfPendingRequest =
    requestStatus === 'PENDING' && conversation.initiatedBy !== currentUserId;
  const isInitiatorOfPendingRequest =
    requestStatus === 'PENDING' && conversation.initiatedBy === currentUserId;

  const sentByInitiatorCount = messages.filter(
    (m) => m.senderId === conversation.initiatedBy && !m.isDeleted
  ).length;

  const lastOwnMessageId = [...messages]
    .reverse()
    .find((m) => m.senderId === currentUserId && !m.isDeleted)?.id;

  const filteredAnime = animeList
    .filter((a) =>
      animeQuery.trim()
        ? a.title.toLowerCase().includes(animeQuery.trim().toLowerCase())
        : true
    )
    .slice(0, 8);

  return (
    <div
      className="flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)] relative"
      data-testid="dm-conversation-panel"
    >
      {/* Conversation Header (52px height, 44x44 controls) */}
      <div className="flex items-center justify-between gap-2.5 px-3.5 h-[56px] min-h-[56px] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Back to inbox"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenProfile?.(other.handle)}
            className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer py-1"
          >
            <div className="w-10 h-10 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center font-semibold text-[13px] text-[var(--text-primary)] overflow-hidden shrink-0">
              {other.avatarUrl ? (
                <img
                  src={other.avatarUrl}
                  alt={other.displayName}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                other.displayName.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[15px] text-[var(--text-primary)] truncate group-hover:text-[var(--accent-primary)] transition-colors">
                  {other.displayName}
                </span>
                {other.isVerifiedCreator && (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                    aria-label="Verified Creator"
                  />
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] truncate">
                <span>@{other.handle}</span>
                {other.watchingNowLabel && (
                  <span className="text-[var(--text-muted)] truncate">
                    • {other.watchingNowLabel}
                  </span>
                )}
              </div>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-secondary)]">
            <Lock className="w-3 h-3 text-[var(--accent-primary)]" /> Private 1:1
          </span>
          <button
            type="button"
            onClick={handleBlockOtherUser}
            disabled={actionBusy}
            title={`Block @${other.handle}`}
            aria-label={`Block @${other.handle}`}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center cursor-pointer"
          >
            <Ban className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Pending Request Banner for Recipient */}
      {isRecipientOfPendingRequest && (
        <div
          className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          data-testid="dm-request-safety-banner"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
            <div className="text-[12px] text-[var(--text-primary)]">
              <p className="font-semibold">
                Message Request from @{other.handle}
              </p>
              <p className="text-[var(--text-secondary)] mt-0.5">
                They won’t know you’ve seen their request until you accept.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAcceptRequest}
              disabled={actionBusy}
              data-testid="dm-accept-request-btn"
              className="h-11 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-semibold text-[12px] transition-opacity hover:opacity-95 cursor-pointer"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={handleDeclineRequest}
              disabled={actionBusy}
              data-testid="dm-decline-request-btn"
              className="h-11 min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[var(--text-primary)] font-semibold text-[12px] transition-colors cursor-pointer"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={handleBlockOtherUser}
              disabled={actionBusy}
              className="h-11 min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold text-[12px] transition-colors cursor-pointer"
            >
              Block
            </button>
          </div>
        </div>
      )}

      {/* Pending Request Notice for Initiator */}
      {isInitiatorOfPendingRequest && (
        <div className="px-4 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
          <span>
            Message request pending — @{other.handle} must accept to unlock full chat.
          </span>
          <span className="font-mono font-medium text-[var(--text-primary)]">
            {sentByInitiatorCount} / 3 starter messages
          </span>
        </div>
      )}

      {errorBanner && (
        <div className="px-4 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Message List (Phase 2 Proportions & Grouping) */}
      <div className="flex-1 overflow-y-auto px-4 py-4 bg-[var(--bg-canvas)]/40">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-[var(--text-secondary)] gap-2 text-[13px]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
            <span>Loading conversation...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="text-center py-12 px-4">
            <p className="text-[14px] font-semibold text-[var(--text-primary)]">
              Start a 1-on-1 Anime conversation with @{other.handle}
            </p>
            <p className="text-[12px] text-[var(--text-secondary)] mt-1">
              Share your favorite Tamil, Hindi, or Telugu dub recommendations!
            </p>
          </div>
        ) : (
          messages.map((msg, index) => {
            const isOwn = msg.senderId === currentUserId;
            const prevMsg = index > 0 ? messages[index - 1] : null;
            const prevTime = prevMsg ? new Date(prevMsg.createdAt).getTime() : 0;
            const currTime = new Date(msg.createdAt).getTime();
            const isGroupedWithPrev =
              Boolean(prevMsg) &&
              prevMsg?.senderId === msg.senderId &&
              Math.abs(currTime - prevTime) <= GROUP_WINDOW_MS;

            const reactionEntries = Object.entries(msg.reactions || {}).filter(
              ([, info]) => info.count > 0
            );
            const isLastOwnSeen =
              isOwn && msg.id === lastOwnMessageId && recipientLastReadId >= msg.id;

            const outgoingStyle: React.CSSProperties | undefined =
              isOwn && !msg.isDeleted
                ? {
                    backgroundColor:
                      'color-mix(in srgb, var(--accent-primary) 16%, var(--bg-elevated))',
                  }
                : undefined;

            return (
              <div
                key={msg.id}
                onMouseEnter={() => setHoveredMsgId(msg.id)}
                onMouseLeave={() =>
                  setHoveredMsgId((prev) => (prev === msg.id ? null : prev))
                }
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${
                  index === 0 ? '' : isGroupedWithPrev ? 'mt-1.5' : 'mt-4'
                }`}
                data-testid={`dm-message-item-${msg.id}`}
              >
                <div
                  className={`flex items-end gap-2 max-w-[82%] lg:max-w-[min(65%,540px)] ${
                    isOwn ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  {/* 32px Avatar on first incoming message of a 5-min group */}
                  {!isOwn && (
                    <div className="w-8 shrink-0 flex flex-col items-center">
                      {!isGroupedWithPrev ? (
                        <div className="w-8 h-8 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center font-semibold text-[11px] text-[var(--text-primary)] overflow-hidden">
                          {other.avatarUrl ? (
                            <img
                              src={other.avatarUrl}
                              alt={other.displayName}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            other.displayName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                      ) : (
                        <div className="w-8 h-1" />
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    style={outgoingStyle}
                    className={`group relative rounded-[14px] px-3 py-2.5 border text-[15px] leading-[1.45] ${
                      msg.isDeleted
                        ? 'bg-[var(--bg-elevated)]/60 border-[var(--border-subtle)] text-[var(--text-muted)] italic'
                        : isOwn
                        ? 'border-[var(--accent-primary)]/35 text-[var(--text-primary)]'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)]'
                    }`}
                  >
                    {/* Author header on first incoming message of a group */}
                    {!isOwn && !isGroupedWithPrev && (
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {other.displayName}
                        </span>
                        <span className="text-[12px] text-[var(--text-muted)]">
                          @{other.handle}
                        </span>
                      </div>
                    )}

                    {/* Reply Preview */}
                    {msg.replyPreview && !msg.isDeleted && (
                      <div className="mb-2 px-2.5 py-1.5 rounded-xl text-[12px] border-l-2 border-[var(--accent-primary)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)]">
                        <span className="font-semibold text-[var(--text-primary)]">
                          @{msg.replyPreview.senderHandle}:{' '}
                        </span>
                        <span className="line-clamp-1">{msg.replyPreview.content}</span>
                      </div>
                    )}

                    {/* Message Content */}
                    {msg.content && (
                      <p className="text-[15px] leading-[1.45] whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {msg.content}
                      </p>
                    )}

                    {/* Attached Verified Anime Card */}
                    {msg.attachedAnime && !msg.isDeleted && (
                      <div
                        onClick={() => {
                          const found = animeList.find(
                            (a) => String(a.id) === String(msg.attachedAnime?.id)
                          );
                          if (found && onSelectAnime) onSelectAnime(found);
                        }}
                        className="mt-2 flex items-center gap-2.5 p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)]/40 cursor-pointer transition-colors"
                      >
                        {msg.attachedAnime.poster && (
                          <img
                            src={msg.attachedAnime.poster}
                            alt={msg.attachedAnime.title}
                            className="w-10 h-14 object-cover rounded-lg shrink-0"
                            referrerPolicy="no-referrer"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                            {msg.attachedAnime.title}
                          </p>
                          <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                            {msg.attachedAnime.platform} •{' '}
                            {msg.attachedAnime.languages.slice(0, 3).join(', ')}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Timestamp & Single Accessible Action Trigger */}
                    <div className="mt-1 flex items-center justify-end gap-2 text-[12px] text-[var(--text-muted)]">
                      <span>
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!msg.isDeleted && (
                        <button
                          type="button"
                          onClick={() => setActionSheetMsg(msg)}
                          aria-label="Message actions"
                          title="Message actions"
                          className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/70 transition-colors cursor-pointer"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {/* Desktop Hover Floating Toolbar (mounted ONLY for hovered message) */}
                    {hoveredMsgId === msg.id && !msg.isDeleted && (
                      <div
                        className={`hidden md:flex items-center gap-1 px-2 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-lg absolute -top-9 z-20 ${
                          isOwn ? 'right-0' : 'left-0'
                        }`}
                      >
                        {ALLOWED_DM_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => handleToggleReaction(msg.id, emoji)}
                            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-sm transition-transform hover:scale-110 cursor-pointer"
                            title={`React ${emoji}`}
                          >
                            {emoji}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setReplyTo(msg)}
                          title="Reply"
                          className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                        {isOwn ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(msg.id)}
                            title="Unsend message"
                            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setReportingMsg(msg)}
                            title="Report message"
                            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Flag className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Active Reactions Bar (ONLY rendered when reactions exist, 44px tap comfort) */}
                {reactionEntries.length > 0 && (
                  <div
                    className={`flex flex-wrap gap-1.5 mt-1 ${
                      !isOwn ? 'pl-10' : ''
                    }`}
                  >
                    {reactionEntries.map(([emoji, info]) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleToggleReaction(msg.id, emoji)}
                        className={`min-h-[36px] px-2.5 py-1 rounded-full text-[12px] font-medium border inline-flex items-center gap-1 transition-colors cursor-pointer ${
                          info.reacted
                            ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--text-primary)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{emoji}</span>
                        <span>{info.count}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Read Receipt Indicator on Latest Own Message */}
                {isOwn && msg.id === lastOwnMessageId && (
                  <div
                    className="flex items-center gap-1 mt-1 text-[11px] text-[var(--text-secondary)]"
                    data-testid="dm-read-receipt"
                  >
                    {isLastOwnSeen ? (
                      <>
                        <CheckCheck className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        <span className="text-[var(--accent-primary)] font-medium">Seen</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>Sent</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Mobile / On-Demand 44px Action Sheet */}
      {actionSheetMsg && (
        <div
          className="fixed inset-0 z-50 bg-[var(--bg-canvas)]/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActionSheetMsg(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-[var(--bg-surface)] border-t sm:border border-[var(--border-subtle)] rounded-t-2xl sm:rounded-2xl p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Quick Emoji Strip */}
            <div className="flex items-center justify-between gap-1 bg-[var(--bg-elevated)] p-1.5 rounded-xl border border-[var(--border-subtle)]">
              {ALLOWED_DM_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleToggleReaction(actionSheetMsg.id, emoji)}
                  className="h-11 min-w-[44px] flex-1 rounded-lg hover:bg-[var(--bg-surface)] flex items-center justify-center text-lg transition-transform active:scale-95 cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>

            <div className="flex flex-col divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-[var(--bg-elevated)]">
              <button
                type="button"
                onClick={() => {
                  setReplyTo(actionSheetMsg);
                  setActionSheetMsg(null);
                }}
                className="h-11 min-h-[44px] px-4 flex items-center gap-3 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
              >
                <Reply className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>Reply</span>
              </button>

              {actionSheetMsg.senderId === currentUserId ? (
                <button
                  type="button"
                  onClick={() => handleDeleteMessage(actionSheetMsg.id)}
                  className="h-11 min-h-[44px] px-4 flex items-center gap-3 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>Unsend Message</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setReportingMsg(actionSheetMsg);
                    setActionSheetMsg(null);
                  }}
                  className="h-11 min-h-[44px] px-4 flex items-center gap-3 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                >
                  <Flag className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>Report Message</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setActionSheetMsg(null)}
              className="w-full h-11 min-h-[44px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportingMsg && (
        <div className="px-4 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)]">
          {reportSuccess ? (
            <p className="text-[12px] text-[var(--accent-primary)] font-medium">
              {reportSuccess}
            </p>
          ) : (
            <form onSubmit={handleSubmitReport} className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-[var(--text-secondary)] font-semibold">
                Report message:
              </span>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="h-10 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl px-2.5 text-[12px] text-[var(--text-primary)]"
              >
                <option value="harassment">Harassment</option>
                <option value="spam">Spam</option>
                <option value="spoilers">Unmarked Spoilers</option>
                <option value="piracy">Piracy Link</option>
              </select>
              <button
                type="submit"
                disabled={reportSubmitting}
                className="h-10 px-3 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-semibold cursor-pointer"
              >
                Submit
              </button>
              <button
                type="button"
                onClick={() => setReportingMsg(null)}
                className="h-10 px-2 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-auto cursor-pointer"
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}

      {/* Reply / Attached Anime Preview Bar */}
      {(replyTo || attachedAnime) && (
        <div className="px-4 py-2 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
          {replyTo && (
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <Reply className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>
                Replying to{' '}
                <strong className="text-[var(--text-primary)]">@{replyTo.senderHandle}</strong>:{' '}
                {replyTo.content.slice(0, 50)}
              </span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {attachedAnime && (
            <div className="flex items-center gap-2 text-[var(--accent-primary)] font-medium">
              <Film className="w-3.5 h-3.5" />
              <span>Sharing: {attachedAnime.title}</span>
              <button
                type="button"
                onClick={() => setAttachedAnime(null)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Anime Attachment Picker Popover (opened via single [ + ] button) */}
      {showAnimePicker && (
        <div className="p-3 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] max-h-56 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 mb-2">
            <input
              type="text"
              value={animeQuery}
              onChange={(e) => setAnimeQuery(e.target.value)}
              placeholder="Search verified anime catalog to share..."
              className="flex-1 h-10 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl px-3 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="button"
              onClick={() => setShowAnimePicker(false)}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {filteredAnime.map((anime) => (
              <button
                key={anime.id}
                type="button"
                onClick={() => {
                  setAttachedAnime(anime);
                  setShowAnimePicker(false);
                }}
                className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-[var(--bg-elevated)] text-left transition-colors cursor-pointer"
              >
                <img
                  src={anime.poster}
                  alt={anime.title}
                  className="w-8 h-11 object-cover rounded-md shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                    {anime.title}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {anime.languages.join(', ')}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Phase 2 Single-[ + ] Message Composer (44px controls) */}
      <form
        onSubmit={handleSend}
        className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center gap-2"
      >
        <button
          type="button"
          onClick={() => setShowAnimePicker((v) => !v)}
          title="Attach Anime Card"
          aria-label="Attach Anime Card"
          className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border transition-colors shrink-0 flex items-center justify-center cursor-pointer ${
            showAnimePicker || attachedAnime
              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Plus className="w-5 h-5" />
        </button>
        <input
          type="text"
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            dmPollerRef.current?.recordActivity();
          }}
          onFocus={() => dmPollerRef.current?.recordActivity()}
          disabled={
            isRecipientOfPendingRequest ||
            (isInitiatorOfPendingRequest && sentByInitiatorCount >= 3)
          }
          placeholder={
            isRecipientOfPendingRequest
              ? 'Accept message request above to reply...'
              : isInitiatorOfPendingRequest && sentByInitiatorCount >= 3
              ? 'Starter message limit reached. Waiting for recipient to accept...'
              : `Message @${other.handle}...`
          }
          data-testid="dm-composer-input"
          className="flex-1 h-11 min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={
            sending ||
            (!content.trim() && !attachedAnime) ||
            isRecipientOfPendingRequest ||
            (isInitiatorOfPendingRequest && sentByInitiatorCount >= 3)
          }
          data-testid="dm-send-btn"
          className="h-11 min-w-[44px] min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary)] font-semibold text-[14px] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-opacity shrink-0 cursor-pointer"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
};
