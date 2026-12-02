import React, { useState, useMemo, useEffect } from 'react';
import {
  Hash,
  ShieldCheck,
  MessageSquare,
  Flame,
  Sparkles,
  Swords,
  ArrowBigUp,
  Radio,
  Crown,
  Clock,
  ChevronRight,
  Plus,
  MessageCircle,
  Share2,
  EyeOff,
  Eye,
  Trophy,
  CheckCircle2,
  Mic,
  Quote,
  Play,
  Pause,
  ExternalLink,
  Users,
  X,
  Edit3,
  Film,
  Send,
  RotateCcw,
  Power,
  Lock,
  Bookmark,
  Bell,
  Mail,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LiveChat } from './LiveChat';
import { useUser, useClerk } from '../lib/clerk';
import {
  CommunityProfile,
  FeedPost,
  FeedPostCategory,
  DubIntelStatus,
  ArenaPoll,
  DreamCastCard,
  IconicDialogueCard,
  DubRequestItem,
  WatchPartyRoom,
  SquadId,
  RankTier,
  REGIONAL_SQUADS_LIST,
  getOwnCommunityProfile,
  saveOwnCommunityProfile,
} from '../utils/communityHubData';
import { SocialProfilePage } from './community/social/SocialProfilePage';
import { DiscoverPeopleView } from './community/social/DiscoverPeopleView';
import {
  EditSocialProfileModal,
  type CatalogAnimeChoice,
} from './community/social/EditSocialProfileModal';
import { DMInbox } from './community/dm/DMInbox';
import { ActivityCenter } from './community/notifications/ActivityCenter';
import { AnimePosterThumb } from './community/AnimePosterThumb';
import { isAuthorizedClerkAdmin } from '../utils/auth';
import {
  CommunityApiError,
  awardBestPickComment,
  createAdminCommunityPoll,
  createCommunityDialogue,
  createCommunityPost,
  createDubRequest,
  createPostComment,
  createWatchParty,
  fetchChatMessages,
  fetchCommunityDialogues,
  fetchCommunityPolls,
  fetchCommunityPosts,
  fetchCommunityPulse,
  fetchDubRequests,
  fetchMyProfile,
  fetchPostComments,
  fetchSquadLeaderboard,
  fetchWatchParties,
  mapApiCommentToFeedComment,
  mapApiDubRequestToItem,
  mapApiPostToFeedPost,
  mapApiProfileToCommunityProfile,
  mapCategoryToPostType,
  saveCommunityPost,
  sendChatMessage,
  syncWatchParty,
  toggleCommunityPostReaction,
  toggleCommunityPostVote,
  toggleDialogueUpvote,
  toggleDubRequestUpvote,
  unsaveCommunityPost,
  updateAdminIntelStatus,
  updateMyProfile,
  voteCommunityPoll,
  type ApiDialoguePayload,
  type ApiPollPayload,
  type ApiPulseTopCreator,
  type ApiWatchPartyPayload,
  type CommunityFeedMode,
  fetchDmConversations,
  fetchSocialNotifications,
} from '../services/communityApi';

export type CommunityHubTab = 'pulse' | 'feed' | 'arena' | 'requests' | 'rooms';

export interface CommunityChatViewProps {
  user?: { id?: string; name: string; email: string; avatar?: string; isAdmin?: boolean } | null;
  catalogList?: any[];
  onOpenAuth?: () => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
  onNavigateToCatalog?: () => void;
  onSelectAnime?: (anime: any) => void;
  initialProfileHandle?: string | null;
  initialHubTab?: CommunityHubTab;
}

export const CHAT_ROOMS = [
  {
    id: 'Global',
    key: 'community:rooms.general',
    fallback: 'General',
    shortBadge: 'IN',
    roleLabel: 'Anime Fan',
    description: 'All Indian anime dubs, daily watch parties & chatter',
  },
  {
    id: 'Tamil',
    key: 'community:rooms.tamil',
    fallback: 'Tamil Dubs',
    shortBadge: 'த',
    roleLabel: 'Tamil Dub Fan',
    description: 'Tamil dub releases, voice actors & Crunchyroll/OTT drops',
  },
  {
    id: 'Hindi',
    key: 'community:rooms.hindi',
    fallback: 'Hindi Dubs',
    shortBadge: 'हि',
    roleLabel: 'Hindi Dub Fan',
    description: 'Hindi dub releases, voice actors & OTT simulcasts',
  },
  {
    id: 'Telugu',
    key: 'community:rooms.telugu',
    fallback: 'Telugu Dubs',
    shortBadge: 'తె',
    roleLabel: 'Telugu Dub Fan',
    description: 'Telugu dub releases, voice actors & regional updates',
  },
  {
    id: 'Malayalam',
    key: 'community:rooms.malayalam',
    fallback: 'Malayalam',
    shortBadge: 'മ',
    roleLabel: 'Malayalam Dub Fan',
    description: 'Malayalam anime dub releases, news & community picks',
  },
  {
    id: 'Requests',
    key: 'community:rooms.requests',
    fallback: 'Dub Requests',
    shortBadge: 'REQ',
    roleLabel: 'Dub Requester',
    description: 'Request & vote on the next anime that deserves an Indian dub',
  },
] as const;

const HUB_NAV_TABS: { id: CommunityHubTab; label: string; badge?: string }[] = [
  { id: 'pulse', label: 'Pulse' },
  { id: 'feed', label: 'Feed' },
  { id: 'arena', label: 'Arena' },
  { id: 'requests', label: 'Requests' },
  { id: 'rooms', label: 'Rooms', badge: 'LIVE' },
];

const FEED_MODE_TABS: { id: CommunityFeedMode; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'following', label: 'Following' },
  { id: 'trending', label: 'Trending' },
  { id: 'dub_updates', label: 'Dub Updates' },
];

const FEED_FILTERS: { id: 'All' | FeedPostCategory; label: string }[] = [
  { id: 'All', label: 'All' },
  { id: 'Hot Takes', label: 'Hot Takes' },
  { id: 'Dub Intel', label: 'Dub Intel' },
  { id: 'Tier Lists', label: 'Tier Lists' },
  { id: 'Recommend Me', label: 'Recommend Me' },
];

const REQUEST_LANG_FILTERS = ['All', 'Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Bengali'] as const;

function getRankBadgeColors(rank: RankTier) {
  switch (rank) {
    case 'Dub Legend':
      return {
        ring: 'ring-amber-400',
        storyRing: 'from-amber-400 via-orange-500 to-rose-500',
        bg: 'bg-amber-500/12',
        text: 'text-amber-500',
        border: 'border-amber-500/30',
      };
    case 'Hashira':
      return {
        ring: 'ring-[var(--accent-primary)]',
        storyRing: 'from-violet-500 via-fuchsia-500 to-pink-500',
        bg: 'bg-[var(--accent-primary)]/12',
        text: 'text-[var(--accent-primary)]',
        border: 'border-[var(--accent-primary)]/30',
      };
    case 'Jonin':
      return {
        ring: 'ring-sky-400',
        storyRing: 'from-cyan-400 via-sky-500 to-indigo-500',
        bg: 'bg-sky-500/12',
        text: 'text-sky-500',
        border: 'border-sky-500/30',
      };
    default:
      return {
        ring: 'ring-emerald-400',
        storyRing: 'from-emerald-400 via-teal-500 to-cyan-500',
        bg: 'bg-emerald-500/12',
        text: 'text-emerald-500',
        border: 'border-emerald-500/30',
      };
  }
}

