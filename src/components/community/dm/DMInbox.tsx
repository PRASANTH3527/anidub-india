import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  Search,
  UserPlus,
  ShieldAlert,
  Loader2,
  X,
  Lock,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { Anime } from '../../../types';
import {
  ApiDmConversation,
  fetchDmConversations,
  startDmConversationByHandle,
} from '../../../services/communityApi';
import { DMConversation } from './DMConversation';
import { DM_INBOX_POLL_INTERVAL_MS } from '../../../utils/adaptivePolling';

export interface DMInboxProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserId: string | null;
  isAuthenticated: boolean;
  onRequireAuth?: () => void;
  animeList: Anime[];
  onSelectAnime?: (anime: Anime) => void;
  onOpenProfile?: (handle: string) => void;
  initialTargetHandle?: string | null;
  onClearInitialTargetHandle?: () => void;
  onUnreadCountChange?: (totalUnread: number, pendingRequests: number) => void;
}

export const DMInbox: React.FC<DMInboxProps> = ({
  isOpen,
  onClose,
  currentUserId,
  isAuthenticated,
  onRequireAuth,
  animeList,
  onSelectAnime,
  onOpenProfile,
  initialTargetHandle,
  onClearInitialTargetHandle,
  onUnreadCountChange,
}) => {
  const [bucket, setBucket] = useState<'inbox' | 'requests'>('inbox');
  const [conversations, setConversations] = useState<ApiDmConversation[]>([]);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [totalUnreadCount, setTotalUnreadCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedConv, setSelectedConv] = useState<ApiDmConversation | null>(null);
  const [newHandleInput, setNewHandleInput] = useState('');
  const [startingDm, setStartingDm] = useState(false);
  const [showNewDmForm, setShowNewDmForm] = useState(false);

  const loadInbox = useCallback(
    async (silent = false) => {
      if (!isAuthenticated) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetchDmConversations({
          bucket,
          q: searchQuery.trim() || undefined,
        });
        setConversations(res.conversations || []);
        setPendingRequestsCount(res.pendingRequestsCount || 0);
        setTotalUnreadCount(res.totalUnreadCount || 0);
        onUnreadCountChange?.(res.totalUnreadCount || 0, res.pendingRequestsCount || 0);
        if (!silent) setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load direct messages.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [bucket, isAuthenticated, onUnreadCountChange, searchQuery]
  );

  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    void loadInbox(false);
  }, [isOpen, isAuthenticated, loadInbox]);

  // Handle opening DM directly from a user profile ("Message @handle")
  useEffect(() => {
    if (!isOpen || !initialTargetHandle || !isAuthenticated) return;
    const cleanHandle = initialTargetHandle.replace(/^@+/, '').trim();
    if (!cleanHandle) return;

    let cancelled = false;
    setStartingDm(true);
    setError(null);
    startDmConversationByHandle(cleanHandle)
      .then((res) => {
        if (cancelled) return;
        setSelectedConv(res.conversation);
        if (
          res.conversation.requestStatus === 'PENDING' &&
          !res.conversation.isInitiator
        ) {
          setBucket('requests');
        } else {
          setBucket('inbox');
        }
        onClearInitialTargetHandle?.();
        void loadInbox(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : `Could not message @${cleanHandle}.`
        );
        onClearInitialTargetHandle?.();
      })
      .finally(() => {
        if (!cancelled) setStartingDm(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialTargetHandle, isAuthenticated, loadInbox, onClearInitialTargetHandle]);

  // Visibility- and online-aware 25s polling ONLY while DM Inbox modal is mounted and open
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    const pollIfVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void loadInbox(true);
    };
    const timer = setInterval(pollIfVisible, DM_INBOX_POLL_INTERVAL_MS);
    const onVisibilityOrOnline = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void loadInbox(true);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onVisibilityOrOnline);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityOrOnline);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onVisibilityOrOnline);
      }
    };
  }, [isOpen, isAuthenticated, loadInbox]);

  const handleStartNewDm = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newHandleInput.replace(/^@+/, '').trim().toLowerCase();
    if (!clean || startingDm) return;
    setStartingDm(true);
    setError(null);
    try {
      const res = await startDmConversationByHandle(clean);
      setSelectedConv(res.conversation);
      setNewHandleInput('');
      setShowNewDmForm(false);
      void loadInbox(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start conversation.');
    } finally {
      setStartingDm(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[65] bg-[var(--bg-canvas)]/80 backdrop-blur-md flex items-center justify-center p-0 sm:p-4"
      data-testid="dm-inbox-modal"
    >
      <div className="w-full h-full sm:h-[86vh] sm:max-w-5xl bg-[var(--bg-surface)] text-[var(--text-primary)] sm:rounded-2xl border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col pb-[env(safe-area-inset-bottom,0px)] sm:pb-0">
        {/* Top Modal Bar */}
        <div className="flex items-center justify-between px-4 sm:px-5 h-14 min-h-[56px] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[16px] font-bold text-[var(--text-primary)] tracking-tight truncate">
                Messages
              </h2>
              {totalUnreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold shrink-0">
                  {totalUnreadCount}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => setShowNewDmForm((v) => !v)}
                data-testid="dm-new-message-toggle"
                aria-label="New Message"
                title="New Message"
                className={`h-11 min-h-[44px] px-3 rounded-xl border text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  showNewDmForm
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border-[var(--border-subtle)] text-[var(--text-primary)]'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                <span className="hidden sm:inline">New Message</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Direct Messages"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!isAuthenticated ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h3 className="text-[17px] font-bold text-[var(--text-primary)]">
              Sign in to access Messages
            </h3>
            <p className="text-[13px] text-[var(--text-secondary)] max-w-md mt-1 mb-5">
              Connect 1-on-1 with fellow regional anime fans, share verified dub cards, and manage your message requests safely.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequireAuth?.();
              }}
              className="h-11 min-h-[44px] px-5 rounded-xl bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary)] font-semibold text-[14px] transition-opacity cursor-pointer"
            >
              Sign In
            </button>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left Thread Sidebar */}
            <div
              className={`${
                selectedConv ? 'hidden md:flex' : 'flex'
              } w-full md:w-88 lg:w-96 border-r border-[var(--border-subtle)] flex-col bg-[var(--bg-surface)]`}
            >
              {/* New DM by @handle Form */}
              {showNewDmForm && (
                <form
                  onSubmit={handleStartNewDm}
                  className="p-3 bg-[var(--bg-canvas)]/50 border-b border-[var(--border-subtle)] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={newHandleInput}
                    onChange={(e) => setNewHandleInput(e.target.value)}
                    placeholder="Enter @handle (e.g. arjun_tamil)"
                    data-testid="dm-start-handle-input"
                    className="flex-1 h-11 min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="submit"
                    disabled={startingDm || !newHandleInput.trim()}
                    data-testid="dm-start-submit-btn"
                    className="h-11 min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-semibold text-[13px] disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {startingDm ? '...' : 'Chat'}
                  </button>
                </form>
              )}

              {/* Search Bar */}
              <div className="px-3.5 pt-3 pb-2">
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search @handle or message..."
                    className="w-full h-11 min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl pl-10 pr-9 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] absolute right-1.5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Simple 44px Underline Tabs for Inbox and Requests */}
              <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] px-3.5">
                <button
                  type="button"
                  onClick={() => setBucket('inbox')}
                  data-testid="dm-tab-inbox"
                  className={`h-11 min-h-[44px] px-3 text-[13px] font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                    bucket === 'inbox'
                      ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>Inbox</span>
                  {totalUnreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-bold leading-none">
                      {totalUnreadCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBucket('requests')}
                  data-testid="dm-tab-requests"
                  className={`h-11 min-h-[44px] px-3 text-[13px] font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                    bucket === 'requests'
                      ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>Requests</span>
                  {pendingRequestsCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-bold leading-none">
                      {pendingRequestsCount}
                    </span>
                  )}
                </button>
              </div>

              {error && (
                <div className="px-3.5 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] flex items-center justify-between gap-2">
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

              {/* Conversation Thread List */}
              <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {loading && conversations.length === 0 ? (
                  <div className="flex items-center justify-center py-12 text-[var(--text-secondary)] gap-2 text-[13px]">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                    <span>Loading threads...</span>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="p-8 text-center">
                    {bucket === 'requests' ? (
                      <>
                        <ShieldAlert className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2" />
                        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                          No message requests
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)] mt-1">
                          Messages from people you don’t follow yet appear here first for your safety.
                        </p>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2" />
                        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                          No messages yet
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)] mt-1">
                          Tap “New Message” or visit any fan’s profile to start a 1-on-1 chat.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  conversations.map((conv) => {
                    const other = conv.otherParticipant;
                    const isSelected = selectedConv?.id === conv.id;
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => setSelectedConv(conv)}
                        data-testid={`dm-thread-row-${other.handle}`}
                        className={`w-full h-[72px] min-h-[72px] px-3.5 text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--bg-elevated)] border-l-2 border-l-[var(--accent-primary)]'
                            : 'hover:bg-[var(--bg-elevated)]/60'
                        }`}
                      >
                        <div className="relative w-12 h-12 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center font-semibold text-[14px] text-[var(--text-primary)] overflow-hidden shrink-0">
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

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
                                {other.displayName}
                              </span>
                              {other.isVerifiedCreator && (
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                                  aria-label="Verified Creator"
                                />
                              )}
                            </div>
                            {conv.lastMessageAt && (
                              <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                                {new Date(conv.lastMessageAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-[13px] truncate ${
                                conv.unreadCount > 0
                                  ? 'text-[var(--text-primary)] font-medium'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              {conv.lastMessagePreview || `@${other.handle}`}
                            </p>
                            {conv.unreadCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold shrink-0">
                                {conv.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Active Conversation View */}
            <div
              className={`${
                selectedConv ? 'flex' : 'hidden md:flex'
              } flex-1 flex-col bg-[var(--bg-surface)] min-w-0`}
            >
              {selectedConv ? (
                <DMConversation
                  conversation={selectedConv}
                  currentUserId={currentUserId}
                  animeList={animeList}
                  onBack={() => setSelectedConv(null)}
                  onSelectAnime={onSelectAnime}
                  onOpenProfile={(handle) => {
                    onClose();
                    onOpenProfile?.(handle);
                  }}
                  onConversationUpdated={(patch) => {
                    setConversations((prev) =>
                      prev.map((c) => (c.id === patch.id ? { ...c, ...patch } : c))
                    );
                    setSelectedConv((prev) =>
                      prev && prev.id === patch.id ? { ...prev, ...patch } : prev
                    );
                    if (patch.requestStatus === 'ACCEPTED' && bucket === 'requests') {
                      setBucket('inbox');
                      void loadInbox(true);
                    }
                  }}
                  onConversationRemoved={(removedId) => {
                    setConversations((prev) => prev.filter((c) => c.id !== removedId));
                    setSelectedConv(null);
                    void loadInbox(true);
                  }}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] mb-3">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Select a conversation
                  </h3>
                  <p className="text-[13px] text-[var(--text-secondary)] max-w-sm mt-1">
                    Choose a thread from your Inbox or Requests, or tap “New Message” to chat with any @handle.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
