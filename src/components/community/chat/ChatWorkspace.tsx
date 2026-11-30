import React from 'react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { ChatHeader } from './ChatHeader';
import { MessageComposer } from './MessageComposer';
import { MessageList } from './MessageList';
import { RoomDirectory } from './RoomDirectory';
import { RoomInfoDrawer } from './RoomInfoDrawer';
import {
  ChatConnectionState,
  ChatMessageItem,
  ChatRoomConfig,
} from './chatTypes';

interface ChatWorkspaceProps {
  activeRoom: ChatRoomConfig;
  onSelectRoom: (roomId: string) => void;
  mobileView: 'directory' | 'conversation';
  onBackToDirectory: () => void;
  onOpenWatchParties?: () => void;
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
  isSignedIn: boolean;
  isAdmin: boolean;
  revealedSpoilers: Record<string, boolean>;
  onRevealSpoiler: (msgId: string) => void;
  reactionsByMsg: Record<string, Record<string, string[]>>;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onCopyText: (msg: ChatMessageItem) => void;
  onReportUser: (msg: ChatMessageItem) => void;
  onBlockUser: (msg: ChatMessageItem) => void;
  onAdminDelete?: (msgId: string) => void;
  onRetrySend?: (msg: ChatMessageItem) => void;
  onSelectStarterTopic: (topic: string) => void;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSubmitMessage: (e: React.FormEvent) => void;
  replyToMessage: ChatMessageItem | null;
  onCancelReply: () => void;
  composerAttachment: ChatAnimeAttachment | null;
  onClearAttachment: () => void;
  onSelectAttachment: (att: ChatAnimeAttachment) => void;
  isAnimePickerOpen: boolean;
  onToggleAnimePicker: () => void;
  animePickerQuery: string;
  onAnimePickerQueryChange: (q: string) => void;
  isComposerSpoiler: boolean;
  onToggleComposerSpoiler: () => void;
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
  mobileView,
  onBackToDirectory,
  onOpenWatchParties,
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
  isSignedIn,
  isAdmin,
  revealedSpoilers,
  onRevealSpoiler,
  reactionsByMsg,
  onToggleReaction,
  onReply,
  onCopyText,
  onReportUser,
  onBlockUser,
  onAdminDelete,
  onRetrySend,
  onSelectStarterTopic,
  inputValue,
  onInputChange,
  onSubmitMessage,
  replyToMessage,
  onCancelReply,
  composerAttachment,
  onClearAttachment,
  onSelectAttachment,
  isAnimePickerOpen,
  onToggleAnimePicker,
  animePickerQuery,
  onAnimePickerQueryChange,
  isComposerSpoiler,
  onToggleComposerSpoiler,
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
      className="w-full h-full flex bg-[var(--bg-surface)] lg:rounded-2xl lg:border lg:border-[var(--border-subtle)] overflow-hidden"
    >
      {/* Left Column: Room Directory
          - Mobile (< lg): Shown when mobileView === 'directory'
          - Desktop (lg+): Always visible fixed 248px left column */}
      <RoomDirectory
        activeRoomId={activeRoom.id}
        onSelectRoom={onSelectRoom}
        onOpenWatchParties={onOpenWatchParties}
        className={`${
          mobileView === 'directory' ? 'flex w-full' : 'hidden'
        } lg:flex lg:w-[248px] lg:shrink-0 lg:border-r lg:border-[var(--border-subtle)] h-full`}
      />

      {/* Center Column: Active Conversation Canvas
          - Mobile (< lg): Shown full-screen when mobileView === 'conversation'
          - Desktop (lg+): Always visible flex-1 center column */}
      <div
        data-testid="chat-conversation-column"
        className={`${
          mobileView === 'conversation' ? 'flex w-full' : 'hidden'
        } lg:flex flex-1 min-w-0 h-full flex-col bg-[var(--bg-surface)]`}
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
          onBackToDirectory={onBackToDirectory}
        />

        <MessageList
          room={activeRoom}
          messages={messages}
          searchQuery={searchQuery}
          currentUsername={currentUsername}
          isAdmin={isAdmin}
          spoilerShieldEnabled={spoilerShieldEnabled}
          revealedSpoilers={revealedSpoilers}
          onRevealSpoiler={onRevealSpoiler}
          reactionsByMsg={reactionsByMsg}
          onToggleReaction={onToggleReaction}
          onReply={onReply}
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
          composerAttachment={composerAttachment}
          onClearAttachment={onClearAttachment}
          onSelectAttachment={onSelectAttachment}
          isAnimePickerOpen={isAnimePickerOpen}
          onToggleAnimePicker={onToggleAnimePicker}
          animePickerQuery={animePickerQuery}
          onAnimePickerQueryChange={onAnimePickerQueryChange}
          isComposerSpoiler={isComposerSpoiler}
          onToggleComposerSpoiler={onToggleComposerSpoiler}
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

      {/* Right Column: Optional 280px Room Info Drawer (Hidden by default, toggled via ⓘ) */}
      <RoomInfoDrawer
        room={activeRoom}
        isOpen={isRoomInfoOpen}
        onClose={onToggleRoomInfo}
        messages={messages}
        animeCatalog={animeCatalog}
        onSelectAnime={onSelectAnime}
      />
    </div>
  );
};