export const CommunityChatView: React.FC<CommunityChatViewProps> = ({
  user: userProp,
  catalogList = [],
  onOpenAuth: onOpenAuthProp,
  onShowToast,
  onSelectAnime,
  initialProfileHandle = null,
  initialHubTab = 'pulse',
}) => {
  const { t } = useTranslation(['community']);
  const { isSignedIn, user: clerkUser } = useUser();
  const { openSignIn } = useClerk();

  const user = useMemo(() => {
    if (userProp !== undefined) return userProp;
    if (isSignedIn && clerkUser) {
      const email = clerkUser.primaryEmailAddress?.emailAddress || '';
      return {
        id: clerkUser.id,
        name: clerkUser.fullName || clerkUser.username || email.split('@')[0] || 'AnimeFan_IN',
        email,
        avatar: clerkUser.imageUrl,
        isAdmin: isAuthorizedClerkAdmin(clerkUser),
      };
    }
    return null;
  }, [userProp, isSignedIn, clerkUser]);

  const onOpenAuth = onOpenAuthProp || (() => openSignIn?.());

  const initialUrlRoom = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room')?.trim();
      return roomParam || null;
    } catch {
      return null;
    }
  }, []);

  // Core Hub Navigation State
  const [activeHubTab, setActiveHubTab] = useState<CommunityHubTab>(
    initialUrlRoom ? 'rooms' : initialHubTab
  );
  const [roomsMode, setRoomsMode] = useState<'chat' | 'watchparty'>('chat');
  const [selectedRoom, setSelectedRoom] = useState<string>(initialUrlRoom || 'Global');
  const [isMobileRoomConversationOpen, setIsMobileRoomConversationOpen] = useState<boolean>(
    Boolean(initialUrlRoom)
  );

  // Own Profile & Public @handle Modal State
  const [ownProfile, setOwnProfile] = useState<CommunityProfile>(() =>
    getOwnCommunityProfile(user)
  );
  const [selectedProfileHandle, setSelectedProfileHandle] = useState<string | null>(
    initialProfileHandle
  );
  const [isEditHandleOpen, setIsEditHandleOpen] = useState(false);
  const [isDiscoverOpen, setIsDiscoverOpen] = useState(false);
  const [isDmInboxOpen, setIsDmInboxOpen] = useState(false);
  const [dmTargetHandle, setDmTargetHandle] = useState<string | null>(null);
  const [dmUnreadCount, setDmUnreadCount] = useState(0);
  const [isActivityOpen, setIsActivityOpen] = useState(false);
  const [activityUnreadCount, setActivityUnreadCount] = useState(0);

  const catalogChoices = useMemo<CatalogAnimeChoice[]>(() => {
    return (Array.isArray(catalogList) ? catalogList : []).slice(0, 80).map((item: any) => ({
      id: String(item.id || item.slug || item.title),
      title: String(item.title || 'Unknown Anime'),
      slug: item.slug,
      year: Number(item.releaseYear || item.year || 2024),
      languages: Array.isArray(item.languages)
        ? item.languages
        : typeof item.languages === 'string'
          ? item.languages.split(',').map((s: string) => s.trim())
          : [],
      platform: item.streamPlatform || item.platform || 'Official OTT',
    }));
  }, [catalogList]);

  // Hydrate own profile from D1 (/api/profiles/me) when signed in
  useEffect(() => {
    const local = getOwnCommunityProfile(user);
    setOwnProfile(local);
    if (!user?.id) return;
    let active = true;
    fetchMyProfile()
      .then((res) => {
        if (!active || !res?.profile) return;
        const hydrated = mapApiProfileToCommunityProfile(res.profile, local);
        setOwnProfile(hydrated);
        saveOwnCommunityProfile(hydrated, user);
      })
      .catch(() => {
        // Fallback smoothly to local profile
      });
    return () => {
      active = false;
    };
  }, [user]);

  // Background unread count hydration for DMs & Social Activity Center when signed in
  useEffect(() => {
    if (!user?.id) {
      setDmUnreadCount(0);
      setActivityUnreadCount(0);
      return;
    }
    let cancelled = false;
    const refreshBadges = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchDmConversations({ bucket: 'inbox' })
        .then((res) => {
          if (cancelled) return;
          setDmUnreadCount((res.totalUnreadCount || 0) + (res.pendingRequestsCount || 0));
        })
        .catch(() => {});
      fetchSocialNotifications({ tab: 'all', limit: 20 })
        .then((res) => {
          if (cancelled) return;
          setActivityUnreadCount(res.unreadCount || 0);
        })
        .catch(() => {});
    };
    refreshBadges();
    const timer = setInterval(refreshBadges, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user?.id]);

  useEffect(() => {
    setSelectedProfileHandle(initialProfileHandle || null);
  }, [initialProfileHandle]);

  // Feed Tab State (Live D1 data only — no synthetic seeded demo posts)
  const [feedMode, setFeedMode] = useState<CommunityFeedMode>('for_you');
  const [feedPosts, setFeedPosts] = useState<FeedPost[]>([]);
  const [feedFilter, setFeedFilter] = useState<'All' | FeedPostCategory>('All');
  const [revealedPostSpoilers, setRevealedPostSpoilers] = useState<Record<string, boolean>>({});
  const [expandedCommentsPostId, setExpandedCommentsPostId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [isNewPostModalOpen, setIsNewPostModalOpen] = useState(false);

  // New Post Draft State
  const [newPostCategory, setNewPostCategory] = useState<FeedPostCategory>('Hot Takes');
  const [newPostTitle, setNewPostTitle] = useState('');
  const [newPostBody, setNewPostBody] = useState('');
  const [newPostIntelStatus, setNewPostIntelStatus] = useState<DubIntelStatus>('LIKELY');
  const [newPostIsSpoiler, setNewPostIsSpoiler] = useState(false);
  const [newPostAnimeId, setNewPostAnimeId] = useState<string>('');
  const [newPostTierS, setNewPostTierS] = useState('');
  const [newPostTierA, setNewPostTierA] = useState('');
  const [newPostTierB, setNewPostTierB] = useState('');
  const [newPostTierC, setNewPostTierC] = useState('');

  // Arena Tab State (Polls, Regional Squads, Dream Cast, Iconic Dialogues — NO fake seeded counts)
  const [arenaPolls, setArenaPolls] = useState<ArenaPoll[]>([]);
  const [squads, setSquads] = useState(() =>
    REGIONAL_SQUADS_LIST.map((sq) => ({
      ...sq,
      membersCount: 0,
      monthlyXp: 0,
    }))
  );
  const [dreamCasts, setDreamCasts] = useState<DreamCastCard[]>([]);
  const [dialogues, setDialogues] = useState<IconicDialogueCard[]>([]);
  const [pulseTopCreators, setPulseTopCreators] = useState<ApiPulseTopCreator[]>([]);

  // Admin Create Poll Modal State
  const [isAdminPollModalOpen, setIsAdminPollModalOpen] = useState(false);
  const [adminPollQuestion, setAdminPollQuestion] = useState('');
  const [adminPollCategory, setAdminPollCategory] = useState<'dub_battle' | 'dream_cast'>('dub_battle');
  const [adminPollOptionsText, setAdminPollOptionsText] = useState('');
  const [adminPollFeatured, setAdminPollFeatured] = useState(true);

  // Share Iconic Dialogue Modal State
  const [isDialogueModalOpen, setIsDialogueModalOpen] = useState(false);
  const [dialogueAnimeTitle, setDialogueAnimeTitle] = useState('');
  const [dialogueLanguage, setDialogueLanguage] = useState('Tamil');
  const [dialogueQuoteDraft, setDialogueQuoteDraft] = useState('');

  // Requests Tab State (Live D1 data only — no synthetic seeded demo requests)
  const [dubRequests, setDubRequests] = useState<DubRequestItem[]>([]);
  const [requestLangFilter, setRequestLangFilter] =
    useState<(typeof REQUEST_LANG_FILTERS)[number]>('All');
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [reqTitleDraft, setReqTitleDraft] = useState('');
  const [reqLangDraft, setReqLangDraft] = useState<'Tamil' | 'Hindi' | 'Telugu' | 'Malayalam' | 'Bengali'>('Tamil');
  const [reqOttDraft, setReqOttDraft] = useState('Crunchyroll');
  const [reqReasonDraft, setReqReasonDraft] = useState('');

  const reloadFeedAndRequests = React.useCallback(() => {
    fetchCommunityPosts({ type: 'all', feed: feedMode, limit: 30, offset: 0 })
      .then((res) => {
        if (!Array.isArray(res?.posts)) return;
        setFeedPosts(res.posts.map((p) => mapApiPostToFeedPost(p)));
      })
      .catch(() => {
        // Honest empty state shown if offline
      });

    fetchDubRequests('all')
      .then((res) => {
        if (!Array.isArray(res?.requests)) return;
        setDubRequests(
          res.requests
            .map((r) => mapApiDubRequestToItem(r))
            .sort((a, b) => b.upvotes - a.upvotes)
        );
      })
      .catch(() => {
        // Honest empty state shown if offline
      });
  }, [feedMode]);

  // Hydrate live Community Feed & Dub Requests from Cloudflare D1
  useEffect(() => {
    reloadFeedAndRequests();
  }, [user?.id, reloadFeedAndRequests]);

  // Load live D1 comments when expanding a post thread
  useEffect(() => {
    if (!expandedCommentsPostId) return;
    let active = true;
    fetchPostComments(expandedCommentsPostId)
      .then((res) => {
        if (!active || !Array.isArray(res?.comments)) return;
        const mapped = res.comments.map((c) => mapApiCommentToFeedComment(c));
        setFeedPosts((prev) =>
          prev.map((post) =>
            post.id === expandedCommentsPostId ? { ...post, comments: mapped } : post
          )
        );
      })
      .catch(() => {
        // Keep existing comments
      });
    return () => {
      active = false;
    };
  }, [expandedCommentsPostId]);

  // Phase 2 Live D1 Mappers
  const mapApiPollToArenaPoll = (p: ApiPollPayload): ArenaPoll => ({
    id: p.id,
    title: p.question,
    category: p.category === 'dream_cast' ? 'Dream Cast' : 'Dub Battle',
    languageTag: p.question.toLowerCase().includes('hindi')
      ? 'Hindi'
      : p.question.toLowerCase().includes('telugu')
      ? 'Telugu'
      : p.question.toLowerCase().includes('malayalam')
      ? 'Malayalam'
      : 'Tamil / All',
    totalVotes: p.totalVotes,
    votedOptionId:
      p.votedOptionIndex !== null && p.votedOptionIndex !== undefined
        ? p.options[p.votedOptionIndex]?.id
        : undefined,
    options: p.options.map((o) => ({
      id: o.id,
      label: o.label,
      subtitle: `${o.votes.toLocaleString()} vote${o.votes === 1 ? '' : 's'}`,
      votes: o.votes,
    })),
  });

  const mapApiPollToDreamCast = (p: ApiPollPayload): DreamCastCard => ({
    id: p.id,
    characterName: p.question,
    animeTitle: 'Community Voice Fan-Cast',
    targetLanguage: p.question.toLowerCase().includes('hindi')
      ? 'Hindi Dub'
      : p.question.toLowerCase().includes('telugu')
      ? 'Telugu Dub'
      : 'Tamil Dub',
    votedActorId:
      p.votedOptionIndex !== null && p.votedOptionIndex !== undefined
        ? p.options[p.votedOptionIndex]?.id
        : undefined,
    options: p.options.map((o) => ({
      id: o.id,
      actorName: o.label,
      knownFor: `${o.percentage}% community vote`,
      votes: o.votes,
    })),
  });

  const mapApiDialogueToCard = (d: ApiDialoguePayload): IconicDialogueCard => ({
    id: d.id,
    animeTitle: d.animeTitle,
    characterName: d.authorName || `@${d.authorHandle}`,
    language: d.language,
    platform: 'Official India OTT',
    quoteNative: `"${d.quoteText}"`,
    quoteTranslit: `Shared by @${d.authorHandle} • ${d.language} Dub`,
    submittedByHandle: d.authorHandle,
    upvotes: d.upvotesCount,
    upvoted: d.hasUpvoted,
  });

  type ExtendedWatchPartyRoom = Omit<WatchPartyRoom, 'status'> & {
    status: 'LIVE SYNC' | 'STARTING SOON' | 'PAUSED';
    hostId?: string;
    isPlaying?: boolean;
    stateUpdatedAt?: string;
    chatRoomId?: string;
    isLiveD1?: boolean;
  };

  const mapApiWatchPartyToRoom = (
    wp: ApiWatchPartyPayload,
    existingMessages?: WatchPartyRoom['messages']
  ): ExtendedWatchPartyRoom => ({
    id: wp.id,
    hostId: wp.hostId,
    title: `${wp.animeTitle} — ${wp.ottPlatform} Sync`,
    animeTitle: wp.animeTitle,
    episodeLabel: wp.episodeLabel,
    language: 'India Dub',
    platform: wp.ottPlatform,
    watchUrl: wp.watchUrl,
    hostHandle: wp.hostHandle,
    status: wp.isPlaying ? 'LIVE SYNC' : 'PAUSED',
    viewersCount: 1,
    elapsedSeconds: wp.currentSeconds,
    durationSeconds: 1440,
    isPlaying: wp.isPlaying,
    stateUpdatedAt: wp.stateUpdatedAt,
    chatRoomId: wp.chatRoomId,
    isLiveD1: true,
    messages: existingMessages || [],
  });

  const applyXpBoost = (delta: number) => {
    if (!delta || delta <= 0) return;
    setOwnProfile((prev) => {
      const next = { ...prev, xp: (prev.xp || 0) + delta };
      saveOwnCommunityProfile(next, user);
      return next;
    });
  };

  // Watch Parties State (inside Rooms tab — live D1 only, zero fake reaction numbers)
  const [watchParties, setWatchParties] = useState<ExtendedWatchPartyRoom[]>([]);
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');
  const [isPartyPlaying, setIsPartyPlaying] = useState<boolean>(false);
  const [partyReactions, setPartyReactions] = useState<{ '🔥': number; '😱': number; '😭': number; '👏': number }>({
    '🔥': 0,
    '😱': 0,
    '😭': 0,
    '👏': 0,
  });
  const [partyCommentDraft, setPartyCommentDraft] = useState('');
  const [isHostPartyModalOpen, setIsHostPartyModalOpen] = useState(false);
  const [hostAnimeTitle, setHostAnimeTitle] = useState('');
  const [hostEpisodeLabel, setHostEpisodeLabel] = useState('Season 1 • Episode 1');
  const [hostLanguage, setHostLanguage] = useState('Tamil');
  const [hostPlatform, setHostPlatform] = useState('Crunchyroll');
  const partyChatCursorRef = React.useRef<Record<string, number>>({});

  // Hydrate Phase 2 D1 Data: Pulse, Polls, Squads, Dialogues, Watch Parties
  useEffect(() => {
    let active = true;

    fetchCommunityPulse()
      .then((res) => {
        if (!active || !res) return;
        if (Array.isArray(res.topCreators)) {
          setPulseTopCreators(res.topCreators);
        }
        if (Array.isArray(res.squads) && res.squads.length > 0) {
          setSquads(
            res.squads.map((sq) => ({
              id: sq.id as SquadId,
              name: sq.name,
              shortScript: sq.shortScript,
              language: sq.language,
              flairLabel: sq.flairLabel,
              accentColor: sq.accentColor,
              motto: sq.motto,
              membersCount: sq.membersCount,
              monthlyXp: sq.monthlyXp,
            }))
          );
        }
      })
      .catch(() => {
        // Honest 0 state when running without D1
      });

    fetchCommunityPolls()
      .then((res) => {
        if (!active || !Array.isArray(res?.polls)) return;
        const battlePolls = res.polls
          .filter((p) => p.category !== 'dream_cast' && p.category !== 'voice_cast')
          .map(mapApiPollToArenaPoll);
        const dreamCastPolls = res.polls
          .filter((p) => p.category === 'dream_cast' || p.category === 'voice_cast')
          .map(mapApiPollToDreamCast);
        setArenaPolls(battlePolls);
        setDreamCasts(dreamCastPolls);
      })
      .catch(() => {
        // Honest empty state when running without D1
      });

    fetchCommunityDialogues()
      .then((res) => {
        if (!active || !Array.isArray(res?.dialogues)) return;
        setDialogues(res.dialogues.map(mapApiDialogueToCard));
      })
      .catch(() => {
        // Honest empty state when running without D1
      });

    fetchWatchParties()
      .then((res) => {
        if (!active || !Array.isArray(res?.watchParties)) return;
        setWatchParties((prev) => {
          const prevById = new Map(prev.map((p) => [p.id, p]));
          return res.watchParties.map((wp) =>
            mapApiWatchPartyToRoom(wp, prevById.get(wp.id)?.messages)
          );
        });
        if (res.watchParties.length > 0) {
          setSelectedPartyId((current) =>
            res.watchParties.some((wp) => wp.id === current) ? current : res.watchParties[0].id
          );
          setIsPartyPlaying(Boolean(res.watchParties[0]?.isPlaying));
        }
      })
      .catch(() => {
        // Honest empty state when running without D1
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  // Free-Tier Watch Party & Companion Chat Cursor Polling (ONLY while viewing Watch Parties tab & !document.hidden)
  useEffect(() => {
    const isViewingParties = activeHubTab === 'rooms' && roomsMode === 'watchparty';
    if (!isViewingParties) return;

    let active = true;

    const syncPartiesAndChat = async () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) return;

      try {
        const res = await fetchWatchParties();
        if (active && Array.isArray(res?.watchParties) && res.watchParties.length > 0) {
          setWatchParties((prev) => {
            const prevById = new Map(prev.map((p) => [p.id, p]));
            return res.watchParties.map((wp) =>
              mapApiWatchPartyToRoom(wp, prevById.get(wp.id)?.messages)
            );
          });
          const activeParty = res.watchParties.find((wp) => wp.id === selectedPartyId) || res.watchParties[0];
          if (activeParty) {
            setIsPartyPlaying(Boolean(activeParty.isPlaying));
          }
        }
      } catch {
        // Ignore transient offline error
      }

      // Cursor poll companion chat for active live D1 party
      if (selectedPartyId && !/^wp_[1-3]$/.test(selectedPartyId)) {
        const chatRoomId = `party:${selectedPartyId}`;
        const afterId = partyChatCursorRef.current[chatRoomId] || 0;
        try {
          const chatRes = await fetchChatMessages(chatRoomId, {
            afterId: afterId > 0 ? afterId : undefined,
            limit: 40,
          });
          if (active && Array.isArray(chatRes?.messages) && chatRes.messages.length > 0) {
            if (typeof chatRes.lastId === 'number' && chatRes.lastId > afterId) {
              partyChatCursorRef.current[chatRoomId] = chatRes.lastId;
            }
            const formatted = chatRes.messages.map((m) => ({
              id: String(m.id),
              handle: m.authorHandle || m.authorName || 'fan',
              text: m.content,
              timestamp: new Date(m.createdAt || Date.now()).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              }),
            }));
            setWatchParties((prev) =>
              prev.map((wp) => {
                if (wp.id !== selectedPartyId) return wp;
                const existing = new Map(wp.messages.map((msg) => [msg.id, msg]));
                for (const item of formatted) {
                  existing.set(item.id, item);
                }
                return { ...wp, messages: Array.from(existing.values()) };
              })
            );
          }
        } catch {
          // Ignore transient chat poll error
        }
      }
    };

    void syncPartiesAndChat();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void syncPartiesAndChat();
    }, 5000);

    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void syncPartiesAndChat();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      active = false;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [activeHubTab, roomsMode, selectedPartyId]);

  // Sync watch party playback clock locally every second when playing
  useEffect(() => {
    if (!isPartyPlaying) return;
    const interval = setInterval(() => {
      setWatchParties((prev) =>
        prev.map((wp) =>
          wp.id === selectedPartyId && wp.elapsedSeconds < wp.durationSeconds
            ? { ...wp, elapsedSeconds: wp.elapsedSeconds + 1 }
            : wp
        )
      );
    }, 1000);
    return () => clearInterval(interval);
  }, [isPartyPlaying, selectedPartyId]);

  const handleOpenProfile = (handle: string) => {
    const clean = handle.replace(/^@+/, '').trim().toLowerCase();
    if (!clean) return;
    setSelectedProfileHandle(clean);
    if (typeof window !== 'undefined' && window.location.pathname !== `/u/${clean}`) {
      window.history.pushState(null, '', `/u/${clean}`);
    }
  };

  const handleCloseProfile = () => {
    setSelectedProfileHandle(null);
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/u/')) {
      window.history.pushState(null, '', '/chat');
    }
  };

  // Vote on Arena / Pulse Poll (Live D1 + Optimistic UI + +5 XP on first vote)
  const handleVotePoll = async (pollId: string, optionId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to vote in Community Arena polls.', 'info');
      onOpenAuth?.();
      return;
    }

    const targetPoll = arenaPolls.find((p) => p.id === pollId);
    const optionIndex = targetPoll ? targetPoll.options.findIndex((o) => o.id === optionId) : -1;
    if (optionIndex < 0) return;

    const prevPolls = arenaPolls;
    setArenaPolls((prev) =>
      prev.map((poll) => {
        if (poll.id !== pollId) return poll;
        if (poll.votedOptionId === optionId) return poll;
        const alreadyVoted = Boolean(poll.votedOptionId);
        return {
          ...poll,
          votedOptionId: optionId,
          totalVotes: alreadyVoted ? poll.totalVotes : poll.totalVotes + 1,
          options: poll.options.map((opt) => {
            if (opt.id === optionId) return { ...opt, votes: opt.votes + 1 };
            if (opt.id === poll.votedOptionId)
              return { ...opt, votes: Math.max(0, opt.votes - 1) };
            return opt;
          }),
        };
      })
    );

    if (/^poll_[1-3]$/.test(pollId)) {
      onShowToast?.('Vote recorded in Arena!', 'success');
      return;
    }

    try {
      const res = await voteCommunityPoll(pollId, optionIndex);
      if (res?.poll) {
        const mapped = mapApiPollToArenaPoll(res.poll);
        setArenaPolls((prev) => prev.map((p) => (p.id === pollId ? mapped : p)));
      }
      if (res?.xpAwarded && res.xpAwarded > 0) {
        applyXpBoost(res.xpAwarded);
        onShowToast?.(`Vote locked in! (+${res.xpAwarded} XP)`, 'success');
      } else {
        onShowToast?.('Vote updated in Arena!', 'success');
      }
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setArenaPolls(prevPolls);
        onShowToast?.('Sign in to vote in Arena polls.', 'info');
        onOpenAuth?.();
      } else {
        onShowToast?.('Vote recorded in Arena!', 'success');
      }
    }
  };

  // Vote on Dream Fan-Cast Poll (Live D1 if poll-backed)
  const handleVoteDreamCast = async (cardId: string, optionId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to vote in Voice Fan-Cast polls.', 'info');
      onOpenAuth?.();
      return;
    }

    const card = dreamCasts.find((d) => d.id === cardId);
    const optionIndex = card ? card.options.findIndex((o) => o.id === optionId) : -1;
    if (optionIndex < 0) return;

    const prevCasts = dreamCasts;
    setDreamCasts((prev) =>
      prev.map((item) => {
        if (item.id !== cardId || item.votedActorId === optionId) return item;
        return {
          ...item,
          votedActorId: optionId,
          options: item.options.map((c) => {
            if (c.id === optionId) return { ...c, votes: c.votes + 1 };
            if (c.id === item.votedActorId) return { ...c, votes: Math.max(0, c.votes - 1) };
            return c;
          }),
        };
      })
    );

    if (/^dc_/.test(cardId)) {
      onShowToast?.('Fan-Cast vote recorded!', 'success');
      return;
    }

    try {
      const res = await voteCommunityPoll(cardId, optionIndex);
      if (res?.poll) {
        const mapped = mapApiPollToDreamCast(res.poll);
        setDreamCasts((prev) => prev.map((d) => (d.id === cardId ? mapped : d)));
      }
      if (res?.xpAwarded && res.xpAwarded > 0) {
        applyXpBoost(res.xpAwarded);
        onShowToast?.(`Fan-Cast vote locked! (+${res.xpAwarded} XP)`, 'success');
      }
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setDreamCasts(prevCasts);
        onOpenAuth?.();
      }
    }
  };

  // Admin-Only Create Poll
  const handleCreateAdminPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.isAdmin) return;
    const question = adminPollQuestion.trim();
    const options = adminPollOptionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);
    if (question.length < 5 || options.length < 2) {
      onShowToast?.('Enter a question and at least 2 options (one per line).', 'error');
      return;
    }
    try {
      const res = await createAdminCommunityPoll({
        question,
        category: adminPollCategory,
        options,
        is_featured: adminPollFeatured,
      });
      if (res?.poll) {
        if (res.poll.category === 'dream_cast') {
          setDreamCasts((prev) => [mapApiPollToDreamCast(res.poll), ...prev]);
        } else {
          setArenaPolls((prev) => [mapApiPollToArenaPoll(res.poll), ...prev]);
        }
      }
      setAdminPollQuestion('');
      setIsAdminPollModalOpen(false);
      onShowToast?.('New Arena Poll published to D1!', 'success');
    } catch (err: any) {
      onShowToast?.(err?.message || 'Failed to publish poll.', 'error');
    }
  };

  // Iconic Dub Dialogues: Create + Upvote
  const handleToggleDialogueUpvote = async (dialogueId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to upvote iconic dub dialogues.', 'info');
      onOpenAuth?.();
      return;
    }
    const prevDialogues = dialogues;
    setDialogues((prev) =>
      prev.map((d) =>
        d.id === dialogueId
          ? {
              ...d,
              upvoted: !d.upvoted,
              upvotes: d.upvoted ? Math.max(0, d.upvotes - 1) : d.upvotes + 1,
            }
          : d
      )
    );
    if (/^dlg_[1-3]$/.test(dialogueId)) return;

    try {
      const res = await toggleDialogueUpvote(dialogueId);
      setDialogues((prev) =>
        prev.map((d) =>
          d.id === dialogueId
            ? { ...d, upvoted: res.hasUpvoted, upvotes: res.upvotesCount }
            : d
        )
      );
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setDialogues(prevDialogues);
        onOpenAuth?.();
      }
    }
  };

  const handleSubmitDialogue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) {
      onShowToast?.('Sign in to share an iconic dub dialogue.', 'info');
      onOpenAuth?.();
      return;
    }
    const animeClean = dialogueAnimeTitle.trim();
    const quoteClean = dialogueQuoteDraft.trim();
    if (!animeClean || quoteClean.length < 4) {
      onShowToast?.('Enter both anime title and dialogue quote.', 'error');
      return;
    }

    const tempId = `local_dlg_${Date.now()}`;
    const optimistic: IconicDialogueCard = {
      id: tempId,
      animeTitle: animeClean,
      characterName: ownProfile.displayName,
      language: dialogueLanguage,
      platform: 'Official India OTT',
      quoteNative: `"${quoteClean}"`,
      quoteTranslit: `Shared by @${ownProfile.handle} • ${dialogueLanguage} Dub`,
      submittedByHandle: ownProfile.handle,
      upvotes: 1,
      upvoted: true,
    };
    setDialogues((prev) => [optimistic, ...prev]);
    setDialogueAnimeTitle('');
    setDialogueQuoteDraft('');
    setIsDialogueModalOpen(false);

    try {
      const res = await createCommunityDialogue({
        anime_title: animeClean,
        language: dialogueLanguage,
        quote_text: quoteClean,
      });
      if (res?.dialogue) {
        const liveCard = mapApiDialogueToCard(res.dialogue);
        setDialogues((prev) => prev.map((d) => (d.id === tempId ? liveCard : d)));
      }
      if (res?.xpAwarded) applyXpBoost(res.xpAwarded);
      onShowToast?.(`Dialogue shared! (+${res?.xpAwarded || 10} XP)`, 'success');
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setDialogues((prev) => prev.filter((d) => d.id !== tempId));
        onOpenAuth?.();
      } else {
        onShowToast?.('Dialogue added to Iconic Wall!', 'success');
      }
    }
  };

  // Join Regional Squad (Updates User Profile Flair & Persists to D1 + refreshes Squad Leaderboard)
  const handleJoinSquad = async (squadId: SquadId, squadName: string, flairLabel: string) => {
    const updated = saveOwnCommunityProfile(
      {
        squadId,
        squadName,
        languageFlair: flairLabel,
      },
      user
    );
    setOwnProfile(updated);
    setSquads((prev) =>
      prev.map((s) =>
        s.id === squadId ? { ...s, monthlyXp: s.monthlyXp + 25 } : s
      )
    );
    if (user?.id) {
      try {
        await updateMyProfile({ squad_id: squadId, language_flair: flairLabel });
        const sqRes = await fetchSquadLeaderboard();
        if (Array.isArray(sqRes?.squads) && sqRes.squads.length > 0) {
          setSquads(
            sqRes.squads.map((sq) => ({
              id: sq.id as SquadId,
              name: sq.name,
              shortScript: sq.shortScript,
              language: sq.language,
              flairLabel: sq.flairLabel,
              accentColor: sq.accentColor,
              motto: sq.motto,
              membersCount: sq.membersCount,
              monthlyXp: sq.monthlyXp,
            }))
          );
        }
      } catch {
        // Silent fallback if D1 unavailable
      }
    }
    onShowToast?.(`Joined ${squadName}! Profile flair updated`, 'success');
  };

  // Feed Interactions (Live D1 + Optimistic UI + Guest Sign-In Prompt)
  const handleTogglePostUpvote = async (postId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to post and vote in the Community Hub.', 'info');
      onOpenAuth?.();
      return;
    }

    const prevPosts = feedPosts;
    setFeedPosts((prev) => {
      const next = prev.map((post) =>
        post.id === postId
          ? {
              ...post,
              upvoted: !post.upvoted,
              upvotes: post.upvoted ? Math.max(0, post.upvotes - 1) : post.upvotes + 1,
            }
          : post
      );
      try {
        localStorage.setItem('anidub_hub_feed_posts_v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });

    if (/^post_[1-4]$/.test(postId)) return;

    try {
      const res = await toggleCommunityPostVote(postId);
      setFeedPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? { ...post, upvoted: res.hasUpvoted, upvotes: res.upvotesCount }
            : post
        )
      );
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setFeedPosts(prevPosts);
        onShowToast?.('Sign in to vote on posts.', 'info');
        onOpenAuth?.();
      }
    }
  };

  const handleTogglePostReaction = async (postId: string, emoji: string) => {
    const prevPosts = feedPosts;
    setFeedPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId) return post;
        const current = post.reactions[emoji] || { count: 0, reacted: false };
        const nextEntry = {
          count: current.reacted ? Math.max(0, current.count - 1) : current.count + 1,
          reacted: !current.reacted,
        };
        return {
          ...post,
          reactions: {
            ...post.reactions,
            [emoji]: nextEntry,
          },
        };
      })
    );

    if (!user?.id || /^post_[1-4]$/.test(postId) || postId.startsWith('local_post_')) return;

    try {
      const res = await toggleCommunityPostReaction(postId, emoji);
      if (res?.reactions) {
        setFeedPosts((prev) =>
          prev.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  reactions: {
                    ...post.reactions,
                    ...res.reactions,
                  },
                }
              : post
          )
        );
      }
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setFeedPosts(prevPosts);
        onShowToast?.('Sign in to react to community posts.', 'info');
        onOpenAuth?.();
      }
    }
  };

  const handleToggleSavePost = async (postId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to bookmark posts to your Saved collection.', 'info');
      onOpenAuth?.();
      return;
    }

    const target = feedPosts.find((p) => p.id === postId);
    if (!target) return;
    const prevSaved = Boolean(target.isSaved);
    const nextSaved = !prevSaved;

    setFeedPosts((prev) =>
      prev.map((post) => (post.id === postId ? { ...post, isSaved: nextSaved } : post))
    );

    if (/^post_[1-4]$/.test(postId) || postId.startsWith('local_post_')) {
      onShowToast?.(
        nextSaved ? 'Saved to your Bookmarks' : 'Removed from Bookmarks',
        'info'
      );
      return;
    }

    try {
      if (nextSaved) {
        await saveCommunityPost(postId);
        onShowToast?.('Saved to your Bookmarks', 'success');
      } else {
        await unsaveCommunityPost(postId);
        onShowToast?.('Removed from Bookmarks', 'info');
      }
    } catch (err: any) {
      setFeedPosts((prev) =>
        prev.map((post) => (post.id === postId ? { ...post, isSaved: prevSaved } : post))
      );
      if (err instanceof CommunityApiError && err.status === 401) {
        onOpenAuth?.();
      } else {
        onShowToast?.(err?.message || 'Could not update bookmark.', 'error');
      }
    }
  };

  const handleAddFeedComment = async (postId: string) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!text) return;
    if (!user?.id) {
      onShowToast?.('Sign in to reply to community posts.', 'info');
      onOpenAuth?.();
      return;
    }

    const tempId = `c_${Date.now()}`;
    const optimisticComment = {
      id: tempId,
      authorHandle: ownProfile.handle,
      authorName: ownProfile.displayName,
      authorFlair: ownProfile.languageFlair,
      text,
      timestamp: 'Just now',
    };

    setFeedPosts((prev) => {
      const next = prev.map((post) =>
        post.id === postId
          ? {
              ...post,
              comments: [...post.comments, optimisticComment],
            }
          : post
      );
      try {
        localStorage.setItem('anidub_hub_feed_posts_v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));

    if (/^post_[1-4]$/.test(postId)) {
      onShowToast?.('Reply posted! (+5 XP)', 'success');
      return;
    }

    try {
      const res = await createPostComment(postId, { content: text });
      const liveComment = mapApiCommentToFeedComment(res.comment);
      setFeedPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? {
                ...post,
                comments: post.comments.map((c) => (c.id === tempId ? liveComment : c)),
              }
            : post
        )
      );
      onShowToast?.(`Reply posted! (+${res.xpAwarded || 5} XP)`, 'success');
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        onShowToast?.('Sign in to post replies.', 'info');
        onOpenAuth?.();
      } else {
        onShowToast?.('Reply posted!', 'success');
      }
    }
  };

  const handleToggleBestPick = async (postId: string, commentId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to award Best Pick.', 'info');
      onOpenAuth?.();
      return;
    }

    const prevPosts = feedPosts;
    setFeedPosts((prev) =>
      prev.map((post) =>
        post.id === postId
          ? {
              ...post,
              comments: post.comments.map((c) =>
                c.id === commentId ? { ...c, isBestPick: !c.isBestPick } : c
              ),
            }
          : post
      )
    );

    if (/^post_[1-4]$/.test(postId) || commentId.startsWith('c_')) {
      onShowToast?.('Best Pick 🏆 award toggled (+25 XP)', 'success');
      return;
    }

    try {
      const res = await awardBestPickComment(commentId);
      setFeedPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? {
                ...post,
                comments: post.comments.map((c) =>
                  c.id === commentId ? { ...c, isBestPick: res.isBestPick } : c
                ),
              }
            : post
        )
      );
      onShowToast?.(
        res.xpAwarded > 0
          ? `Best Pick 🏆 awarded (+${res.xpAwarded} XP to recommender)!`
          : 'Best Pick 🏆 confirmed!',
        'success'
      );
    } catch (err: any) {
      if (err instanceof CommunityApiError && (err.status === 401 || err.status === 403)) {
        setFeedPosts(prevPosts);
        onShowToast?.(err.message, 'error');
        if (err.status === 401) onOpenAuth?.();
      }
    }
  };

  const handleAdminUpdateIntelStatus = async (
    postId: string,
    nextRawStatus: 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED'
  ) => {
    if (!user?.isAdmin) return;
    const prevPosts = feedPosts;
    const displayStatus: DubIntelStatus =
      nextRawStatus === 'OFFICIAL_VERIFIED' ? 'OFFICIAL VERIFIED' : nextRawStatus;

    setFeedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, intelStatus: displayStatus } : p))
    );

    if (/^post_[1-4]$/.test(postId)) {
      onShowToast?.(`Updated Dub Intel status to ${displayStatus}`, 'success');
      return;
    }

    try {
      const res = await updateAdminIntelStatus(postId, nextRawStatus);
      setFeedPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, intelStatus: res.intelStatus } : p))
      );
      onShowToast?.(`Admin verified Dub Intel as ${res.intelStatus}`, 'success');
    } catch (err: any) {
      setFeedPosts(prevPosts);
      onShowToast?.(err?.message || 'Failed to update Dub Intel status.', 'error');
    }
  };

  const handleCreateNewPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPostTitle.trim() || !newPostBody.trim()) return;
    if (!user?.id) {
      onShowToast?.('Sign in to publish posts to the Community Feed.', 'info');
      onOpenAuth?.();
      return;
    }

    const selectedCatalogAnime = catalogList.find(
      (a) => String(a.id) === String(newPostAnimeId)
    );

    const parsedTierList =
      newPostCategory === 'Tier Lists'
        ? {
            S: newPostTierS
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            A: newPostTierA
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            B: newPostTierB
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            C: newPostTierC
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : undefined;

    const tempId = `local_post_${Date.now()}`;
    const optimisticPost: FeedPost = {
      id: tempId,
      authorHandle: ownProfile.handle,
      authorName: ownProfile.displayName,
      authorRank: ownProfile.rankTier,
      authorSquad: ownProfile.squadName,
      authorFlair: ownProfile.languageFlair,
      timestamp: 'Just now',
      category: newPostCategory,
      intelStatus: newPostCategory === 'Dub Intel' ? newPostIntelStatus : undefined,
      title: newPostTitle.trim(),
      body: newPostBody.trim(),
      isSpoiler: newPostIsSpoiler,
      attachedAnime: selectedCatalogAnime
        ? {
            id: selectedCatalogAnime.id,
            title: selectedCatalogAnime.title,
            year: selectedCatalogAnime.releaseYear || 2024,
            language: Array.isArray(selectedCatalogAnime.languages)
              ? selectedCatalogAnime.languages.slice(0, 3).join(' • ')
              : 'Tamil • Hindi',
            platform: selectedCatalogAnime.streamPlatform || 'Crunchyroll',
            slug: selectedCatalogAnime.slug,
          }
        : undefined,
      tierList: parsedTierList,
      upvotes: 1,
      upvoted: true,
      reactions: {
        '🔥': { count: 1, reacted: true },
        '❤️': { count: 0, reacted: false },
        '😂': { count: 0, reacted: false },
      },
      comments: [],
    };

    setFeedPosts((prev) => {
      const next = [optimisticPost, ...prev];
      try {
        localStorage.setItem('anidub_hub_feed_posts_v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setNewPostTitle('');
    setNewPostBody('');
    setNewPostIsSpoiler(false);
    setNewPostAnimeId('');
    setIsNewPostModalOpen(false);

    try {
      const res = await createCommunityPost({
        post_type: mapCategoryToPostType(newPostCategory),
        title: optimisticPost.title,
        content: optimisticPost.body,
        anime_id: selectedCatalogAnime?.id ?? null,
        intel_status:
          newPostCategory === 'Dub Intel'
            ? (newPostIntelStatus.replace(/\s+/g, '_') as 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED')
            : undefined,
        tier_list_json: parsedTierList || null,
        is_spoiler: optimisticPost.isSpoiler,
      });
      const livePost = mapApiPostToFeedPost(res.post);
      if (!livePost.attachedAnime && optimisticPost.attachedAnime) {
        livePost.attachedAnime = optimisticPost.attachedAnime;
      }
      setFeedPosts((prev) => prev.map((p) => (p.id === tempId ? livePost : p)));
      onShowToast?.(`Post published! (+${res.xpAwarded || 10} XP)`, 'success');
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setFeedPosts((prev) => prev.filter((p) => p.id !== tempId));
        onShowToast?.('Sign in to publish posts.', 'info');
        onOpenAuth?.();
      } else {
        onShowToast?.('Post published to Community Feed!', 'success');
      }
    }
  };

  // Requests Leaderboard Upvote + Sort (Live D1 atomic toggle + optimistic UI)
  const handleToggleRequestUpvote = async (reqId: string) => {
    if (!user?.id) {
      onShowToast?.('Sign in to upvote dub requests.', 'info');
      onOpenAuth?.();
      return;
    }

    const prevRequests = dubRequests;
    setDubRequests((prev) => {
      const updated = prev
        .map((req) =>
          req.id === reqId
            ? {
                ...req,
                upvoted: !req.upvoted,
                upvotes: req.upvoted ? Math.max(0, req.upvotes - 1) : req.upvotes + 1,
              }
            : req
        )
        .sort((a, b) => b.upvotes - a.upvotes);
      try {
        localStorage.setItem('anidub_hub_dub_requests_v2', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });

    if (/^req_[1-5]$/.test(reqId)) return;

    try {
      const res = await toggleDubRequestUpvote(reqId);
      setDubRequests((prev) =>
        prev
          .map((req) =>
            req.id === reqId
              ? { ...req, upvoted: res.hasUpvoted, upvotes: res.upvotesCount }
              : req
          )
          .sort((a, b) => b.upvotes - a.upvotes)
      );
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setDubRequests(prevRequests);
        onShowToast?.('Sign in to upvote dub requests.', 'info');
        onOpenAuth?.();
      }
    }
  };

  const handleSubmitDubRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTitleDraft.trim()) return;
    if (!user?.id) {
      onShowToast?.('Sign in to submit a dub request.', 'info');
      onOpenAuth?.();
      return;
    }

    const titleClean = reqTitleDraft.trim();
    const reasonClean =
      reqReasonDraft.trim() ||
      'High community demand for an official regional Indian dub release!';

    const tempId = `local_dreq_${Date.now()}`;
    const optimisticReq: DubRequestItem = {
      id: tempId,
      animeTitle: titleClean,
      releaseYear: 2025,
      targetLanguage: reqLangDraft,
      preferredPlatform: reqOttDraft,
      requestedByHandle: ownProfile.handle,
      upvotes: 1,
      upvoted: true,
      reason: reasonClean,
    };

    setDubRequests((prev) => {
      const next = [...prev, optimisticReq].sort((a, b) => b.upvotes - a.upvotes);
      try {
        localStorage.setItem('anidub_hub_dub_requests_v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setReqTitleDraft('');
    setReqReasonDraft('');
    setIsRequestModalOpen(false);

    try {
      const res = await createDubRequest({
        anime_title: titleClean,
        target_language: reqLangDraft,
        preferred_ott: reqOttDraft,
        reason: reasonClean,
      });
      const liveItem = mapApiDubRequestToItem(res.request);
      setDubRequests((prev) =>
        prev
          .map((r) => (r.id === tempId ? liveItem : r))
          .sort((a, b) => b.upvotes - a.upvotes)
      );
      onShowToast?.(`Dub Request added! (+${res.xpAwarded || 10} XP)`, 'success');
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 409) {
        setDubRequests((prev) => prev.filter((r) => r.id !== tempId));
        onShowToast?.(
          err.message || 'This anime & language request already exists — upvote it instead!',
          'info'
        );
      } else if (err instanceof CommunityApiError && err.status === 401) {
        setDubRequests((prev) => prev.filter((r) => r.id !== tempId));
        onShowToast?.('Sign in to submit a dub request.', 'info');
        onOpenAuth?.();
      } else {
        onShowToast?.('Dub Request added to Most Wanted Leaderboard!', 'success');
      }
    }
  };

  // Watch Party Companion Handlers (Live D1 + Host-Only Sync Control)
  const activeWatchParty =
    watchParties.find((wp) => wp.id === selectedPartyId) || watchParties[0];

  const isCurrentUserPartyHost = useMemo(() => {
    if (!activeWatchParty) return false;
    if (!activeWatchParty.isLiveD1) return true; // Local preview rooms allow testing controls
    if (user?.id && activeWatchParty.hostId) {
      return activeWatchParty.hostId === user.id;
    }
    return activeWatchParty.hostHandle.toLowerCase() === ownProfile.handle.toLowerCase();
  }, [activeWatchParty, user?.id, ownProfile.handle]);

  const formatTimer = (secs: number) => {
    const safe = Math.max(0, Math.floor(secs || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleHostSyncUpdate = async (patch: {
    playbackSeconds?: number;
    isPlaying?: boolean;
    isActive?: boolean;
  }) => {
    if (!activeWatchParty) return;
    if (activeWatchParty.isLiveD1 && !isCurrentUserPartyHost) {
      onShowToast?.('Only the Watch Party host can control playback sync.', 'info');
      return;
    }

    const nextSeconds =
      patch.playbackSeconds !== undefined
        ? Math.max(0, Math.min(activeWatchParty.durationSeconds, patch.playbackSeconds))
        : activeWatchParty.elapsedSeconds;
    const nextPlaying = patch.isPlaying !== undefined ? patch.isPlaying : isPartyPlaying;

    setIsPartyPlaying(nextPlaying);
    if (patch.isActive === false) {
      setWatchParties((prev) => prev.filter((wp) => wp.id !== activeWatchParty.id));
    } else {
      setWatchParties((prev) =>
        prev.map((wp) =>
          wp.id === activeWatchParty.id
            ? {
                ...wp,
                elapsedSeconds: nextSeconds,
                isPlaying: nextPlaying,
                status: nextPlaying ? 'LIVE SYNC' : 'PAUSED',
              }
            : wp
        )
      );
    }

    if (!activeWatchParty.isLiveD1) return;

    try {
      await syncWatchParty(activeWatchParty.id, {
        playback_seconds: nextSeconds,
        is_playing: nextPlaying,
        is_active: patch.isActive,
      });
      if (patch.isActive === false) {
        onShowToast?.('Watch Party ended.', 'info');
      }
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 403) {
        onShowToast?.('Forbidden: Only the room host can sync playback.', 'error');
      } else if (err instanceof CommunityApiError && err.status === 401) {
        onOpenAuth?.();
      }
    }
  };

  const handleSendPartyComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyCommentDraft.trim() || !activeWatchParty) return;
    const text = partyCommentDraft.trim();

    if (activeWatchParty.isLiveD1 && !user?.id) {
      onShowToast?.('Sign in to chat inside Watch Party rooms.', 'info');
      onOpenAuth?.();
      return;
    }

    const tempId = `wpm_${Date.now()}`;
    const timestampLabel = formatTimer(activeWatchParty.elapsedSeconds);
    setWatchParties((prev) =>
      prev.map((wp) =>
        wp.id === activeWatchParty.id
          ? {
              ...wp,
              messages: [
                ...wp.messages,
                {
                  id: tempId,
                  handle: ownProfile.handle,
                  text,
                  timestamp: timestampLabel,
                },
              ],
            }
          : wp
      )
    );
    setPartyCommentDraft('');

    if (!activeWatchParty.isLiveD1) return;

    try {
      const chatRoomId = activeWatchParty.chatRoomId || `party:${activeWatchParty.id}`;
      const res = await sendChatMessage(chatRoomId, {
        content: `[${timestampLabel}] ${text}`,
      });
      if (res?.message) {
        if (res.message.id > (partyChatCursorRef.current[chatRoomId] || 0)) {
          partyChatCursorRef.current[chatRoomId] = res.message.id;
        }
        setWatchParties((prev) =>
          prev.map((wp) =>
            wp.id === activeWatchParty.id
              ? {
                  ...wp,
                  messages: wp.messages.map((m) =>
                    m.id === tempId
                      ? {
                          id: String(res.message.id),
                          handle: res.message.authorHandle || ownProfile.handle,
                          text: res.message.content,
                          timestamp: timestampLabel,
                        }
                      : m
                  ),
                }
              : wp
          )
        );
      }
      if (res?.xpAwarded) applyXpBoost(res.xpAwarded);
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        onOpenAuth?.();
      } else if (err instanceof CommunityApiError && err.status === 429) {
        onShowToast?.(err.message, 'error');
      }
    }
  };

  const handleCreateWatchParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostAnimeTitle.trim()) return;
    if (!user?.id) {
      onShowToast?.('Sign in to host a Watch Party sync room.', 'info');
      onOpenAuth?.();
      return;
    }

    const animeTitleClean = hostAnimeTitle.trim();
    const epClean = hostEpisodeLabel.trim() || 'Season 1 • Episode 1';
    const platformClean = hostPlatform;

    try {
      const res = await createWatchParty({
        anime_title: animeTitleClean,
        episode_label: epClean,
        ott_platform: platformClean,
      });
      if (res?.watchParty) {
        const liveRoom = mapApiWatchPartyToRoom(res.watchParty, [
          {
            id: `wpm_init_${Date.now()}`,
            handle: res.watchParty.hostHandle || ownProfile.handle,
            text: `Welcome to the ${animeTitleClean} ${hostLanguage} Dub Sync room! Open ${platformClean} and press play together.`,
            timestamp: '00:00',
          },
        ]);
        liveRoom.language = hostLanguage;
        setWatchParties((prev) => [liveRoom, ...prev.filter((p) => p.id !== liveRoom.id)]);
        setSelectedPartyId(liveRoom.id);
        setIsPartyPlaying(true);
      }
      setHostAnimeTitle('');
      setIsHostPartyModalOpen(false);
      onShowToast?.('Companion Sync Room is LIVE in D1!', 'success');
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        onOpenAuth?.();
        return;
      }
      const fallbackParty: ExtendedWatchPartyRoom = {
        id: `wp_${Date.now()}`,
        hostId: user.id,
        title: `${animeTitleClean} — ${hostLanguage} Dub Sync`,
        animeTitle: animeTitleClean,
        episodeLabel: epClean,
        language: hostLanguage,
        platform: platformClean,
        watchUrl: 'https://www.crunchyroll.com',
        hostHandle: ownProfile.handle,
        status: 'LIVE SYNC',
        viewersCount: 1,
        elapsedSeconds: 0,
        durationSeconds: 1440,
        isPlaying: true,
        isLiveD1: false,
        messages: [
          {
            id: `wpm_init_${Date.now()}`,
            handle: ownProfile.handle,
            text: `Welcome to the ${animeTitleClean} ${hostLanguage} Dub Sync room! Open ${platformClean} and press play together.`,
            timestamp: '00:00',
          },
        ],
      };
      setWatchParties((prev) => [fallbackParty, ...prev]);
      setSelectedPartyId(fallbackParty.id);
      setIsPartyPlaying(true);
      setHostAnimeTitle('');
      setIsHostPartyModalOpen(false);
      onShowToast?.('Companion Sync Room is LIVE!', 'success');
    }
  };

  const filteredFeedPosts = useMemo(() => {
    if (feedFilter === 'All') return feedPosts;
    return feedPosts.filter((p) => p.category === feedFilter);
  }, [feedPosts, feedFilter]);

  const filteredDubRequests = useMemo(() => {
    if (requestLangFilter === 'All') return dubRequests;
    return dubRequests.filter((r) => r.targetLanguage === requestLangFilter);
  }, [dubRequests, requestLangFilter]);

  const totalSquadXp = useMemo(
    () => squads.reduce((acc, s) => acc + s.monthlyXp, 0) || 1,
    [squads]
  );

  const liveCreatorsList = useMemo(() => {
    if (pulseTopCreators.length > 0) {
      return pulseTopCreators
        .filter((c) => c.handle.toLowerCase() !== ownProfile.handle.toLowerCase())
        .map((c) => ({
          handle: c.handle,
          displayName: c.displayName,
          avatar: c.avatarUrl,
          bannerTheme: 'neon' as const,
          bio: '',
          languageFlair: c.languageFlair,
          squadId: (c.squadId || 'tamil-shinobi') as SquadId,
          squadName: c.languageFlair,
          rankTier: c.rankTier as RankTier,
          xp: c.xp,
          xpNextTier: c.xpNextTier,
          streakDays: c.streakDays,
          followersCount: 0,
          followingCount: 0,
          isFollowing: false,
          joinedDate: '',
          favoriteDubs: [],
          badges: [],
        }));
    }
    return [];
  }, [pulseTopCreators, ownProfile.handle]);

  const topDubRequest = dubRequests[0];
  const featuredPoll = arenaPolls[0];

  const isMobileFullScreenChatRoom =
    activeHubTab === 'rooms' && roomsMode === 'chat' && isMobileRoomConversationOpen;

  const roomsModeToggle = (
    <div className="inline-flex items-center p-0.5 rounded-full bg-[var(--bg-elevated)]/85 border border-[var(--border-subtle)]/60 shrink-0">
      <button
        type="button"
        data-testid="rooms-mode-chat"
        onClick={() => setRoomsMode('chat')}
        className={`h-7 px-3 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
          roomsMode === 'chat'
            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <MessageSquare className="w-3.5 h-3.5" />
        <span>Chat Rooms</span>
      </button>
      <button
        type="button"
        data-testid="rooms-mode-watchparty"
        onClick={() => setRoomsMode('watchparty')}
        className={`h-7 px-3 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
          roomsMode === 'watchparty'
            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Radio className="w-3.5 h-3.5" />
        <span>Watch Parties</span>
      </button>
    </div>
  );

  return (
    <section
      data-testid="community-chat-viewport"
      className="w-full max-w-[1280px] mx-auto px-0 sm:px-4 lg:px-6 h-[calc(100dvh-115px)] lg:h-[calc(100dvh-104px)] lg:max-h-[860px] text-[var(--text-primary)] flex flex-col overflow-hidden"
    >
      <div className="relative flex-1 min-h-0 w-full sm:rounded-2xl bg-[var(--bg-surface)] sm:border border-[var(--border-subtle)]/70 flex flex-col overflow-hidden">
        {/* 1. Minimal Sticky App Header (h-11) — Hidden on mobile (< lg) when inside a full-screen chat room conversation */}
        <header
          className={`${
            isMobileFullScreenChatRoom ? 'hidden lg:flex' : 'flex'
          } h-11 px-4 bg-[var(--bg-surface)]/95 backdrop-blur-md items-center justify-between gap-2 shrink-0`}
        >
          <h1 className="text-[17px] font-extrabold text-[var(--text-primary)] tracking-tight truncate">
            Community
          </h1>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="hub-discover-people-btn"
              onClick={() => setIsDiscoverOpen(true)}
              className="h-8 px-2 sm:px-2.5 rounded-full bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/60 text-[11.5px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              title="Discover anime fans & regional dub creators"
            >
              <Users className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span className="hidden sm:inline">Discover</span>
            </button>

            <button
              type="button"
              data-testid="hub-activity-btn"
              onClick={() => setIsActivityOpen(true)}
              className="relative h-8 w-8 sm:w-auto sm:px-2.5 rounded-full bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/60 text-[11.5px] font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
              title="Social Activity & Notifications"
              aria-label="Open Social Activity Center"
            >
              <Bell className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span className="hidden md:inline">Activity</span>
              {activityUnreadCount > 0 && (
                <span
                  data-testid="hub-activity-unread-badge"
                  className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9.5px] font-black leading-tight"
                >
                  {activityUnreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              data-testid="hub-dm-inbox-btn"
              onClick={() => setIsDmInboxOpen(true)}
              className="relative h-8 w-8 sm:w-auto sm:px-2.5 rounded-full bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/60 text-[11.5px] font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
              title="Private Direct Messages"
              aria-label="Open Private Direct Messages"
            >
              <Mail className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span className="hidden md:inline">DMs</span>
              {dmUnreadCount > 0 && (
                <span
                  data-testid="hub-dm-unread-badge"
                  className="px-1.5 py-0.2 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[9.5px] font-black leading-tight"
                >
                  {dmUnreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              data-testid="hub-own-handle-pill"
              onClick={() => handleOpenProfile(ownProfile.handle)}
              className="h-8 pl-1 pr-2.5 rounded-full bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Open your public @handle profile"
            >
              <span className="w-6 h-6 rounded-full bg-gradient-to-tr from-[var(--accent-primary)] to-fuchsia-500 p-[1.5px] shrink-0">
                <span className="w-full h-full rounded-full bg-[var(--bg-surface)] flex items-center justify-center text-[9.5px] font-extrabold text-[var(--accent-primary)] overflow-hidden">
                  {ownProfile.avatar ? (
                    <img
                      src={ownProfile.avatar}
                      alt={ownProfile.displayName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    ownProfile.displayName.slice(0, 2).toUpperCase()
                  )}
                </span>
              </span>
              <span className="text-[12px] font-bold text-[var(--text-primary)] max-w-[120px] truncate">
                @{ownProfile.handle}
              </span>
            </button>

            <button
              type="button"
              data-testid="hub-edit-handle-btn"
              onClick={() => setIsEditHandleOpen(true)}
              aria-label="Edit your @handle and profile"
              title="Customize your @handle"
              className="w-7 h-7 rounded-full hover:bg-[var(--bg-elevated)]/80 text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* 2. Edge-to-Edge Underline Tab Bar — Hidden on mobile (< lg) when inside a full-screen chat room conversation */}
        <nav
          role="tablist"
          aria-label="Community Hub sections"
          data-testid="community-hub-tabs"
          className={`${
            isMobileFullScreenChatRoom ? 'hidden lg:flex' : 'flex'
          } px-2 sm:px-4 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]/60 items-center justify-between sm:justify-start sm:gap-6 overflow-x-auto no-scrollbar shrink-0`}
        >
          {HUB_NAV_TABS.map((tab) => {
            const active = activeHubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`hub-tab-${tab.id}`}
                onClick={() => setActiveHubTab(tab.id)}
                className={`relative h-10 px-2.5 sm:px-1 text-[13px] whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'font-bold text-[var(--text-primary)]'
                    : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === 'rooms' && (
                  <span
                    aria-label="Live"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                  />
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 inset-x-1.5 sm:inset-x-0 h-[2.5px] rounded-full bg-[var(--accent-primary)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* 3. Active Sub-Tab Body */}
        {activeHubTab === 'rooms' ? (
          /* TAB 5: ROOMS (Modular 3-Column Desktop ChatWorkspace / Mobile Directory -> Full-Screen Conversation | Watch Parties) */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {roomsMode === 'chat' ? (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <LiveChat
                  user={user}
                  onSignInClick={onOpenAuth}
                  defaultRoom={selectedRoom}
                  onActiveRoomChange={setSelectedRoom}
                  onOpenUserProfile={handleOpenProfile}
                  animeCatalog={catalogList}
                  onSelectAnime={onSelectAnime}
                  onMobileConversationChange={setIsMobileRoomConversationOpen}
                  onOpenWatchParties={() => setRoomsMode('watchparty')}
                  onOpenDirectMessages={() => setIsDmInboxOpen(true)}
                  dmUnreadCount={dmUnreadCount}
                />
              </div>
            ) : (
              /* Watch Parties Companion Sync View */
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="px-3 py-2 bg-[var(--bg-surface)]/95 border-b border-[var(--border-subtle)]/60 flex items-center justify-between gap-2 shrink-0">
                  {roomsModeToggle}
                  <button
                    type="button"
                    data-testid="host-watch-party-btn"
                    onClick={() => setIsHostPartyModalOpen(true)}
                    className="h-8 px-3.5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Host a Watch Party</span>
                  </button>
                </div>

                <div
                  data-testid="watch-parties-view"
                  className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-4"
                >
                  {watchParties.length === 0 ? (
                    <div
                      data-testid="watch-parties-empty-state"
                      className="rounded-2xl bg-[var(--bg-elevated)]/45 border border-[var(--border-subtle)]/60 p-8 text-center flex flex-col items-center justify-center gap-3 my-4"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)]">
                        <Radio className="w-5 h-5" />
                      </div>
                      <div className="space-y-1 max-w-md">
                        <h3 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                          No Active Watch Parties Right Now
                        </h3>
                        <p className="text-[12.5px] text-[var(--text-secondary)]">
                          Host an official OTT sync room for Crunchyroll, JioHotstar, or Netflix India and watch regional dubs together with live episode chat.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsHostPartyModalOpen(true)}
                        className="mt-1 h-9 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Host a Watch Party</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Room Selector Strip */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {watchParties.map((wp) => {
                          const isSelected = wp.id === activeWatchParty?.id;
                          return (
                            <button
                              key={wp.id}
                              type="button"
                              onClick={() => setSelectedPartyId(wp.id)}
                              className={`p-3 rounded-2xl border text-left flex items-center gap-3 transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-[var(--bg-elevated)]/80 border-[var(--accent-primary)]/60 shadow-xs'
                                  : 'bg-[var(--bg-elevated)]/45 border-[var(--border-subtle)]/55 hover:border-[var(--accent-primary)]/35'
                              }`}
                            >
                              <AnimePosterThumb
                                catalogList={catalogList}
                                title={wp.animeTitle}
                                size="sm"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2 mb-0.5">
                                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-rose-500">
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                                    {wp.status}
                                  </span>
                                </div>
                                <div className="text-[13.5px] font-extrabold text-[var(--text-primary)] truncate">
                                  {wp.animeTitle}
                                </div>
                                <div className="text-[11.5px] text-[var(--text-secondary)] truncate">
                                  {wp.episodeLabel}
                                </div>
                                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                                  <span className="font-semibold text-[var(--accent-primary)] truncate">
                                    {wp.language} · {wp.platform}
                                  </span>
                                  <span
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenProfile(wp.hostHandle);
                                    }}
                                    className="font-semibold hover:text-[var(--accent-primary)] shrink-0"
                                  >
                                    @{wp.hostHandle}
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Active Watch Party Companion Console */}
                      {activeWatchParty && (
                        <div className="rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 space-y-3.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-[var(--border-subtle)]/50">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-[15.5px] font-extrabold text-[var(--text-primary)]">
                                  {activeWatchParty.title}
                                </h2>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[10px] font-bold text-emerald-500">
                                  Official OTT Sync
                                </span>
                              </div>
                              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                                {activeWatchParty.episodeLabel} · Hosted by{' '}
                                <button
                                  type="button"
                                  onClick={() => handleOpenProfile(activeWatchParty.hostHandle)}
                                  className="font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                                >
                                  @{activeWatchParty.hostHandle}
                                </button>
                              </p>
                            </div>

                            <a
                              href={activeWatchParty.watchUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-8 px-3.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0"
                            >
                              <span>Watch on {activeWatchParty.platform}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>

                          {/* Synced Playback Timer + Host-Only Sync Controls */}
                          <div className="p-3 rounded-xl bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)]/50 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-wrap">
                                {isCurrentUserPartyHost ? (
                                  <>
                                    <button
                                      type="button"
                                      data-testid="watch-party-play-toggle"
                                      onClick={() =>
                                        handleHostSyncUpdate({ isPlaying: !isPartyPlaying })
                                      }
                                      className="w-8 h-8 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] flex items-center justify-center cursor-pointer"
                                      aria-label={isPartyPlaying ? 'Pause sync timer' : 'Play sync timer'}
                                    >
                                      {isPartyPlaying ? (
                                        <Pause className="w-4 h-4" />
                                      ) : (
                                        <Play className="w-4 h-4" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleHostSyncUpdate({
                                          playbackSeconds: Math.max(0, activeWatchParty.elapsedSeconds - 15),
                                        })
                                      }
                                      className="h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/80 text-[10.5px] font-bold text-[var(--text-primary)] cursor-pointer"
                                      title="Rewind 15 seconds"
                                    >
                                      -15s
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleHostSyncUpdate({
                                          playbackSeconds: activeWatchParty.elapsedSeconds + 15,
                                        })
                                      }
                                      className="h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/80 text-[10.5px] font-bold text-[var(--text-primary)] cursor-pointer"
                                      title="Forward 15 seconds"
                                    >
                                      +15s
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleHostSyncUpdate({ playbackSeconds: 0, isPlaying: false })
                                      }
                                      aria-label="Reset sync timer"
                                      title="Reset to 00:00"
                                      className="w-7 h-7 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                    {activeWatchParty.isLiveD1 && (
                                      <button
                                        type="button"
                                        onClick={() => handleHostSyncUpdate({ isActive: false })}
                                        className="h-7 px-2.5 rounded-full bg-rose-500/12 hover:bg-rose-500/20 text-[10.5px] font-bold text-rose-500 inline-flex items-center gap-1 cursor-pointer"
                                        title="End Watch Party"
                                      >
                                        <Power className="w-3 h-3" />
                                        <span>End</span>
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <span className="h-7 px-2.5 rounded-full bg-[var(--bg-elevated)]/80 text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                                    <Lock className="w-3 h-3 text-[var(--accent-primary)]" />
                                    <span>Synced to @{activeWatchParty.hostHandle}</span>
                                  </span>
                                )}
                                <div>
                                  <div className="text-[13px] font-extrabold tabular-nums text-[var(--text-primary)]">
                                    {formatTimer(activeWatchParty.elapsedSeconds)} /{' '}
                                    {formatTimer(activeWatchParty.durationSeconds)}
                                  </div>
                                  <div className="text-[10.5px] text-[var(--text-secondary)]">
                                    Match your {activeWatchParty.platform} player to this time
                                  </div>
                                </div>
                              </div>

                              {/* Floating Emoji Reaction Bar */}
                              <div className="flex items-center gap-1">
                                {(['🔥', '😱', '😭', '👏'] as const).map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() =>
                                      setPartyReactions((prev) => ({
                                        ...prev,
                                        [emoji]: prev[emoji] + 1,
                                      }))
                                    }
                                    className="h-7 px-2 rounded-full bg-[var(--bg-elevated)]/75 hover:bg-[var(--bg-elevated)] text-[11px] font-semibold inline-flex items-center gap-1 transition-transform active:scale-95 cursor-pointer"
                                  >
                                    <span>{emoji}</span>
                                    {partyReactions[emoji] > 0 && (
                                      <span className="tabular-nums text-[10px] text-[var(--text-secondary)]">
                                        {partyReactions[emoji]}
                                      </span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="w-full h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[var(--accent-primary)] transition-all"
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.round(
                                      (activeWatchParty.elapsedSeconds /
                                        Math.max(1, activeWatchParty.durationSeconds)) *
                                        100
                                    )
                                  )}%`,
                                }}
                              />
                            </div>
                          </div>

                          {/* Live Companion Chat Stream */}
                          <div className="space-y-2">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                              Live Episode Reactions
                            </div>
                            <div className="max-h-44 overflow-y-auto divide-y divide-[var(--border-subtle)]/40 pr-1">
                              {activeWatchParty.messages.map((c) => (
                                <div
                                  key={c.id}
                                  className="py-2 flex items-start justify-between gap-2 text-[12.5px]"
                                >
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenProfile(c.handle)}
                                      className="font-bold text-[var(--accent-primary)] hover:underline mr-1.5 cursor-pointer"
                                    >
                                      @{c.handle}
                                    </button>
                                    <span className="text-[var(--text-primary)]">{c.text}</span>
                                  </div>
                                  <span className="text-[10px] font-mono text-[var(--text-secondary)] shrink-0">
                                    {c.timestamp}
                                  </span>
                                </div>
                              ))}
                            </div>

                            <form onSubmit={handleSendPartyComment} className="flex items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={partyCommentDraft}
                                onChange={(e) => setPartyCommentDraft(e.target.value)}
                                placeholder={`React at ${formatTimer(activeWatchParty.elapsedSeconds)}...`}
                                className="flex-1 h-9 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]/70 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-primary)]"
                              />
                              <button
                                type="submit"
                                className="h-9 px-4 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Send</span>
                              </button>
                            </form>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* SCROLLABLE STAGE FOR PULSE, FEED, ARENA, REQUESTS */
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* TAB 1: PULSE (Active Profile Strip + Honest Dub Radar Hero + Live Bento) */}
            {activeHubTab === 'pulse' && (
              <div data-testid="hub-pulse-view" className="pb-6">
                {/* Active Profile & Verified Creators Strip */}
                <div className="pt-3 pb-3 border-b border-[var(--border-subtle)]/50">
                  <div className="px-4 mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Community Profiles
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        data-testid="pulse-discover-people-btn"
                        onClick={() => setIsDiscoverOpen(true)}
                        className="text-[11px] font-semibold text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Users className="w-3 h-3" />
                        <span>Discover People</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditHandleOpen(true)}
                        className="text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
                      >
                        Edit @{ownProfile.handle}
                      </button>
                    </div>
                  </div>
                  <div className="px-4 flex items-center gap-3.5 overflow-x-auto no-scrollbar pb-0.5">
                    {[ownProfile, ...liveCreatorsList].map((creator) => {
                      const rankStyle = getRankBadgeColors(creator.rankTier);
                      return (
                        <button
                          key={creator.handle}
                          type="button"
                          data-testid={`creator-circle-${creator.handle}`}
                          onClick={() => handleOpenProfile(creator.handle)}
                          className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer w-[68px]"
                        >
                          <div
                            className={`w-[54px] h-[54px] rounded-full p-[2px] bg-gradient-to-tr ${rankStyle.storyRing} transition-transform group-hover:scale-105`}
                          >
                            <div className="w-full h-full rounded-full bg-[var(--bg-surface)] p-[2px] overflow-hidden">
                              <div className="w-full h-full rounded-full bg-[var(--bg-elevated)] flex items-center justify-center text-[13px] font-extrabold text-[var(--accent-primary)] overflow-hidden">
                                {creator.avatar ? (
                                  <img
                                    src={creator.avatar}
                                    alt={creator.displayName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span>{creator.displayName.slice(0, 2).toUpperCase()}</span>
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] w-full text-center truncate">
                            @{creator.handle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Responsive Bento Stage */}
                <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                  {/* Card 1: Regional Dub Radar & Official Channels (Honest Status Card — zero fake countdowns or fake reaction numbers) */}
                  <div className="lg:col-span-7 rounded-2xl bg-gradient-to-br from-[var(--accent-primary)]/12 via-[var(--bg-elevated)]/65 to-[var(--bg-elevated)]/35 border border-[var(--accent-primary)]/25 p-4 sm:p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                          <Radio className="w-3.5 h-3.5" />
                          <span>Regional Dub Radar</span>
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)]/85 border border-[var(--border-subtle)]/60 text-[11px] font-semibold text-[var(--text-secondary)]">
                          Tamil · Hindi · Telugu · Malayalam · Kannada · Bengali
                        </span>
                      </div>

                      <div className="space-y-1">
                        <h2 className="text-[17px] sm:text-[19px] font-extrabold text-[var(--text-primary)] leading-snug tracking-tight">
                          Live Regional Lounges &amp; Verified Dub Drop Alerts
                        </h2>
                        <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">
                          Track verified Indian OTT dub drops in #Dub Radar, join language lounges, or vote on the Most Wanted Dub Request board.
                        </p>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[var(--border-subtle)]/45 flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRoom('DubRadar');
                          setActiveHubTab('rooms');
                          setRoomsMode('chat');
                        }}
                        className="h-8 px-3.5 rounded-full bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <span>Open #Dub Radar</span>
                      </button>

                      <button
                        type="button"
                        data-testid="pulse-join-hype-room"
                        onClick={() => {
                          setActiveHubTab('rooms');
                          setRoomsMode('chat');
                        }}
                        className="h-8 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>Browse Chat Rooms</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Card 2: Featured Dub Battle Quick Poll (5 cols) */}
                  <div className="lg:col-span-5 rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 flex flex-col justify-between gap-3">
                    {featuredPoll ? (
                      <>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)] inline-flex items-center gap-1">
                              <Swords className="w-3.5 h-3.5" />
                              <span>Featured Dub Battle</span>
                            </span>
                            <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                              {featuredPoll.totalVotes.toLocaleString()} votes
                            </span>
                          </div>
                          <h3 className="text-[14.5px] font-extrabold text-[var(--text-primary)] leading-snug">
                            {featuredPoll.title}
                          </h3>
                        </div>

                        <div className="space-y-1.5">
                          {(() => {
                            const maxFeaturedVotes = Math.max(
                              ...featuredPoll.options.map((o) => o.votes),
                              1
                            );
                            return featuredPoll.options.map((opt) => {
                              const pct = Math.round(
                                (opt.votes / Math.max(1, featuredPoll.totalVotes)) * 100
                              );
                              const isVoted = featuredPoll.votedOptionId === opt.id;
                              const isLeading = opt.votes === maxFeaturedVotes && featuredPoll.totalVotes > 0;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => handleVotePoll(featuredPoll.id, opt.id)}
                                  className={`relative w-full px-3 py-2 rounded-xl border text-left overflow-hidden transition-all cursor-pointer ${
                                    isVoted
                                      ? 'border-[var(--accent-primary)] bg-[var(--bg-surface)]/85 shadow-[0_0_0_1px_var(--accent-primary)]'
                                      : isLeading
                                        ? 'border-[var(--accent-primary)]/35 bg-[var(--bg-surface)]/65 hover:border-[var(--accent-primary)]/60'
                                        : 'border-[var(--border-subtle)]/55 bg-[var(--bg-surface)]/55 hover:border-[var(--accent-primary)]/40'
                                  }`}
                                >
                                  <div
                                    className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                                      isLeading
                                        ? 'bg-[var(--accent-primary)]/18'
                                        : 'bg-[var(--accent-primary)]/10'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                  <div className="relative flex items-center justify-between gap-2 text-[12px]">
                                    <span className="font-bold text-[var(--text-primary)] truncate">
                                      {opt.label}{' '}
                                      <span className="text-[11px] font-normal text-[var(--text-secondary)]">
                                        · {opt.subtitle}
                                      </span>
                                    </span>
                                    <span className="font-extrabold text-[var(--accent-primary)] tabular-nums shrink-0">
                                      {pct}%
                                    </span>
                                  </div>
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col justify-between h-full gap-3">
                        <div className="space-y-1">
                          <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)] inline-flex items-center gap-1">
                            <Swords className="w-3.5 h-3.5" />
                            <span>Community Arena</span>
                          </span>
                          <h3 className="text-[14.5px] font-extrabold text-[var(--text-primary)]">
                            Regional Squads &amp; Iconic Dub Dialogues
                          </h3>
                          <p className="text-[12px] text-[var(--text-secondary)]">
                            Represent your regional anime squad and share your favorite localized dub quotes.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveHubTab('arena')}
                          className="self-start h-8 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
                        >
                          Explore Arena →
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Card 3: Regional Squad War Bar (7 cols) */}
                  <div className="lg:col-span-7 rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Crown className="w-4 h-4 text-amber-500" />
                        <h3 className="text-[14.5px] font-extrabold text-[var(--text-primary)]">
                          Regional Squad Faction Standings
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveHubTab('arena')}
                        className="text-[11.5px] font-bold text-[var(--accent-primary)] hover:underline cursor-pointer shrink-0"
                      >
                        Arena →
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {squads.map((sq, idx) => {
                        const isUserSquad = ownProfile.squadId === sq.id;
                        return (
                          <div
                            key={sq.id}
                            className={`p-2.5 rounded-xl transition-colors ${
                              isUserSquad
                                ? 'bg-[var(--bg-surface)]/90 ring-1 ring-[var(--accent-primary)]/50'
                                : 'bg-[var(--bg-surface)]/55'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[10.5px] font-bold">
                              <span style={{ color: sq.accentColor }}>#{idx + 1}</span>
                              {isUserSquad && (
                                <span className="text-[9.5px] text-emerald-400 font-bold">Joined</span>
                              )}
                            </div>
                            <div className="text-[12.5px] font-extrabold text-[var(--text-primary)] truncate mt-0.5">
                              {sq.name}
                            </div>
                            <div className="text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                              {sq.monthlyXp > 0 ? `${sq.monthlyXp.toLocaleString()} XP` : sq.language}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Card 4: Top Most Wanted Dub Spotlight or Honest CTA (5 cols) */}
                  <div className="lg:col-span-5 rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-amber-500">
                        Most Wanted Dub Board
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveHubTab('requests')}
                        className="text-[11.5px] font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        See all →
                      </button>
                    </div>

                    {topDubRequest ? (
                      <>
                        <div className="flex items-center gap-3 min-w-0">
                          <AnimePosterThumb
                            catalogList={catalogList}
                            title={topDubRequest.animeTitle}
                            size="md"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <h3 className="text-[15px] font-extrabold text-[var(--text-primary)] truncate">
                              {topDubRequest.animeTitle}
                            </h3>
                            <div className="text-[11.5px] text-[var(--text-secondary)] truncate">
                              <span className="font-semibold text-[var(--accent-primary)]">
                                {topDubRequest.targetLanguage} Dub
                              </span>{' '}
                              · {topDubRequest.preferredPlatform}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenProfile(topDubRequest.requestedByHandle)}
                              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] block cursor-pointer"
                            >
                              by @{topDubRequest.requestedByHandle}
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleToggleRequestUpvote(topDubRequest.id)}
                          className={`w-full h-8.5 rounded-full text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            topDubRequest.upvoted
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                              : 'bg-[var(--bg-surface)]/85 text-[var(--text-primary)] hover:bg-[var(--accent-primary)]/15 hover:text-[var(--accent-primary)]'
                          }`}
                        >
                          <ArrowBigUp className="w-4 h-4" />
                          <span>
                            {topDubRequest.upvoted ? 'Upvoted' : 'Upvote Request'} ·{' '}
                            {topDubRequest.upvotes.toLocaleString()}
                          </span>
                        </button>
                      </>
                    ) : (
                      <div className="space-y-2.5">
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          Submit and upvote anime titles you want officially dubbed in Tamil, Hindi, Telugu, Malayalam, Kannada, or Bengali.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveHubTab('requests');
                            setIsRequestModalOpen(true);
                          }}
                          className="h-8 px-3.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Request a Dub</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: FEED (Editorial Stream — Feed Mode Switcher + Category Chips + Honest Empty States + Bottom-Right FAB) */}
            {activeHubTab === 'feed' && (
              <div data-testid="hub-feed-view" className="pb-20">
                {/* Instagram / X-Style Feed Mode Switcher (For You | Following | Trending | Dub Updates) */}
                <div
                  role="tablist"
                  aria-label="Feed stream modes"
                  data-testid="hub-feed-mode-tabs"
                  className="px-4 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]/55 flex items-center justify-between sm:justify-start sm:gap-5 overflow-x-auto no-scrollbar"
                >
                  {FEED_MODE_TABS.map((mode) => {
                    const active = feedMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`feed-mode-${mode.id}`}
                        onClick={() => setFeedMode(mode.id)}
                        className={`relative h-9.5 px-2 sm:px-1 text-[12.5px] whitespace-nowrap inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                          active
                            ? 'font-extrabold text-[var(--text-primary)]'
                            : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{mode.label}</span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-0 inset-x-1 sm:inset-x-0 h-[2px] rounded-full bg-[var(--accent-primary)]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Category Filter Chips */}
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)]/55 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {FEED_FILTERS.map((f) => {
                    const active = feedFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFeedFilter(f.id)}
                        className={`h-7.5 px-3 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                          active
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                            : 'bg-[var(--bg-elevated)]/65 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>

                {filteredFeedPosts.length === 0 ? (
                  feedMode === 'following' ? (
                    <div
                      data-testid="hub-following-feed-empty-state"
                      className="p-8 my-6 mx-4 rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/60 text-center flex flex-col items-center justify-center gap-3"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)]">
                        <Users className="w-5 h-5" />
                      </div>
                      <div className="space-y-1 max-w-md">
                        <h3 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                          Follow anime fans &amp; creators to build your Following feed
                        </h3>
                        <p className="text-[12.5px] text-[var(--text-secondary)]">
                          Posts from people you follow appear here in chronological order. Discover regional dub fans who share your language and anime taste.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 mt-1 flex-wrap justify-center">
                        <button
                          type="button"
                          data-testid="following-empty-discover-btn"
                          onClick={() => setIsDiscoverOpen(true)}
                          className="h-9 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Users className="w-4 h-4" />
                          <span>Discover People</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFeedMode('for_you')}
                          className="h-9 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Browse For You
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      data-testid="hub-feed-empty-state"
                      className="p-8 my-6 mx-4 rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/60 text-center flex flex-col items-center justify-center gap-3"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)]">
                        <MessageCircle className="w-5 h-5" />
                      </div>
                      <div className="space-y-1 max-w-md">
                        <h3 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                          No Community Posts Yet
                        </h3>
                        <p className="text-[12.5px] text-[var(--text-secondary)]">
                          Share a regional dub review, verified Dub Intel update, S-tier ranking, or recommendation request with the community.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <button
                          type="button"
                          onClick={() => setIsNewPostModalOpen(true)}
                          className="h-9 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Start the first discussion</span>
                        </button>
                        <button
                          type="button"
                          onClick={reloadFeedAndRequests}
                          className="h-9 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Retry
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]/60">
                    {filteredFeedPosts.map((post) => {
                      const rankStyle = getRankBadgeColors(post.authorRank);
                      const isSpoilerHidden = post.isSpoiler && !revealedPostSpoilers[post.id];
                      const isCommentsOpen = expandedCommentsPostId === post.id;

                      return (
                        <article
                          key={post.id}
                          data-testid="hub-feed-post-card"
                          className="px-4 py-4 space-y-2.5 hover:bg-[var(--bg-elevated)]/20 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => handleOpenProfile(post.authorHandle)}
                                className={`w-9 h-9 rounded-full p-[1.5px] bg-gradient-to-tr ${rankStyle.storyRing} shrink-0 cursor-pointer`}
                              >
                                <span className="w-full h-full rounded-full bg-[var(--bg-surface)] flex items-center justify-center text-[11px] font-extrabold text-[var(--text-primary)]">
                                  {post.authorName.slice(0, 2).toUpperCase()}
                                </span>
                              </button>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap leading-tight">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenProfile(post.authorHandle)}
                                    className="text-[13.5px] font-extrabold text-[var(--text-primary)] hover:text-[var(--accent-primary)] truncate cursor-pointer"
                                  >
                                    @{post.authorHandle}
                                  </button>
                                  {post.authorIsVerified && (
                                    <CheckCircle2
                                      className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0"
                                      aria-label="Verified Creator"
                                    />
                                  )}
                                  <span
                                    className={`text-[10.5px] font-bold ${rankStyle.text}`}
                                  >
                                    {post.authorRank}
                                  </span>
                                  <span className="text-[11.5px] text-[var(--text-secondary)]">
                                    · {post.timestamp}
                                  </span>
                                </div>
                                <div className="text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5">
                                  {post.authorSquad} · {post.authorFlair}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row items-end sm:items-center gap-0.5 sm:gap-1.5 shrink-0">
                              <span className="text-[11px] font-semibold text-[var(--accent-primary)] whitespace-nowrap">
                                {post.category}
                              </span>
                              {post.intelStatus && (
                                user?.isAdmin ? (
                                  <select
                                    aria-label="Admin Dub Intel verification status"
                                    value={post.intelStatus === 'OFFICIAL VERIFIED' ? 'OFFICIAL_VERIFIED' : post.intelStatus}
                                    onChange={(e) =>
                                      handleAdminUpdateIntelStatus(
                                        post.id,
                                        e.target.value as 'RUMOR' | 'LIKELY' | 'OFFICIAL_VERIFIED'
                                      )
                                    }
                                    className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--accent-primary)]/40 cursor-pointer focus:outline-none"
                                  >
                                    <option value="RUMOR">RUMOR</option>
                                    <option value="LIKELY">LIKELY</option>
                                    <option value="OFFICIAL_VERIFIED">OFFICIAL VERIFIED</option>
                                  </select>
                                ) : (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold whitespace-nowrap ${
                                      post.intelStatus === 'OFFICIAL VERIFIED'
                                        ? 'bg-emerald-500/12 text-emerald-500'
                                        : post.intelStatus === 'LIKELY'
                                          ? 'bg-sky-500/12 text-sky-500'
                                          : 'bg-amber-500/12 text-amber-500'
                                    }`}
                                  >
                                    {post.intelStatus}
                                  </span>
                                )
                              )}
                            </div>
                          </div>

                          <div className="pl-0 sm:pl-[46px] space-y-2">
                            <div className="space-y-1">
                              <h3 className="text-[15px] font-bold text-[var(--text-primary)] leading-snug">
                                {post.title}
                              </h3>

                              {isSpoilerHidden ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedPostSpoilers((prev) => ({ ...prev, [post.id]: true }))
                                  }
                                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)]/60 border border-amber-500/30 text-left flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <div className="flex items-center gap-2 text-[12px] font-semibold text-amber-500">
                                    <EyeOff className="w-4 h-4 shrink-0" />
                                    <span>Spoiler Tagged — Tap to reveal discussion</span>
                                  </div>
                                  <Eye className="w-4 h-4 text-[var(--text-secondary)]" />
                                </button>
                              ) : (
                                <p className="text-[13.5px] text-[var(--text-secondary)] leading-relaxed">
                                  {post.body}
                                </p>
                              )}
                            </div>

                            {post.attachedAnime && (
                              <div
                                onClick={() => {
                                  const found = catalogList.find(
                                    (a) =>
                                      String(a.id) === String(post.attachedAnime?.id) ||
                                      a.title?.toLowerCase() ===
                                        post.attachedAnime?.title.toLowerCase()
                                  );
                                  if (found && onSelectAnime) onSelectAnime(found);
                                }}
                                className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/55 border border-[var(--border-subtle)]/55 hover:border-[var(--accent-primary)]/50 flex items-center justify-between gap-3 cursor-pointer transition-colors"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <AnimePosterThumb
                                    catalogList={catalogList}
                                    id={post.attachedAnime.id}
                                    title={post.attachedAnime.title}
                                    size="md"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                                      {post.attachedAnime.title}
                                    </div>
                                    <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5 truncate">
                                      <span className="font-semibold text-[var(--accent-primary)]">
                                        {post.attachedAnime.language}
                                      </span>{' '}
                                      · {post.attachedAnime.platform}
                                    </div>
                                  </div>
                                </div>
                                <ChevronRight className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                              </div>
                            )}

                            {post.tierList && (
                              <div className="rounded-xl bg-[var(--bg-elevated)]/45 border border-[var(--border-subtle)]/55 overflow-hidden divide-y divide-[var(--border-subtle)]/50">
                                {(
                                  [
                                    { tier: 'S', color: '#F43F5E', items: post.tierList.S },
                                    { tier: 'A', color: '#F59E0B', items: post.tierList.A },
                                    { tier: 'B', color: '#10B981', items: post.tierList.B },
                                    { tier: 'C', color: '#38BDF8', items: post.tierList.C },
                                  ] as const
                                ).map((row) => (
                                  <div key={row.tier} className="flex items-stretch">
                                    <div
                                      className="w-9 shrink-0 flex items-center justify-center text-[12px] font-black text-white"
                                      style={{ backgroundColor: row.color }}
                                    >
                                      {row.tier}
                                    </div>
                                    <div className="p-2 flex flex-wrap gap-1.5 items-center">
                                      {row.items.map((item) => (
                                        <span
                                          key={item}
                                          className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)]/85 text-[11.5px] font-semibold text-[var(--text-primary)]"
                                        >
                                          {item}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="pt-1 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => handleTogglePostUpvote(post.id)}
                                  className={`h-8 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    post.upvoted
                                      ? 'bg-[var(--accent-primary)]/14 text-[var(--accent-primary)]'
                                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <ArrowBigUp className="w-4 h-4" />
                                  <span className="tabular-nums">{post.upvotes}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCommentsPostId((prev) =>
                                      prev === post.id ? null : post.id
                                    )
                                  }
                                  className={`h-8 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    isCommentsOpen
                                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  <span className="tabular-nums">{post.comments.length}</span>
                                </button>

                                {(['🔥', '❤️', '😂'] as const).map((emoji) => {
                                  const entry = post.reactions[emoji] || { count: 0, reacted: false };
                                  return (
                                    <button
                                      key={emoji}
                                      type="button"
                                      onClick={() => handleTogglePostReaction(post.id, emoji)}
                                      className={`h-8 px-2 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                        entry.reacted
                                          ? 'bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70'
                                      }`}
                                    >
                                      <span>{emoji}</span>
                                      <span className="tabular-nums text-[11px]">
                                        {entry.count}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`save-post-btn-${post.id}`}
                                  aria-label={
                                    post.isSaved ? 'Remove post from Bookmarks' : 'Save post to Bookmarks'
                                  }
                                  title={post.isSaved ? 'Saved in Bookmarks' : 'Save post'}
                                  onClick={() => handleToggleSavePost(post.id)}
                                  className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                                    post.isSaved
                                      ? 'bg-[var(--accent-primary)]/14 text-[var(--accent-primary)]'
                                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <Bookmark
                                    className={`w-3.5 h-3.5 ${post.isSaved ? 'fill-current' : ''}`}
                                  />
                                </button>

                                <button
                                  type="button"
                                  aria-label={`Share post by @${post.authorHandle}`}
                                  onClick={() =>
                                    onShowToast?.(`Post link copied (@${post.authorHandle})`, 'success')
                                  }
                                  className="w-8 h-8 rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)] inline-flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {isCommentsOpen && (
                              <div className="pt-2.5 border-t border-[var(--border-subtle)]/50 space-y-2">
                                {post.comments.map((c) => (
                                  <div
                                    key={c.id}
                                    className={`p-2.5 rounded-xl text-[12.5px] space-y-1 ${
                                      c.isBestPick
                                        ? 'bg-amber-500/10 border border-amber-500/35'
                                        : 'bg-[var(--bg-elevated)]/45'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleOpenProfile(c.authorHandle)}
                                          className="font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                                        >
                                          @{c.authorHandle}
                                        </button>
                                        <span className="text-[10.5px] text-[var(--text-secondary)]">
                                          · {c.timestamp}
                                        </span>
                                      </div>

                                      {post.category === 'Recommend Me' && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleBestPick(post.id, c.id)}
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                            c.isBestPick
                                              ? 'bg-amber-400 text-slate-950'
                                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-amber-500'
                                          }`}
                                        >
                                          <Trophy className="w-3 h-3" />
                                          <span>{c.isBestPick ? 'Best Pick (+25 XP)' : 'Best Pick'}</span>
                                        </button>
                                      )}
                                    </div>
                                    <p className="text-[var(--text-primary)] leading-relaxed">{c.text}</p>
                                  </div>
                                ))}

                                <div className="flex items-center gap-2 pt-1">
                                  <input
                                    type="text"
                                    value={commentDrafts[post.id] || ''}
                                    onChange={(e) =>
                                      setCommentDrafts((prev) => ({
                                        ...prev,
                                        [post.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={`Reply as @${ownProfile.handle}...`}
                                    className="flex-1 h-8.5 px-3.5 rounded-full bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)]/60 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleAddFeedComment(post.id)}
                                    className="h-8.5 px-3.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11.5px] font-bold cursor-pointer shrink-0"
                                  >
                                    Reply
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: ARENA (Compact 2×2 Squads, Live Polls & Editorial Quote Dialogues) */}
            {activeHubTab === 'arena' && (
              <div data-testid="hub-arena-view" className="p-4 space-y-6 pb-8">
                {/* Section 1: Compact 2×2 Regional Squads Faction Grid */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Crown className="w-4 h-4 text-amber-500" />
                      <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                        Regional Squads
                      </h2>
                    </div>
                    <span className="text-[11.5px] text-[var(--text-secondary)]">
                      Active:{' '}
                      <strong className="text-[var(--accent-primary)]">{ownProfile.squadName}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {squads.map((sq, idx) => {
                      const joined = ownProfile.squadId === sq.id;
                      return (
                        <div
                          key={sq.id}
                          style={{
                            backgroundImage: `linear-gradient(145deg, ${sq.accentColor}1A 0%, transparent 65%)`,
                          }}
                          className={`rounded-2xl p-3 border flex flex-col justify-between gap-2.5 transition-all ${
                            joined
                              ? 'bg-[var(--bg-elevated)]/70 border-[var(--accent-primary)]/60 shadow-xs'
                              : 'bg-[var(--bg-elevated)]/45 border-[var(--border-subtle)]/55'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span
                                className="text-[11px] font-black tracking-tight"
                                style={{ color: sq.accentColor }}
                              >
                                #{idx + 1}
                              </span>
                              {idx === 0 && (
                                <Crown className="w-3.5 h-3.5 text-amber-500" />
                              )}
                            </div>
                            <h3 className="text-[14px] font-extrabold text-[var(--text-primary)] leading-tight truncate">
                              {sq.name}
                            </h3>
                            <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                              {sq.monthlyXp > 0 ? (
                                <>
                                  <span className="font-bold text-[var(--text-primary)]">
                                    {sq.monthlyXp.toLocaleString()} XP
                                  </span>{' '}
                                  · {sq.membersCount.toLocaleString()}
                                </>
                              ) : (
                                <span>{sq.language} Dub Faction</span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            data-testid={`join-squad-${sq.language.toLowerCase()}`}
                            onClick={() => handleJoinSquad(sq.id, sq.name, sq.flairLabel)}
                            className={`self-start h-7 px-3 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                              joined
                                ? 'bg-emerald-500/14 text-emerald-500'
                                : 'bg-[var(--bg-surface)]/90 text-[var(--text-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-on-primary)]'
                            }`}
                          >
                            {joined ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Active ✓</span>
                              </>
                            ) : (
                              <span>Join</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Section 2: Dub Battles & Live Polls */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Swords className="w-4 h-4 text-[var(--accent-primary)]" />
                      <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                        Dub Battles &amp; Polls
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {user?.isAdmin && (
                        <button
                          type="button"
                          data-testid="admin-create-poll-btn"
                          onClick={() => setIsAdminPollModalOpen(true)}
                          className="h-7 px-3 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>New Poll</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {arenaPolls.length === 0 ? (
                    <div className="rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/55 p-6 text-center space-y-1.5">
                      <p className="text-[13.5px] font-bold text-[var(--text-primary)]">
                        No Active Dub Battle Polls
                      </p>
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Live community polls appear here when scheduled by moderators.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {arenaPolls.map((poll) => {
                        const maxVotes = Math.max(...poll.options.map((o) => o.votes), 1);
                        return (
                          <div
                            key={poll.id}
                            className="rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                                {poll.category} · {poll.languageTag}
                              </span>
                              <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                                {poll.totalVotes.toLocaleString()} votes
                              </span>
                            </div>
                            <h3 className="text-[14.5px] font-extrabold text-[var(--text-primary)] leading-snug">
                              {poll.title}
                            </h3>
                            <div className="space-y-1.5">
                              {poll.options.map((opt) => {
                                const pct = Math.round(
                                  (opt.votes / Math.max(1, poll.totalVotes)) * 100
                                );
                                const isLeading = opt.votes === maxVotes && poll.totalVotes > 0;
                                const isVoted = poll.votedOptionId === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => handleVotePoll(poll.id, opt.id)}
                                    className={`relative w-full px-3 py-2.5 rounded-xl border text-left overflow-hidden transition-all cursor-pointer ${
                                      isVoted
                                        ? 'border-[var(--accent-primary)] bg-[var(--bg-surface)]/85 shadow-[0_0_0_1px_var(--accent-primary)]'
                                        : isLeading
                                          ? 'border-[var(--accent-primary)]/40 bg-[var(--bg-surface)]/70'
                                          : 'border-[var(--border-subtle)]/55 bg-[var(--bg-surface)]/55 hover:border-[var(--accent-primary)]/40'
                                    }`}
                                  >
                                    <div
                                      className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                                        isLeading
                                          ? 'bg-[var(--accent-primary)]/18'
                                          : 'bg-[var(--accent-primary)]/10'
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                    <div className="relative flex items-center justify-between gap-2 text-[12px]">
                                      <div className="min-w-0">
                                        <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                                          <span className="truncate">{opt.label}</span>
                                          {isLeading && (
                                            <span className="text-[9.5px] font-extrabold text-amber-500 uppercase tracking-wider shrink-0">
                                              Leading
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                          {opt.subtitle}
                                        </div>
                                      </div>
                                      <span className="font-extrabold text-[var(--accent-primary)] tabular-nums shrink-0">
                                        {pct}%
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section 3: Voice Artist Dream Fan-Cast & Editorial Iconic Dub Dialogues */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-6 space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <Mic className="w-4 h-4 text-[var(--accent-primary)]" />
                      <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                        Dream Fan-Cast
                      </h2>
                    </div>

                    {dreamCasts.length === 0 ? (
                      <div className="rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/55 p-6 text-center space-y-1">
                        <p className="text-[13px] font-bold text-[var(--text-primary)]">
                          No Active Fan-Cast Polls
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          Voice cast polls will appear here when new regional dubs are announced.
                        </p>
                      </div>
                    ) : (
                      dreamCasts.map((dc) => {
                        const totalCastVotes = dc.options.reduce((sum, c) => sum + c.votes, 0) || 1;
                        const maxCastVotes = Math.max(...dc.options.map((c) => c.votes), 1);
                        return (
                          <div
                            key={dc.id}
                            className="rounded-2xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)]/55 p-4 space-y-2.5"
                          >
                            <div>
                              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                                {dc.targetLanguage} · {dc.animeTitle}
                              </span>
                              <h3 className="text-[14.5px] font-extrabold text-[var(--text-primary)] mt-0.5">
                                Who should voice {dc.characterName}?
                              </h3>
                            </div>

                            <div className="space-y-1.5">
                              {dc.options.map((cand) => {
                                const isPicked = dc.votedActorId === cand.id;
                                const isLeading = cand.votes === maxCastVotes;
                                const pct = Math.round((cand.votes / totalCastVotes) * 100);
                                return (
                                  <button
                                    key={cand.id}
                                    type="button"
                                    onClick={() => handleVoteDreamCast(dc.id, cand.id)}
                                    className={`relative w-full px-3 py-2 rounded-xl border text-left overflow-hidden flex items-center justify-between text-[12px] transition-all cursor-pointer ${
                                      isPicked
                                        ? 'bg-[var(--bg-surface)]/85 border-[var(--accent-primary)] shadow-[0_0_0_1px_var(--accent-primary)]'
                                        : isLeading
                                          ? 'bg-[var(--bg-surface)]/70 border-[var(--accent-primary)]/35'
                                          : 'bg-[var(--bg-surface)]/55 border-[var(--border-subtle)]/55 hover:border-[var(--accent-primary)]/40'
                                    }`}
                                  >
                                    <div
                                      className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                                        isLeading
                                          ? 'bg-[var(--accent-primary)]/16'
                                          : 'bg-[var(--accent-primary)]/8'
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                    <div className="relative min-w-0 pr-2">
                                      <div className="font-bold text-[var(--text-primary)] truncate">
                                        {cand.actorName}
                                      </div>
                                      <div className="text-[10.5px] text-[var(--text-secondary)] truncate">
                                        {cand.knownFor}
                                      </div>
                                    </div>
                                    <span className="relative font-extrabold text-[var(--accent-primary)] tabular-nums shrink-0">
                                      {pct}%
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Iconic Dub Dialogues Wall */}
                  <div className="lg:col-span-6 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Quote className="w-4 h-4 text-[var(--accent-primary)]" />
                        <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                          Iconic Dub Dialogues
                        </h2>
                      </div>
                      <button
                        type="button"
                        data-testid="share-dialogue-btn"
                        onClick={() => {
                          if (!user?.id) {
                            onShowToast?.('Sign in to share an iconic dub dialogue.', 'info');
                            onOpenAuth?.();
                            return;
                          }
                          setIsDialogueModalOpen(true);
                        }}
                        className="h-7 px-3 rounded-full bg-[var(--bg-elevated)]/80 hover:bg-[var(--accent-primary)]/15 text-[11px] font-bold text-[var(--accent-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Share Quote</span>
                      </button>
                    </div>

                    {dialogues.length === 0 ? (
                      <div className="rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/55 p-6 text-center space-y-2">
                        <p className="text-[13px] font-bold text-[var(--text-primary)]">
                          No Iconic Dub Dialogues Shared Yet
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          Share your favorite localized Tamil, Hindi, Telugu, or Malayalam anime dub lines.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {dialogues.map((dlg) => (
                          <div
                            key={dlg.id}
                            className="border-l-2 border-[var(--accent-primary)] rounded-r-2xl bg-[var(--bg-elevated)]/45 pl-3.5 pr-3 py-3 space-y-1.5"
                          >
                            <p className="text-[13.5px] font-bold italic text-[var(--text-primary)] leading-relaxed">
                              &ldquo;{dlg.quoteNative}&rdquo;
                            </p>
                            <p className="text-[11.5px] text-[var(--text-secondary)]">
                              {dlg.quoteTranslit}
                            </p>
                            <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
                              <div className="text-[var(--text-secondary)] min-w-0 truncate">
                                <strong className="text-[var(--text-primary)]">
                                  {dlg.characterName}
                                </strong>{' '}
                                · {dlg.animeTitle} ({dlg.language}) ·{' '}
                                <button
                                  type="button"
                                  onClick={() => handleOpenProfile(dlg.submittedByHandle)}
                                  className="font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                                >
                                  @{dlg.submittedByHandle}
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleToggleDialogueUpvote(dlg.id)}
                                className={`h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                                  dlg.upvoted
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                                    : 'bg-[var(--bg-surface)]/80 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <ArrowBigUp className="w-3.5 h-3.5" />
                                <span className="tabular-nums">{dlg.upvotes}</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: REQUESTS (Edge-to-Edge Chips + Honest Empty State + Leaderboard Rows) */}
            {activeHubTab === 'requests' && (
              <div data-testid="hub-requests-view" className="pb-20">
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)]/55 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {REQUEST_LANG_FILTERS.map((lang) => {
                    const active = requestLangFilter === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setRequestLangFilter(lang)}
                        className={`h-7.5 px-3 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                          active
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                            : 'bg-[var(--bg-elevated)]/65 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>

                {filteredDubRequests.length === 0 ? (
                  <div
                    data-testid="hub-requests-empty-state"
                    className="p-8 my-6 mx-4 rounded-2xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/60 text-center flex flex-col items-center justify-center gap-3"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)]">
                      <ArrowBigUp className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 max-w-md">
                      <h3 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                        No Dub Requests Yet
                      </h3>
                      <p className="text-[12.5px] text-[var(--text-secondary)]">
                        Request an anime you want officially dubbed in Tamil, Hindi, Telugu, Malayalam, Kannada, or Bengali and rally community upvotes.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <button
                        type="button"
                        onClick={() => setIsRequestModalOpen(true)}
                        className="h-9 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Request a Dub</span>
                      </button>
                      <button
                        type="button"
                        onClick={reloadFeedAndRequests}
                        className="h-9 px-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]/60">
                    {filteredDubRequests.map((req, index) => (
                      <div
                        key={req.id}
                        data-testid="dub-request-card"
                        className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/20 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-black tabular-nums shrink-0 ${
                              index === 0
                                ? 'bg-amber-400/20 text-amber-500 ring-1 ring-amber-400/45'
                                : index === 1
                                  ? 'bg-slate-400/20 text-slate-400 ring-1 ring-slate-400/40'
                                  : index === 2
                                    ? 'bg-orange-500/18 text-orange-500 ring-1 ring-orange-500/40'
                                    : 'bg-[var(--bg-elevated)]/70 text-[var(--text-secondary)]'
                            }`}
                          >
                            #{index + 1}
                          </div>

                          <AnimePosterThumb
                            catalogList={catalogList}
                            title={req.animeTitle}
                            size="sm"
                          />

                          <div className="min-w-0 flex-1">
                            <h3 className="text-[14px] font-extrabold text-[var(--text-primary)] truncate">
                              {req.animeTitle}
                            </h3>
                            <p className="text-[12px] text-[var(--text-secondary)] line-clamp-1 mt-0.5">
                              {req.reason}
                            </p>
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] mt-1 truncate">
                              <span className="font-semibold text-[var(--accent-primary)] shrink-0">
                                {req.targetLanguage} Dub
                              </span>
                              <span>·</span>
                              <span className="truncate">{req.preferredPlatform}</span>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => handleOpenProfile(req.requestedByHandle)}
                                className="font-semibold hover:text-[var(--accent-primary)] truncate cursor-pointer"
                              >
                                @{req.requestedByHandle}
                              </button>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          data-testid="dub-request-upvote-btn"
                          onClick={() => handleToggleRequestUpvote(req.id)}
                          className={`min-w-[54px] py-1.5 px-2.5 rounded-xl text-[11.5px] font-extrabold flex flex-col items-center justify-center shrink-0 transition-all active:scale-95 cursor-pointer ${
                            req.upvoted
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
                              : 'bg-[var(--bg-elevated)]/75 text-[var(--text-primary)] hover:bg-[var(--accent-primary)]/15 hover:text-[var(--accent-primary)]'
                          }`}
                        >
                          <ArrowBigUp className="w-4 h-4 -mb-0.5" />
                          <span className="tabular-nums">{req.upvotes.toLocaleString()}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Native Bottom-Right Floating Action Button (FAB +) for Feed & Requests */}
        {activeHubTab === 'feed' && (
          <button
            type="button"
            data-testid="hub-new-post-btn"
            aria-label="New Post"
            title="Create a new post"
            onClick={() => setIsNewPostModalOpen(true)}
            className="absolute bottom-4 right-4 lg:bottom-6 lg:right-6 z-20 w-12 h-12 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] shadow-[0_8px_24px_rgba(124,92,255,0.42)] flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-6 h-6 stroke-[2.5]" />
          </button>
        )}

        {activeHubTab === 'requests' && (
          <button
            type="button"
            data-testid="open-request-dub-modal-btn"
            aria-label="Request Dub"
            title="Request an Indian dub"
            onClick={() => setIsRequestModalOpen(true)}
            className="absolute bottom-4 right-4 lg:bottom-6 lg:right-6 z-20 w-12 h-12 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] shadow-[0_8px_24px_rgba(124,92,255,0.42)] flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-6 h-6 stroke-[2.5]" />
          </button>
        )}
      </div>

      {/* Modal 1: Redesigned Phase A Social Profile Page (/u/:handle) */}
      {selectedProfileHandle && (
        <div className="fixed inset-0 z-[90] bg-[var(--bg-canvas)]/95 backdrop-blur-md overflow-y-auto p-0 sm:p-4 text-[var(--text-primary)]">
          <div className="max-w-[820px] mx-auto">
            <SocialProfilePage
              targetHandle={selectedProfileHandle}
              ownProfile={ownProfile}
              currentUser={user}
              catalogChoices={catalogChoices}
              onClose={handleCloseProfile}
              onSelectProfile={(handle) => handleOpenProfile(handle)}
              onOpenDiscoverPeople={() => {
                handleCloseProfile();
                setIsDiscoverOpen(true);
              }}
              onOwnProfileUpdated={(updated) => {
                setOwnProfile(updated);
                saveOwnCommunityProfile(updated, user);
              }}
              onSelectAnime={(animeTitleOrSlug) => {
                handleCloseProfile();
                if (!onSelectAnime) return;
                const found = catalogList.find(
                  (a) =>
                    String(a.id) === String(animeTitleOrSlug) ||
                    String(a.slug || '').toLowerCase() === animeTitleOrSlug.toLowerCase() ||
                    String(a.title || '').toLowerCase() === animeTitleOrSlug.toLowerCase()
                );
                if (found) {
                  onSelectAnime(found);
                } else {
                  onSelectAnime({ title: animeTitleOrSlug });
                }
              }}
              onRequireSignIn={onOpenAuth}
              onMessageUser={(handle) => {
                handleCloseProfile();
                setDmTargetHandle(handle);
                setIsDmInboxOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Modal 2: Edit Own Social Profile & @handle Modal */}
      {isEditHandleOpen && (
        <EditSocialProfileModal
          isOpen={isEditHandleOpen}
          profile={ownProfile}
          catalogChoices={catalogChoices}
          onClose={() => setIsEditHandleOpen(false)}
          onSaved={(updated) => {
            const saved = saveOwnCommunityProfile(updated, user);
            setOwnProfile(saved);
            onShowToast?.(`Saved @${saved.handle} community profile!`, 'success');
          }}
        />
      )}

      {/* Modal 2B: Discover People Directory Modal */}
      {isDiscoverOpen && (
        <div
          data-testid="discover-people-modal"
          className="fixed inset-0 z-[95] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 text-[var(--text-primary)]"
          onClick={() => setIsDiscoverOpen(false)}
        >
          <div
            className="w-full sm:max-w-[680px] max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)]"
            onClick={(e) => e.stopPropagation()}
          >
            <DiscoverPeopleView
              isModal
              isAuthenticated={Boolean(user?.id)}
              onRequireSignIn={onOpenAuth}
              onSelectProfile={(handle) => {
                setIsDiscoverOpen(false);
                handleOpenProfile(handle);
              }}
              onClose={() => setIsDiscoverOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Modal 3: "+ New Post" Feed Creation Modal */}
      {isNewPostModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create Community Post"
          data-testid="new-feed-post-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleCreateNewPost}
            className="w-full sm:max-w-[500px] max-h-[90dvh] sm:rounded-2xl rounded-t-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                Create Community Post (@{ownProfile.handle})
              </h2>
              <button
                type="button"
                onClick={() => setIsNewPostModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Post Category
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(['Hot Takes', 'Dub Intel', 'Tier Lists', 'Recommend Me'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setNewPostCategory(cat)}
                      className={`h-8 px-2.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                        newPostCategory === cat
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {newPostCategory === 'Dub Intel' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                    Intel Verification Tag
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['RUMOR', 'LIKELY', 'OFFICIAL VERIFIED'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setNewPostIntelStatus(st)}
                        className={`h-8 px-2 rounded-xl border text-[10px] font-extrabold cursor-pointer ${
                          newPostIntelStatus === st
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Headline
                </label>
                <input
                  type="text"
                  required
                  value={newPostTitle}
                  onChange={(e) => setNewPostTitle(e.target.value)}
                  placeholder="e.g., Solo Leveling S2 Tamil Dub voice direction is peak!"
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Discussion Details
                </label>
                <textarea
                  rows={3}
                  required
                  value={newPostBody}
                  onChange={(e) => setNewPostBody(e.target.value)}
                  placeholder="Share your thoughts, dub review, or recommendation request..."
                  className="w-full p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] resize-none"
                />
              </div>

              {newPostCategory === 'Tier Lists' && (
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-hover)]">
                    Quick Tier List Builder (Comma-separated titles)
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded bg-rose-500 text-white font-black text-[12px] flex items-center justify-center shrink-0">
                      S
                    </span>
                    <input
                      type="text"
                      value={newPostTierS}
                      onChange={(e) => setNewPostTierS(e.target.value)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded bg-amber-500 text-white font-black text-[12px] flex items-center justify-center shrink-0">
                      A
                    </span>
                    <input
                      type="text"
                      value={newPostTierA}
                      onChange={(e) => setNewPostTierA(e.target.value)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded bg-emerald-500 text-white font-black text-[12px] flex items-center justify-center shrink-0">
                      B
                    </span>
                    <input
                      type="text"
                      value={newPostTierB}
                      onChange={(e) => setNewPostTierB(e.target.value)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded bg-sky-500 text-white font-black text-[12px] flex items-center justify-center shrink-0">
                      C
                    </span>
                    <input
                      type="text"
                      value={newPostTierC}
                      onChange={(e) => setNewPostTierC(e.target.value)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setNewPostIsSpoiler((p) => !p)}
                  className={`h-8 px-3 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                    newPostIsSpoiler
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>{newPostIsSpoiler ? 'Spoiler Blur Enabled' : 'Tag as Spoiler'}</span>
                </button>

                {catalogList.length > 0 && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Film className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                    <select
                      value={newPostAnimeId}
                      onChange={(e) => setNewPostAnimeId(e.target.value)}
                      className="h-8 px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] max-w-[180px]"
                    >
                      <option value="">Attach Anime Card (Optional)</option>
                      {catalogList.slice(0, 40).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsNewPostModalOpen(false)}
                className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                Publish Post
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 4: "+ Request Dub" Modal */}
      {isRequestModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Request Regional Dub"
          data-testid="request-dub-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleSubmitDubRequest}
            className="w-full sm:max-w-[440px] sm:rounded-2xl rounded-t-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                Nominate Anime for Indian Dub
              </h2>
              <button
                type="button"
                onClick={() => setIsRequestModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Anime Title
                </label>
                <input
                  type="text"
                  required
                  value={reqTitleDraft}
                  onChange={(e) => setReqTitleDraft(e.target.value)}
                  placeholder="e.g., Bleach: Thousand-Year Blood War"
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Target Regional Language
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(['Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Bengali'] as const).map((lang) => {
                    const selected = reqLangDraft === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setReqLangDraft(lang)}
                        className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Target Streaming Platform
                </label>
                <select
                  value={reqOttDraft}
                  onChange={(e) => setReqOttDraft(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                >
                  <option value="Crunchyroll">Crunchyroll</option>
                  <option value="Netflix">Netflix</option>
                  <option value="JioHotstar">JioHotstar</option>
                  <option value="Muse India">Muse India</option>
                  <option value="Anime Times">Anime Times</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Why should this get dubbed?
                </label>
                <textarea
                  rows={2}
                  value={reqReasonDraft}
                  onChange={(e) => setReqReasonDraft(e.target.value)}
                  placeholder="Share why regional fans want this dub..."
                  className="w-full p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] resize-none"
                />
              </div>
            </div>

            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsRequestModalOpen(false)}
                className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                Submit Request
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 5: "+ Host Sync Room" Watch Party Modal */}
      {isHostPartyModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Host Companion Watch Party"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleCreateWatchParty}
            className="w-full sm:max-w-[420px] sm:rounded-2xl rounded-t-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                Host OTT Companion Sync Room
              </h2>
              <button
                type="button"
                onClick={() => setIsHostPartyModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Anime Title
                </label>
                <input
                  type="text"
                  required
                  value={hostAnimeTitle}
                  onChange={(e) => setHostAnimeTitle(e.target.value)}
                  placeholder="e.g., Dandadan"
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Episode &amp; Session Label
                </label>
                <input
                  type="text"
                  value={hostEpisodeLabel}
                  onChange={(e) => setHostEpisodeLabel(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                    Dub Language
                  </label>
                  <select
                    value={hostLanguage}
                    onChange={(e) => setHostLanguage(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                  >
                    <option value="Tamil">Tamil</option>
                    <option value="Hindi">Hindi</option>
                    <option value="Telugu">Telugu</option>
                    <option value="Malayalam">Malayalam</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                    Official OTT App
                  </label>
                  <select
                    value={hostPlatform}
                    onChange={(e) => setHostPlatform(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                  >
                    <option value="Crunchyroll">Crunchyroll</option>
                    <option value="Netflix">Netflix</option>
                    <option value="JioHotstar">JioHotstar</option>
                    <option value="Muse India">Muse India</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsHostPartyModalOpen(false)}
                className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                Start Sync Room
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Share Iconic Dub Dialogue Modal */}
      {isDialogueModalOpen && (
        <div
          className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => setIsDialogueModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitDialogue}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-[14px] font-extrabold text-[var(--text-primary)]">
                Share Iconic Dub Dialogue (+10 XP)
              </h2>
              <button
                type="button"
                onClick={() => setIsDialogueModalOpen(false)}
                aria-label="Close dialogue modal"
                className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Anime Title
                </label>
                <input
                  type="text"
                  required
                  value={dialogueAnimeTitle}
                  onChange={(e) => setDialogueAnimeTitle(e.target.value)}
                  placeholder="e.g., Solo Leveling, Demon Slayer"
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Dub Language
                </label>
                <select
                  value={dialogueLanguage}
                  onChange={(e) => setDialogueLanguage(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                >
                  <option value="Tamil">Tamil</option>
                  <option value="Hindi">Hindi</option>
                  <option value="Telugu">Telugu</option>
                  <option value="Malayalam">Malayalam</option>
                  <option value="Bengali">Bengali</option>
                  <option value="Kannada">Kannada</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Memorable Dub Line
                </label>
                <textarea
                  rows={3}
                  required
                  value={dialogueQuoteDraft}
                  onChange={(e) => setDialogueQuoteDraft(e.target.value)}
                  placeholder="Write the iconic regional dubbed line..."
                  className="w-full p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] resize-none"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsDialogueModalOpen(false)}
                className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                Post Quote
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin-Only Create Arena Poll Modal */}
      {isAdminPollModalOpen && user?.isAdmin && (
        <div
          className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => setIsAdminPollModalOpen(false)}
        >
          <form
            onSubmit={handleCreateAdminPoll}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-[14px] font-extrabold text-[var(--text-primary)]">
                Create Arena Poll (Admin)
              </h2>
              <button
                type="button"
                onClick={() => setIsAdminPollModalOpen(false)}
                aria-label="Close admin poll modal"
                className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Poll Question
                </label>
                <input
                  type="text"
                  required
                  value={adminPollQuestion}
                  onChange={(e) => setAdminPollQuestion(e.target.value)}
                  placeholder="e.g., Best Tamil Dub Action Scene of 2026?"
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                    Category
                  </label>
                  <select
                    value={adminPollCategory}
                    onChange={(e) =>
                      setAdminPollCategory(e.target.value as 'dub_battle' | 'dream_cast')
                    }
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)]"
                  >
                    <option value="dub_battle">Dub Battle</option>
                    <option value="dream_cast">Dream Voice Cast</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={adminPollFeatured}
                      onChange={(e) => setAdminPollFeatured(e.target.checked)}
                    />
                    <span>Feature in Pulse</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                  Options (one per line, 2–6 options)
                </label>
                <textarea
                  rows={4}
                  required
                  value={adminPollOptionsText}
                  onChange={(e) => setAdminPollOptionsText(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] resize-none"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAdminPollModalOpen(false)}
                className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                Publish Poll
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Phase B Modal: Private 1-to-1 Direct Messages & Message Requests Inbox */}
      <DMInbox
        isOpen={isDmInboxOpen}
        onClose={() => setIsDmInboxOpen(false)}
        currentUserId={user?.id || null}
        isAuthenticated={Boolean(user?.id)}
        onRequireAuth={onOpenAuth}
        animeList={catalogList}
        onSelectAnime={onSelectAnime}
        onOpenProfile={(handle) => {
          setIsDmInboxOpen(false);
          handleOpenProfile(handle);
        }}
        initialTargetHandle={dmTargetHandle}
        onClearInitialTargetHandle={() => setDmTargetHandle(null)}
        onUnreadCountChange={(totalUnread, pendingReqs) => {
          setDmUnreadCount(totalUnread + pendingReqs);
        }}
      />

      {/* Phase B Modal: Database-Backed Instagram-Style Social Notification Center (Activity) */}
      <ActivityCenter
        isOpen={isActivityOpen}
        onClose={() => setIsActivityOpen(false)}
        isAuthenticated={Boolean(user?.id)}
        onRequireAuth={onOpenAuth}
        onOpenProfile={(handle) => {
          setIsActivityOpen(false);
          handleOpenProfile(handle);
        }}
        onOpenDmWithHandle={(handle) => {
          setIsActivityOpen(false);
          setDmTargetHandle(handle);
          setIsDmInboxOpen(true);
        }}
        onNavigateTab={(target) => {
          setIsActivityOpen(false);
          if (target === 'feed') setActiveHubTab('feed');
          else if (target === 'chat') {
            setActiveHubTab('rooms');
            setRoomsMode('chat');
          } else if (target === 'parties') {
            setActiveHubTab('rooms');
            setRoomsMode('watchparty');
          } else if (target === 'arena') setActiveHubTab('arena');
          else if (target === 'requests') setActiveHubTab('requests');
        }}
        onUnreadCountChange={(count) => setActivityUnreadCount(count)}
      />
    </section>
  );
};
