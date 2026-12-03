import React from 'react';
import {
  Reply,
  MessageSquare,
  Languages,
  Bookmark,
  Pin,
  Edit3,
  Copy,
  Flag,
  Ban,
  Trash2,
  X,
} from 'lucide-react';
import { ChatMessageItem, QUICK_REACTION_EMOJIS } from './chatTypes';

interface MessageActionsProps {
  message: ChatMessageItem;
  isSelf: boolean;
  isAdmin: boolean;
  isMobileSheetOpen: boolean;
  onCloseMobileSheet: () => void;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onOpenThread?: (msg: ChatMessageItem) => void;
  onTranslateMessage?: (msg: ChatMessageItem) => void;
  onToggleSaveMessage?: (msg: ChatMessageItem) => void;
  onTogglePinMessage?: (msg: ChatMessageItem) => void;
  onEditMessage?: (msg: ChatMessageItem) => void;
  onDeleteMessage?: (msg: ChatMessageItem) => void;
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
  onOpenThread,
  onTranslateMessage,
  onToggleSaveMessage,
  onTogglePinMessage,
  onEditMessage,
  onDeleteMessage,
  onCopyText,
  onReportUser,
  onBlockUser,
  onAdminDelete,
}) => {
  if (message.isDeleted) return null;

  const handleDelete = () => {
    if (onDeleteMessage) {
      onDeleteMessage(message);
    } else if (onAdminDelete) {
      onAdminDelete(message.id);
    }
  };

  return (
    <>
      {/* Desktop Compact Floating Hover/Focus Toolbar (Mounted ONLY on active hovered/focused message) */}
      <div
        data-testid="chat-desktop-hover-toolbar"
        className={`hidden lg:flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-md z-10 ${
          isSelf ? 'mr-1.5' : 'ml-1.5'
        }`}
      >
        {QUICK_REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onToggleReaction(message.id, emoji)}
            aria-label={`React with ${emoji}`}
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[13px] transition-transform hover:scale-110 cursor-pointer"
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
          className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Reply className="w-3.5 h-3.5" />
        </button>

        {onOpenThread && (
          <button
            type="button"
            onClick={() => onOpenThread(message)}
            data-testid="chat-thread-btn"
            aria-label="Reply in thread"
            title="Reply in thread"
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
          </button>
        )}

        {onTranslateMessage && (
          <button
            type="button"
            onClick={() => onTranslateMessage(message)}
            data-testid="chat-translate-btn"
            aria-label="Translate message"
            title="Translate"
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5" />
          </button>
        )}

        {onToggleSaveMessage && (
          <button
            type="button"
            onClick={() => onToggleSaveMessage(message)}
            data-testid="chat-save-msg-btn"
            aria-label={message.isSaved ? 'Unsave message' : 'Save message'}
            title={message.isSaved ? 'Unsave message' : 'Save message'}
            className={`w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center cursor-pointer ${
              message.isSaved
                ? 'text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
          </button>
        )}

        {isSelf && onEditMessage && (
          <button
            type="button"
            onClick={() => onEditMessage(message)}
            data-testid="chat-edit-btn"
            aria-label="Edit message"
            title="Edit message"
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onCopyText(message)}
          aria-label="Copy message text"
          title="Copy text"
          className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>

        {isAdmin && onTogglePinMessage && (
          <button
            type="button"
            onClick={() => onTogglePinMessage(message)}
            data-testid="admin-pin-chat-msg"
            aria-label={message.isPinned ? 'Unpin message' : 'Pin message'}
            title={message.isPinned ? 'Unpin message' : 'Pin message'}
            className={`w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center cursor-pointer ${
              message.isPinned
                ? 'text-amber-400'
                : 'text-[var(--text-secondary)] hover:text-amber-400'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        )}

        {!isSelf && (
          <>
            <button
              type="button"
              onClick={() => onReportUser(message)}
              data-testid="chat-report-btn"
              aria-label={`Report User ${message.user}`}
              title="Report message"
              className="w-7 h-7 rounded-full hover:bg-amber-500/10 flex items-center justify-center text-[var(--text-muted)] hover:text-amber-400 cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onBlockUser(message)}
              data-testid="chat-block-btn"
              aria-label={`Block User ${message.user}`}
              title="Block User"
              className="w-7 h-7 rounded-full hover:bg-rose-500/10 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
            >
              <Ban className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {(isSelf || isAdmin) && (onDeleteMessage || onAdminDelete) && (
          <button
            type="button"
            onClick={handleDelete}
            data-testid="admin-delete-chat-msg"
            aria-label="Delete message"
            title="Delete message"
            className="w-7 h-7 rounded-full hover:bg-rose-500/15 flex items-center justify-center text-rose-400 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Mobile Tap / Long-Press Bottom Sheet */}
      {isMobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--bg-canvas)]/70 backdrop-blur-xs lg:hidden"
          onClick={onCloseMobileSheet}
        >
          <div
            data-testid="chat-mobile-actions-sheet"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] rounded-t-2xl p-4 pb-6 space-y-3 shadow-2xl animate-in slide-in-from-bottom duration-150"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <div className="min-w-0">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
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
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-[var(--bg-elevated)] cursor-pointer"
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
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-xl hover:bg-[var(--bg-surface)] active:scale-110 transition-transform cursor-pointer"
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
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
              >
                <Reply className="w-4 h-4 text-[var(--accent-primary)]" />
                Reply
              </button>

              {onOpenThread && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenThread(message);
                    onCloseMobileSheet();
                  }}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4 text-[var(--accent-primary)]" />
                  Reply in thread
                </button>
              )}

              {onTranslateMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onTranslateMessage(message);
                    onCloseMobileSheet();
                  }}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <Languages className="w-4 h-4 text-[var(--accent-primary)]" />
                  Translate
                </button>
              )}

              {onToggleSaveMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleSaveMessage(message);
                    onCloseMobileSheet();
                  }}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <Bookmark className="w-4 h-4 text-[var(--accent-primary)]" />
                  {message.isSaved ? 'Unsave' : 'Save message'}
                </button>
              )}

              {isSelf && onEditMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onEditMessage(message);
                    onCloseMobileSheet();
                  }}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <Edit3 className="w-4 h-4 text-[var(--accent-primary)]" />
                  Edit message
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onCopyText(message);
                  onCloseMobileSheet();
                }}
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-[var(--text-secondary)]" />
                Copy text
              </button>

              {isAdmin && onTogglePinMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onTogglePinMessage(message);
                    onCloseMobileSheet();
                  }}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] text-amber-400 text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <Pin className="w-4 h-4" />
                  {message.isPinned ? 'Unpin' : 'Pin message'}
                </button>
              )}

              {!isSelf && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onReportUser(message);
                      onCloseMobileSheet();
                    }}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] text-amber-400 text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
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
                    className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] text-rose-400 text-[13px] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Ban className="w-4 h-4" />
                    Block User
                  </button>
                </>
              )}

              {(isSelf || isAdmin) && (onDeleteMessage || onAdminDelete) && (
                <button
                  type="button"
                  onClick={() => {
                    handleDelete();
                    onCloseMobileSheet();
                  }}
                  className="col-span-2 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-rose-500/15 text-rose-400 text-[13px] font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete Message
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
