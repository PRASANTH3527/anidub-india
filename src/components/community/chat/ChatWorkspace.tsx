import React from 'react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import {
  type ApiAnimeDiscussionThread,
  type ApiRoomReadSummary,
} from '../../../services/communityApi';
import { ChatHeader } from './ChatHeader';
import { MessageComposer } from './MessageComposer';
import { MessageList } from './MessageList';
import { RoomDirectory } from './RoomDirectory';
import { RoomInfoDrawer } from './RoomInfoDrawer';
import { ThreadPanel } from './ThreadPanel';
import {
  ChatConnectionState,
  ChatMessageItem,
  ChatRoomConfig,
} from './chatTypes';

interface ChatWorkspaceProps {
  activeRoom: ChatRoomConfig;
  onSelectRoom: (roomId: string) => void;
  directoryTopSlot?: React.ReactNode;
  isLoadingInitial?: boolean;
  mobileView: 'directory' | 'conversation';
  onBackToDirectory: () => void;
  hideDirectory?: boolean;
  onOpenWatchParties?: () => void;
  onOpenDirectMessages?: () => void;
  dmUnreadCount?: number;
  unreadByRoom?: Record<string, ApiRoomReadSummary>;
  latestMessageByRoom?: Record<string, ChatMessageItem | undefined>;
  externalSearchQuery?: string;
  isRoomMuted?: boolean;
  onToggleMuteRoom?: () => void;
  animeThreads?: ApiAnimeDiscussionThread[];
  onStartAnimeThread?: (anime: Anime) => void;
  savedMessages?: ChatMessageItem[];
  pinnedMessages?: ChatMessageItem[];
  hasMoreOlder?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlderMessages?: () => void;
  connectionState: ChatConnectionState;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  spoilerShieldEnabled: boolean;
  onToggleSpoilerShield: () => void;
  isRoomInfoOpen: boolean;
  onToggleRoomInfo: () => void;
  messages: ChatMessageItem[];
  currentUsername: string;
  currentUserId?: string | null;
  isSignedIn: boolean;
  isAdmin: boolean;
  revealedSpoilers: Record<string, boolean>;
  onRevealSpoiler: (msgId: string) => void;
  reactionsByMsg: Record<string, Record<string, string[]>>;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  activeThreadRoot?: ChatMessageItem | null;
  threadReplies?: ChatMessageItem[];
  threadReplyCounts?: Record<number, number>;
  onOpenThread?: (msg: ChatMessageItem) => void;
  onCloseThread?: () => void;
  onSendThreadReply?: (content: string, rootMessage: ChatMessageItem) => Promise<void> | void;
  onTranslateMessage?: (msg: ChatMessageItem) => void;
  onToggleSaveMessage?: (msg: ChatMessageItem) => void;
  onTogglePinMessage?: (msg: ChatMessageItem) => void;
  onEditMessage?: (msg: ChatMessageItem) => void;
  onDeleteMessage?: (msg: ChatMessageItem) => void;
  onCopyText: (msg: ChatMessageItem) => void;
  onReportUser: (msg: ChatMessageItem) => void;
  onBlockUser: (msg: ChatMessageItem) => void;
  blockedUsers?: string[];
  onUnblockUser?: (handle: string) => void;
  onAdminDelete?: (msgId: string) => void;
  onRetrySend?: (msg: ChatMessageItem) => void;
  onSelectStarterTopic: (topic: string) => void;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSubmitMessage: (e: React.FormEvent) => void;
  replyToMessage: ChatMessageItem | null;
  onCancelReply: () => void;
  editingMessage?: ChatMessageItem | null;
  onCancelEdit?: () => void;
  composerAttachment: ChatAnimeAttachment | null;
  onClearAttachment: () => void;
  onSelectAttachment: (att: ChatAnimeAttachment) => void;
  isAnimePickerOpen: boolean;
  onToggleAnimePicker: () => void;
  animePickerQuery: string;
  onAnimePickerQueryChange: (q: string) => void;
  isComposerSpoiler: boolean;
  onToggleComposerSpoiler: () => void;
  spoilerAnimeId?: string;
  onSpoilerAnimeIdChange?: (animeId: string) => void;
  spoilerSeason?: string;
  onSpoilerSeasonChange?: (season: string) => void;
  spoilerEpisode?: string;
  onSpoilerEpisodeChange?: (episode: string) => void;
  isEmojiStripOpen: boolean;
  onToggleEmojiStrip: () => void;
  onInsertEmoji: (emoji: string) => void;
  chatError: string | null;
  onDismissError: () => void;
  onSignInClick?: () => void;
  onOpenUserProfile?: (username: string) => void;
  onSelectAnime?: (anime: Anime) => void;
  animeCatalog: Anime[];
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  activeRoom,
  onSelectRoom,
  directoryTopSlot,
  isLoadingInitial = false,
  mobileView,
  onBackToDirectory,
  hideDirectory = false,
  onOpenWatchParties,
  onOpenDirectMessages,
  dmUnreadCount = 0,
  unreadByRoom,
  latestMessageByRoom,
  externalSearchQuery,
  isRoomMuted,
  onToggleMuteRoom,
  animeThreads,
  onStartAnimeThread,
  savedMessages = [],
  pinnedMessages = [],
  hasMoreOlder,
  isLoadingOlder,
  onLoadOlderMessages,
  connectionState,
  isSearchOpen,
  onToggleSearch,
  searchQuery,
  onSearchQueryChange,
  spoilerShieldEnabled,
  onToggleSpoilerShield,
  isRoomInfoOpen,
  onToggleRoomInfo,
  messages,
  currentUsername,
  currentUserId,
  isSignedIn,
  isAdmin,
  revealedSpoilers,
  onRevealSpoiler,
  reactionsByMsg,
  onToggleReaction,
  onReply,
  activeThreadRoot,
  threadReplies = [],
  threadReplyCounts,
  onOpenThread,
  onCloseThread,
  onSendThreadReply,
  onTranslateMessage,
  onToggleSaveMessage,
  onTogglePinMessage,
  onEditMessage,
  onDeleteMessage,
  onCopyText,
  onReportUser,
  onBlockUser,
  blockedUsers,
  onUnblockUser,
  onAdminDelete,
  onRetrySend,
  onSelectStarterTopic,
  inputValue,
  onInputChange,
  onSubmitMessage,
  replyToMessage,
  onCancelReply,
  editingMessage,
  onCancelEdit,
  composerAttachment,
  onClearAttachment,
  onSelectAttachment,
  isAnimePickerOpen,
  onToggleAnimePicker,
  animePickerQuery,
  onAnimePickerQueryChange,
  isComposerSpoiler,
  onToggleComposerSpoiler,
  spoilerAnimeId,
  onSpoilerAnimeIdChange,
  spoilerSeason,
  onSpoilerSeasonChange,
  spoilerEpisode,
  onSpoilerEpisodeChange,
  isEmojiStripOpen,
  onToggleEmojiStrip,
  onInsertEmoji,
  chatError,
  onDismissError,
  onSignInClick,
  onOpenUserProfile,
  onSelectAnime,
  animeCatalog,
  inputRef,
}) => {
  return (
    <div
      data-testid="chat-workspace"
      className="relative w-full h-full flex bg-[var(--bg-surface)] lg:rounded-2xl lg:border lg:border-[var(--border-subtle)] overflow-hidden"
    >
      {/* Left Column: Room Directory (hidden in standalone Dub Radar tab) */}
      {!hideDirectory && (
        <RoomDirectory
          activeRoomId={activeRoom.id}
          onSelectRoom={onSelectRoom}
          topSlot={directoryTopSlot}
          onOpenWatchParties={onOpenWatchParties}
          onOpenDirectMessages={onOpenDirectMessages}
          dmUnreadCount={dmUnreadCount}
          unreadByRoom={unreadByRoom}
          latestMessageByRoom={latestMessageByRoom}
          externalSearchQuery={externalSearchQuery}
          animeThreads={animeThreads}
          animeCatalog={animeCatalog}
          onStartAnimeThread={onStartAnimeThread}
          savedMessagesCount={savedMessages.length}
          savedMessages={savedMessages}
          onUnsaveMessage={onToggleSaveMessage}
          onOpenSavedMessages={() => {
            if (!isRoomInfoOpen) onToggleRoomInfo();
          }}
          className={`${
            mobileView === 'directory' ? 'flex w-full' : 'hidden'
          } lg:flex lg:w-[272px] xl:w-[292px] lg:shrink-0 lg:border-r lg:border-[var(--border-subtle)] h-full`}
        />
      )}

      {/* Center Column: Active Conversation Canvas */}
      <div
        data-testid="chat-conversation-column"
        className={`${
          hideDirectory || mobileView === 'conversation' ? 'flex w-full' : 'hidden'
        } lg:flex flex-1 min-w-0 lg:min-w-[360px] h-full flex-col bg-[var(--bg-surface)]`}
      >
        <ChatHeader
          room={activeRoom}
          connectionState={connectionState}
          isSearchOpen={isSearchOpen}
          onToggleSearch={onToggleSearch}
          searchQuery={searchQuery}
          onSearchQueryChange={onSearchQueryChange}
          spoilerShieldEnabled={spoilerShieldEnabled}
          onToggleSpoilerShield={onToggleSpoilerShield}
          isRoomInfoOpen={isRoomInfoOpen}
          onToggleRoomInfo={onToggleRoomInfo}
          onBackToDirectory={hideDirectory ? undefined : onBackToDirectory}
          isRoomMuted={isRoomMuted}
          onToggleMuteRoom={onToggleMuteRoom}
          pinnedCount={pinnedMessages.length}
          onTogglePinnedBanner={onToggleRoomInfo}
          onOpenSavedMessages={onToggleRoomInfo}
          savedCount={savedMessages.length}
        />

        <MessageList
          room={activeRoom}
          messages={messages}
          isLoadingInitial={isLoadingInitial}
          pinnedMessages={pinnedMessages}
          onOpenPinnedDrawer={() => {
            if (!isRoomInfoOpen) onToggleRoomInfo();
          }}
          hasMoreOlder={hasMoreOlder}
          isLoadingOlder={isLoadingOlder}
          onLoadOlderMessages={onLoadOlderMessages}
          searchQuery={searchQuery}
          currentUsername={currentUsername}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          spoilerShieldEnabled={spoilerShieldEnabled}
          revealedSpoilers={revealedSpoilers}
          onRevealSpoiler={onRevealSpoiler}
          reactionsByMsg={reactionsByMsg}
          onToggleReaction={onToggleReaction}
          onReply={onReply}
          onOpenThread={onOpenThread}
          threadReplyCounts={threadReplyCounts}
          onTranslateMessage={onTranslateMessage}
          onToggleSaveMessage={onToggleSaveMessage}
          onTogglePinMessage={onTogglePinMessage}
          onEditMessage={onEditMessage}
          onDeleteMessage={onDeleteMessage}
          onCopyText={onCopyText}
          onReportUser={onReportUser}
          onBlockUser={onBlockUser}
          onAdminDelete={onAdminDelete}
          onRetrySend={onRetrySend}
          onSelectStarterTopic={onSelectStarterTopic}
          onOpenUserProfile={onOpenUserProfile}
          onSelectAnime={onSelectAnime}
          animeCatalog={animeCatalog}
        />

        <MessageComposer
          room={activeRoom}
          isSignedIn={isSignedIn}
          isAdmin={isAdmin}
          inputValue={inputValue}
          onInputChange={onInputChange}
          onSubmit={onSubmitMessage}
          replyToMessage={replyToMessage}
          onCancelReply={onCancelReply}
          editingMessage={editingMessage}
          onCancelEdit={onCancelEdit}
          composerAttachment={composerAttachment}
          onClearAttachment={onClearAttachment}
          onSelectAttachment={onSelectAttachment}
          isAnimePickerOpen={isAnimePickerOpen}
          onToggleAnimePicker={onToggleAnimePicker}
          animePickerQuery={animePickerQuery}
          onAnimePickerQueryChange={onAnimePickerQueryChange}
          isComposerSpoiler={isComposerSpoiler}
          onToggleComposerSpoiler={onToggleComposerSpoiler}
          spoilerAnimeId={spoilerAnimeId}
          onSpoilerAnimeIdChange={onSpoilerAnimeIdChange}
          spoilerSeason={spoilerSeason}
          onSpoilerSeasonChange={onSpoilerSeasonChange}
          spoilerEpisode={spoilerEpisode}
          onSpoilerEpisodeChange={onSpoilerEpisodeChange}
          isEmojiStripOpen={isEmojiStripOpen}
          onToggleEmojiStrip={onToggleEmojiStrip}
          onInsertEmoji={onInsertEmoji}
          chatError={chatError}
          onDismissError={onDismissError}
          onSignInClick={onSignInClick}
          animeCatalog={animeCatalog}
          inputRef={inputRef}
        />
      </div>

      {/* Right Column: Optional 280px Room Info Drawer */}
      <RoomInfoDrawer
        room={activeRoom}
        isOpen={isRoomInfoOpen}
        onClose={onToggleRoomInfo}
        messages={messages}
        pinnedMessages={pinnedMessages}
        savedMessages={savedMessages}
        onTogglePinMessage={onTogglePinMessage}
        onToggleSaveMessage={onToggleSaveMessage}
        isRoomMuted={isRoomMuted}
        onToggleMuteRoom={onToggleMuteRoom}
        blockedUsers={blockedUsers}
        onUnblockUser={onUnblockUser}
        isAdmin={isAdmin}
        animeCatalog={animeCatalog}
        onSelectAnime={onSelectAnime}
      />

      {/* Slide-Over Thread Discussion Panel */}
      {activeThreadRoot && onCloseThread && onSendThreadReply && (
        <ThreadPanel
          rootMessage={activeThreadRoot}
          replies={threadReplies}
          isAuthenticated={isSignedIn}
          onClose={onCloseThread}
          onSendThreadReply={onSendThreadReply}
          onOpenUserProfile={onOpenUserProfile}
          onOpenAuth={onSignInClick}
        />
      )}
    </div>
  );
};
