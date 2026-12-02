import React, { useState } from 'react';
import { MessageSquare, Send, X, CornerDownRight } from 'lucide-react';
import { ChatMessageItem, getInitials } from './chatTypes';

interface ThreadPanelProps {
  rootMessage: ChatMessageItem | null;
  replies: ChatMessageItem[];
  isAuthenticated: boolean;
  onClose: () => void;
  onSendThreadReply: (content: string, rootMessage: ChatMessageItem) => Promise<void> | void;
  onOpenUserProfile?: (username: string) => void;
  onOpenAuth?: () => void;
}

export const ThreadPanel: React.FC<ThreadPanelProps> = ({
  rootMessage,
  replies,
  isAuthenticated,
  onClose,
  onSendThreadReply,
  onOpenUserProfile,
  onOpenAuth,
}) => {
  const [replyText, setReplyText] = useState('');
  const [isSending, setIsSending] = useState(false);

  if (!rootMessage) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || isSending) return;
    setIsSending(true);
    try {
      await onSendThreadReply(trimmed, rootMessage);
      setReplyText('');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <aside
      data-testid="chat-thread-panel"
      aria-label="Thread discussion panel"
      className="fixed inset-y-0 right-0 z-50 w-full max-w-[360px] bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col animate-in slide-in-from-right duration-150"
    >
      {/* Header */}
      <div className="h-14 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
              Thread
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {replies.length} {replies.length === 1 ? 'reply' : 'replies'} to @{rootMessage.user}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread panel"
          className="w-8 h-8 rounded-full bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Root Message + Replies Scroll Area */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {/* Root Message Card */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 mb-1">
            <button
              type="button"
              onClick={() => onOpenUserProfile?.(rootMessage.user)}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--accent-primary)] hover:underline"
            >
              <span className="w-6 h-6 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[10px]">
                {getInitials(rootMessage.user)}
              </span>
              <span>@{rootMessage.user}</span>
            </button>
            <time className="text-[10.5px] text-[var(--text-muted)]">
              {rootMessage.timestamp}
            </time>
          </div>
          <p className="text-[13.5px] text-[var(--text-primary)] whitespace-pre-wrap break-words">
            {rootMessage.text}
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] px-1">
          <CornerDownRight className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>Thread Replies ({replies.length})</span>
        </div>

        {replies.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-[var(--text-muted)]">
            No thread replies yet. Start the discussion below!
          </div>
        ) : (
          <div className="space-y-2.5">
            {replies.map((reply) => (
              <div
                key={reply.id}
                data-testid="chat-thread-reply-item"
                className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)]"
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile?.(reply.user)}
                    className="text-[12px] font-bold text-[var(--accent-primary)] hover:underline truncate"
                  >
                    @{reply.user}
                  </button>
                  <time className="text-[10px] text-[var(--text-muted)]">
                    {reply.timestamp}
                  </time>
                </div>
                <p className="text-[13px] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                  {reply.text}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer Composer */}
      <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        {!isAuthenticated ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full min-h-[44px] py-2.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[14px] font-bold transition-colors cursor-pointer"
          >
            Sign in to reply in thread
          </button>
        ) : (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              type="text"
              data-testid="chat-thread-input"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={`Reply to @${rootMessage.user}…`}
              maxLength={800}
              className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="submit"
              data-testid="chat-thread-send-btn"
              disabled={!replyText.trim() || isSending}
              aria-label="Send thread reply"
              className="w-11 h-11 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-on-primary)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
    </aside>
  );
};
