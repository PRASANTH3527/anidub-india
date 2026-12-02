import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Send,
  ShieldAlert,
  Check,
  CheckCheck,
  Smile,
  Reply,
  Trash2,
  Flag,
  Film,
  X,
  Loader2,
  Lock,
  Ban,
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

const ALLOWED_DM_REACTIONS = ['🔥', '❤️', '😂', '😮', '👍'] as const;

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
  const [activeReactionMsgId, setActiveReactionMsgId] = useState<number | null>(null);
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

  // Visibility-aware 100% Free-Tier D1 Smart Cursor Polling (?after_id= every 4.5s)
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const pollLatest = async () => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      try {
        const res = await fetchDmMessages(conversation.id, {
          afterId: lastMaxIdRef.current > 0 ? lastMaxIdRef.current : undefined,
          limit: 40,
        });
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
        }
      } catch {
        // Ignore transient network poll errors
      }
    };

    timer = setInterval(pollLatest, 4500);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void pollLatest();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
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
    setActiveReactionMsgId(null);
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
      className="flex flex-col h-full bg-surface text-primary"
      data-testid="dm-conversation-panel"
    >
      {/* Conversation Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-theme bg-[var(--bg-elevated)]/80">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl bg-main hover:bg-[var(--bg-elevated)] border border-theme text-secondary hover:text-primary transition-colors cursor-pointer"
              aria-label="Back to inbox"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenProfile?.(other.handle)}
            className="flex items-center gap-3 min-w-0 text-left group cursor-pointer"
          >
            <div className="w-10 h-10 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center font-bold text-sm text-primary overflow-hidden shrink-0">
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
                <span className="font-bold text-sm text-primary truncate group-hover:text-[var(--accent-primary)] transition-colors">
                  {other.displayName}
                </span>
                {other.isVerifiedCreator && (
                  <span
                    className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-sky-500/20 text-sky-400 text-[10px] font-bold"
                    title="Verified Creator"
                  >
                    ✓
                  </span>
                )}
                <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-main text-secondary border border-theme">
                  {other.rank}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-secondary truncate">
                <span>@{other.handle}</span>
                {other.watchingNowLabel && (
                  <span className="text-emerald-400 truncate">• 📺 {other.watchingNowLabel}</span>
                )}
              </div>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-400">
            <Lock className="w-3 h-3" /> Private 1:1
          </span>
          <button
            type="button"
            onClick={handleBlockOtherUser}
            disabled={actionBusy}
            title={`Block @${other.handle}`}
            className="p-2 rounded-xl bg-main border border-theme hover:bg-rose-500/20 text-secondary hover:text-rose-400 transition-colors cursor-pointer"
          >
            <Ban className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Pending Request Banner for Recipient */}
      {isRecipientOfPendingRequest && (
        <div
          className="px-4 py-3 bg-amber-500/10 border-b border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          data-testid="dm-request-safety-banner"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-primary">
              <p className="font-semibold text-amber-400">
                Message Request from @{other.handle}
              </p>
              <p className="text-secondary mt-0.5">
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
              className="px-3 py-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-xs transition-colors cursor-pointer"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={handleDeclineRequest}
              disabled={actionBusy}
              data-testid="dm-decline-request-btn"
              className="px-3 py-1.5 rounded-xl bg-main border border-theme hover:bg-[var(--bg-elevated)] text-primary font-semibold text-xs transition-colors cursor-pointer"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={handleBlockOtherUser}
              disabled={actionBusy}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 font-semibold text-xs transition-colors cursor-pointer"
            >
              Block
            </button>
          </div>
        </div>
      )}

      {/* Pending Request Notice for Initiator */}
      {isInitiatorOfPendingRequest && (
        <div className="px-4 py-2 bg-main/80 border-b border-theme flex items-center justify-between text-xs text-secondary">
          <span>
            Message request pending — @{other.handle} must accept to unlock full chat.
          </span>
          <span className="font-mono text-amber-400">
            {sentByInitiatorCount} / 3 starter messages used
          </span>
        </div>
      )}

      {errorBanner && (
        <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-300 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-300 hover:text-primary"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Message List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-main/30">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-secondary gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
            <span>Loading encrypted conversation...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="text-center py-12 px-4">
            <p className="text-sm font-semibold text-primary">
              Start a 1-on-1 Anime conversation with @{other.handle}
            </p>
            <p className="text-xs text-secondary mt-1">
              Share your favorite Tamil, Hindi, or Telugu dub recommendations!
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isOwn = msg.senderId === currentUserId;
            const reactionEntries = Object.entries(msg.reactions || {}).filter(
              ([, info]) => info.count > 0
            );
            const isLastOwnSeen =
              isOwn && msg.id === lastOwnMessageId && recipientLastReadId >= msg.id;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                data-testid={`dm-message-item-${msg.id}`}
              >
                <div
                  className={`group relative max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 border ${
                    msg.isDeleted
                      ? 'bg-main/60 border-theme text-muted italic'
                      : isOwn
                      ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                      : 'bg-[var(--bg-elevated)] border-theme text-primary'
                  }`}
                >
                  {/* Reply Preview */}
                  {msg.replyPreview && !msg.isDeleted && (
                    <div
                      className={`mb-2 px-2.5 py-1.5 rounded-xl text-xs border-l-2 ${
                        isOwn
                          ? 'bg-black/15 border-[var(--accent-on-primary)]/60 text-[var(--accent-on-primary)]/90'
                          : 'bg-surface border-[var(--accent-primary)] text-secondary'
                      }`}
                    >
                      <span className="font-bold">@{msg.replyPreview.senderHandle}: </span>
                      <span className="line-clamp-1">{msg.replyPreview.content}</span>
                    </div>
                  )}

                  {/* Message Content */}
                  {msg.content && (
                    <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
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
                      className={`mt-2 flex items-center gap-2.5 p-2 rounded-xl border cursor-pointer transition-colors ${
                        isOwn
                          ? 'bg-surface/90 text-primary border-theme hover:bg-surface'
                          : 'bg-surface border-theme hover:border-[var(--accent-primary)]/50'
                      }`}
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
                        <p className="text-xs font-bold text-primary truncate">
                          {msg.attachedAnime.title}
                        </p>
                        <p className="text-[11px] text-secondary truncate mt-0.5">
                          {msg.attachedAnime.platform} •{' '}
                          {msg.attachedAnime.languages.slice(0, 3).join(', ')}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Timestamp & Quick Action Controls */}
                  <div className="mt-1.5 flex items-center justify-between gap-3 text-[10px] opacity-80">
                    <span>
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {!msg.isDeleted && (
                      <div className="flex items-center gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveReactionMsgId(
                              activeReactionMsgId === msg.id ? null : msg.id
                            )
                          }
                          title="React"
                          className="hover:scale-110 transition-transform"
                        >
                          <Smile className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyTo(msg)}
                          title="Reply"
                          className="hover:scale-110 transition-transform"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                        {isOwn ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(msg.id)}
                            title="Unsend message"
                            className="hover:opacity-75 transition-opacity"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setReportingMsg(msg)}
                            title="Report message"
                            className="hover:text-rose-400 transition-colors"
                          >
                            <Flag className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Emoji Reaction Picker Popover */}
                  {activeReactionMsgId === msg.id && (
                    <div
                      className={`absolute z-20 -top-9 ${
                        isOwn ? 'right-0' : 'left-0'
                      } flex items-center gap-1 px-2 py-1 rounded-full bg-surface text-primary border border-theme shadow-xl`}
                    >
                      {ALLOWED_DM_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handleToggleReaction(msg.id, emoji)}
                          className="text-sm hover:scale-125 transition-transform px-1"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active Reactions Bar */}
                {reactionEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {reactionEntries.map(([emoji, info]) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleToggleReaction(msg.id, emoji)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-colors ${
                          info.reacted
                            ? 'bg-[var(--accent-primary)]/20 border-[var(--accent-primary)] text-primary'
                            : 'bg-surface border-theme text-secondary'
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
                    className="flex items-center gap-1 mt-1 text-[11px] text-secondary"
                    data-testid="dm-read-receipt"
                  >
                    {isLastOwnSeen ? (
                      <>
                        <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                        <span className="text-sky-400 font-medium">Seen</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5 text-muted" />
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

      {/* Report Modal */}
      {reportingMsg && (
        <div className="px-4 py-3 bg-surface border-t border-theme">
          {reportSuccess ? (
            <p className="text-xs text-emerald-400 font-medium">{reportSuccess}</p>
          ) : (
            <form onSubmit={handleSubmitReport} className="flex items-center gap-2">
              <span className="text-xs text-secondary font-semibold">Report message:</span>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="bg-main border border-theme rounded-lg px-2 py-1 text-xs text-primary"
              >
                <option value="harassment">Harassment</option>
                <option value="spam">Spam</option>
                <option value="spoilers">Unmarked Spoilers</option>
                <option value="piracy">Piracy Link</option>
              </select>
              <button
                type="submit"
                disabled={reportSubmitting}
                className="px-2.5 py-1 rounded-lg bg-rose-500 text-white text-xs font-bold"
              >
                Submit
              </button>
              <button
                type="button"
                onClick={() => setReportingMsg(null)}
                className="text-xs text-secondary hover:text-primary ml-auto"
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}

      {/* Reply / Attached Anime Preview Bar */}
      {(replyTo || attachedAnime) && (
        <div className="px-4 py-2 bg-[var(--bg-elevated)] border-t border-theme flex flex-wrap items-center justify-between gap-2 text-xs">
          {replyTo && (
            <div className="flex items-center gap-2 text-secondary">
              <Reply className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>
                Replying to <strong className="text-primary">@{replyTo.senderHandle}</strong>:{' '}
                {replyTo.content.slice(0, 50)}
              </span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="text-secondary hover:text-primary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {attachedAnime && (
            <div className="flex items-center gap-2 text-[var(--accent-primary)]">
              <Film className="w-3.5 h-3.5" />
              <span>Sharing: {attachedAnime.title}</span>
              <button
                type="button"
                onClick={() => setAttachedAnime(null)}
                className="text-secondary hover:text-primary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Anime Attachment Picker Popover */}
      {showAnimePicker && (
        <div className="p-3 bg-surface border-t border-theme max-h-52 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 mb-2">
            <input
              type="text"
              value={animeQuery}
              onChange={(e) => setAnimeQuery(e.target.value)}
              placeholder="Search verified anime catalog to share..."
              className="flex-1 bg-main border border-theme rounded-xl px-3 py-1.5 text-xs text-primary focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="button"
              onClick={() => setShowAnimePicker(false)}
              className="p-1 text-secondary hover:text-primary"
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
                className="flex items-center gap-2 p-1.5 rounded-xl hover:bg-main text-left transition-colors"
              >
                <img
                  src={anime.poster}
                  alt={anime.title}
                  className="w-8 h-10 object-cover rounded-md shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-primary truncate">{anime.title}</p>
                  <p className="text-[10px] text-secondary truncate">
                    {anime.languages.join(', ')}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Message Composer */}
      <form
        onSubmit={handleSend}
        className="p-3 border-t border-theme bg-surface flex items-center gap-2"
      >
        <button
          type="button"
          onClick={() => setShowAnimePicker((v) => !v)}
          title="Share verified Anime Card"
          className="min-w-[40px] min-h-[40px] p-2.5 rounded-xl bg-main border border-theme hover:bg-[var(--bg-elevated)] text-secondary hover:text-[var(--accent-primary)] transition-colors shrink-0 flex items-center justify-center cursor-pointer"
        >
          <Film className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={content}
          onChange={(e) => setContent(e.target.value)}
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
          className="flex-1 bg-main border border-theme rounded-xl px-3.5 py-2.5 text-sm text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-50"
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
          className="min-h-[40px] px-4 py-2.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-sm inline-flex items-center gap-1.5 disabled:opacity-40 transition-all shrink-0 cursor-pointer"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
};
