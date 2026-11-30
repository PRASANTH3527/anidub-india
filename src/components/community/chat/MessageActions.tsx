import React from 'react';
import { Reply, Copy, Flag, Ban, Trash2, X } from 'lucide-react';
import { ChatMessageItem, QUICK_REACTION_EMOJIS } from './chatTypes';

interface MessageActionsProps {
  message: ChatMessageItem;
  isSelf: boolean;
  isAdmin: boolean;
  isMobileSheetOpen: boolean;
  onCloseMobileSheet: () => void;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onCopyText: (msg: ChatMessageItem) => void;
  onReportUser: (msg: ChatMessageItem) => void;
  onBlockUser: (msg: ChatMessageItem) => void;
  onAdminDelete?: (msgId: string) => void;
}

export const MessageActions: React.FC<MessageActionsProps> = ({
  message,
  isSelf,
  isAdmin,
  isMobileSheetOpen,
  onCloseMobileSheet,
  onToggleReaction,
  onReply,
  onCopyText,
  onReportUser,
  onBlockUser,
  onAdminDelete,
}) => {
  return (
    <>
      {/* Desktop Hover Action Pill (Hidden by default; shown on group-hover on desktop) */}
      <div
        className={`hidden lg:flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-md opacity-0 pointer-events-none group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity z-10 ${
          isSelf ? 'mr-1.5' : 'ml-1.5'
        }`}
      >
        {QUICK_REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onToggleReaction(message.id, emoji)}
            aria-label={`React with ${emoji}`}
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[13px] transition-transform hover:scale-110"
          >
            {emoji}
          </button>
        ))}

        <span className="w-px h-3.5 bg-[var(--border-subtle)] mx-0.5" />

        <button
          type="button"
          onClick={() => onReply(message)}
          data-testid="chat-reply-btn"
          aria-label={`Reply to ${message.user}`}
          title="Reply"
          className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <Reply className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onCopyText(message)}
          aria-label="Copy message text"
          title="Copy text"
          className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>

        {!isSelf && (
          <>
            <button
              type="button"
              onClick={() => onReportUser(message)}
              data-testid="chat-report-btn"
              aria-label={`Report User ${message.user}`}
              title="Report User"
              className="w-7 h-7 rounded-full hover:bg-amber-500/10 flex items-center justify-center text-[var(--text-muted)] hover:text-amber-400"
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onBlockUser(message)}
              data-testid="chat-block-btn"
              aria-label={`Block User ${message.user}`}
              title="Block User"
              className="w-7 h-7 rounded-full hover:bg-rose-500/10 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-400"
            >
              <Ban className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {isAdmin && onAdminDelete && (
          <button
            type="button"
            onClick={() => onAdminDelete(message.id)}
            data-testid="admin-delete-chat-msg"
            aria-label="Delete message"
            title="Admin Delete"
            className="w-7 h-7 rounded-full hover:bg-rose-500/15 flex items-center justify-center text-rose-400"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Mobile Tap / Long-Press Bottom Sheet */}
      {isMobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={onCloseMobileSheet}
        >
          <div
            data-testid="chat-mobile-actions-sheet"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] rounded-t-2xl p-4 pb-6 space-y-3 shadow-2xl animate-in slide-in-from-bottom duration-150"
          >
            <div className="flex items-center justify-between pb-1 border-b border-[var(--border-subtle)]">
              <div className="min-w-0">
                <span className="text-[12px] font-bold text-[var(--text-primary)]">
                  @{message.user}
                </span>
                <p className="text-[12px] text-[var(--text-muted)] truncate max-w-[260px]">
                  {message.text}
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseMobileSheet}
                aria-label="Close message actions"
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-[var(--bg-elevated)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Emoji Reaction Row */}
            <div className="flex items-center justify-around py-1.5 bg-[var(--bg-elevated)] rounded-xl border border-[var(--border-subtle)]">
              {QUICK_REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onToggleReaction(message.id, emoji);
                    onCloseMobileSheet();
                  }}
                  aria-label={`React with ${emoji}`}
                  className="w-11 h-11 rounded-full flex items-center justify-center text-xl hover:bg-[var(--bg-surface)] active:scale-110 transition-transform"
                >
                  {emoji}
                </button>
              ))}
            </div>

            {/* Action List */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onReply(message);
                  onCloseMobileSheet();
                }}
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5"
              >
                <Reply className="w-4 h-4 text-[var(--accent-primary)]" />
                Reply
              </button>

              <button
                type="button"
                onClick={() => {
                  onCopyText(message);
                  onCloseMobileSheet();
                }}
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5"
              >
                <Copy className="w-4 h-4 text-[var(--text-secondary)]" />
                Copy text
              </button>

              {!isSelf && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onReportUser(message);
                      onCloseMobileSheet();
                    }}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] text-amber-400 text-[13px] font-semibold flex items-center gap-2.5"
                  >
                    <Flag className="w-4 h-4" />
                    Report User
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onBlockUser(message);
                      onCloseMobileSheet();
                    }}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] text-rose-400 text-[13px] font-semibold flex items-center gap-2.5"
                  >
                    <Ban className="w-4 h-4" />
                    Block User
                  </button>
                </>
              )}

              {isAdmin && onAdminDelete && (
                <button
                  type="button"
                  onClick={() => {
                    onAdminDelete(message.id);
                    onCloseMobileSheet();
                  }}
                  className="col-span-2 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-rose-500/15 text-rose-400 text-[13px] font-bold flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete Message (Admin)
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
