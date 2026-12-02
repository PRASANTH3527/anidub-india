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
} from 'lucide-react';
import { Anime } from '../../../types';
import {
  ApiDmConversation,
  fetchDmConversations,
  startDmConversationByHandle,
} from '../../../services/communityApi';
import { DMConversation } from './DMConversation';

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

  // Visibility-aware 5s polling while DM Inbox modal is open
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadInbox(true);
    }, 5000);
    return () => clearInterval(timer);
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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-0 sm:p-4"
      data-testid="dm-inbox-modal"
    >
      <div className="w-full h-full sm:h-[86vh] sm:max-w-5xl bg-surface text-primary sm:rounded-3xl border border-theme shadow-2xl overflow-hidden flex flex-col">
        {/* Top Modal Bar */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-theme bg-[var(--bg-elevated)]/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[var(--accent-primary)] flex items-center justify-center text-[var(--accent-on-primary)] font-black">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-primary tracking-tight">
                  Direct Messages
                </h2>
                {totalUnreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-black">
                    {totalUnreadCount} unread
                  </span>
                )}
              </div>
              <p className="text-xs text-secondary">
                1-to-1 Anime DMs • Message Requests & Safety Protection
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => setShowNewDmForm((v) => !v)}
                data-testid="dm-new-message-toggle"
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-main hover:bg-[var(--bg-elevated)] border border-theme text-xs font-semibold text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>New Message</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Direct Messages"
              className="min-w-[38px] min-h-[38px] p-2 rounded-xl bg-main hover:bg-[var(--bg-elevated)] border border-theme text-secondary hover:text-primary transition-colors flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!isAuthenticated ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Lock className="w-10 h-10 text-[var(--accent-primary)] mb-3" />
            <h3 className="text-lg font-bold text-primary">
              Sign in to access Private Direct Messages
            </h3>
            <p className="text-sm text-secondary max-w-md mt-1 mb-5">
              Connect 1-on-1 with fellow regional anime fans, share verified dub cards, and manage your message requests safely.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequireAuth?.();
              }}
              className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-sm transition-colors cursor-pointer"
            >
              Sign In to Continue
            </button>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left Thread Sidebar */}
            <div
              className={`${
                selectedConv ? 'hidden md:flex' : 'flex'
              } w-full md:w-88 lg:w-96 border-r border-theme flex-col bg-surface`}
            >
              {/* New DM by @handle Form */}
              {showNewDmForm && (
                <form
                  onSubmit={handleStartNewDm}
                  className="p-3 bg-main/60 border-b border-theme flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={newHandleInput}
                    onChange={(e) => setNewHandleInput(e.target.value)}
                    placeholder="Enter @handle (e.g. arjun_tamil)"
                    data-testid="dm-start-handle-input"
                    className="flex-1 bg-main border border-theme rounded-xl px-3 py-2 text-xs text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="submit"
                    disabled={startingDm || !newHandleInput.trim()}
                    data-testid="dm-start-submit-btn"
                    className="px-3 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {startingDm ? '...' : 'Chat'}
                  </button>
                </form>
              )}

              {/* Primary Inbox vs Requests Bucket Tabs */}
              <div className="p-3 border-b border-theme space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-main border border-theme">
                  <button
                    type="button"
                    onClick={() => setBucket('inbox')}
                    data-testid="dm-tab-inbox"
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      bucket === 'inbox'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <span>Primary Inbox</span>
                    {totalUnreadCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                          bucket === 'inbox'
                            ? 'bg-surface text-primary'
                            : 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                        }`}
                      >
                        {totalUnreadCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBucket('requests')}
                    data-testid="dm-tab-requests"
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      bucket === 'requests'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <span>Requests</span>
                    {pendingRequestsCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                          bucket === 'requests'
                            ? 'bg-surface text-primary'
                            : 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                        }`}
                      >
                        {pendingRequestsCount}
                      </span>
                    )}
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search @handle or message..."
                    className="w-full bg-main border border-theme rounded-xl pl-8 pr-3 py-2 text-xs text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
              </div>

              {error && (
                <div className="px-3 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-300 flex items-center justify-between">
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

              {/* Conversation Thread List */}
              <div className="flex-1 overflow-y-auto divide-y divide-theme/60">
                {loading && conversations.length === 0 ? (
                  <div className="flex items-center justify-center py-12 text-secondary gap-2 text-xs">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                    <span>Loading threads...</span>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="p-8 text-center">
                    {bucket === 'requests' ? (
                      <>
                        <ShieldAlert className="w-8 h-8 text-muted mx-auto mb-2" />
                        <p className="text-sm font-semibold text-primary">
                          No pending Message Requests
                        </p>
                        <p className="text-xs text-secondary mt-1">
                          Messages from people you don’t follow yet appear here first for your safety.
                        </p>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-8 h-8 text-muted mx-auto mb-2" />
                        <p className="text-sm font-semibold text-primary">
                          Your Primary Inbox is empty
                        </p>
                        <p className="text-xs text-secondary mt-1">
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
                        className={`w-full p-3.5 text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--accent-primary)]/12 border-l-2 border-l-[var(--accent-primary)]'
                            : 'hover:bg-main/60'
                        }`}
                      >
                        <div className="relative w-11 h-11 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/40 flex items-center justify-center font-bold text-sm text-primary overflow-hidden shrink-0">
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
                              <span className="font-bold text-sm text-primary truncate">
                                {other.displayName}
                              </span>
                              {other.isVerifiedCreator && (
                                <span className="text-sky-400 text-xs font-bold">✓</span>
                              )}
                            </div>
                            {conv.lastMessageAt && (
                              <span className="text-[10px] text-muted shrink-0">
                                {new Date(conv.lastMessageAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                conv.unreadCount > 0
                                  ? 'text-primary font-semibold'
                                  : 'text-secondary'
                              }`}
                            >
                              {conv.lastMessagePreview || `@${other.handle}`}
                            </p>
                            {conv.unreadCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-black shrink-0">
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
              } flex-1 flex-col bg-surface min-w-0`}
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
                  <div className="w-14 h-14 rounded-3xl bg-main border border-theme flex items-center justify-center text-[var(--accent-primary)] mb-3">
                    <MessageSquare className="w-7 h-7" />
                  </div>
                  <h3 className="text-base font-bold text-primary">
                    Select a conversation
                  </h3>
                  <p className="text-xs text-secondary max-w-sm mt-1">
                    Choose a thread from your Primary Inbox or Message Requests, or click “New Message” to chat with any @handle.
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
