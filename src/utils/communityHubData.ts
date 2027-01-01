import { getOwnProfileStorageKey } from './accountIsolation';

export type CommunityHubTab = 'dub_radar' | 'feed';

export function resolveCommunityHubTab(rawTab?: string | null): CommunityHubTab {
  const normalized = (rawTab || '').trim().toLowerCase();
  if (
    normalized === 'feed' ||
    normalized === 'community' ||
    normalized === 'community_feed' ||
    normalized === 'community-feed'
  ) {
    return 'feed';
  }
  return 'dub_radar';
}

export interface CommunityFeedLanguageChip {
  id: 'All' | 'Hindi' | 'Tamil' | 'Telugu' | 'Malayalam' | 'Kannada' | 'Bengali';
  label: string;
}

export const COMMUNITY_FEED_LANGUAGE_CHIPS: readonly CommunityFeedLanguageChip[] = [
  { id: 'All', label: 'All' },
  { id: 'Hindi', label: 'HI' },
  { id: 'Tamil', label: 'TA' },
  { id: 'Telugu', label: 'TE' },
  { id: 'Malayalam', label: 'ML' },
  { id: 'Kannada', label: 'KN' },
  { id: 'Bengali', label: 'BN' },
];

const FEED_LANG_KEYWORDS: Record<Exclude<CommunityFeedLanguageChip['id'], 'All'>, string[]> = {
  Hindi: ['hindi', 'hin'],
  Tamil: ['tamil', 'tam'],
  Telugu: ['telugu', 'tel'],
  Malayalam: ['malayalam', 'mal'],
  Kannada: ['kannada', 'kan'],
  Bengali: ['bengali', 'bangla', 'ben'],
};

export function matchesFeedLanguageFilter(
  post: {
    attachedAnime?: { language?: string | null } | null;
    authorSquad?: string | null;
    authorFlair?: string | null;
    title?: string | null;
    body?: string | null;
  },
  selectedLanguage: CommunityFeedLanguageChip['id']
): boolean {
  if (!selectedLanguage || selectedLanguage === 'All') return true;
  const keywords = FEED_LANG_KEYWORDS[selectedLanguage] || [selectedLanguage.toLowerCase()];
  const haystack = [
    post.attachedAnime?.language,
    post.authorSquad,
    post.authorFlair,
    post.title,
    post.body,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!haystack) return false;
  return keywords.some((kw) => new RegExp(`\\b${kw}\\b`, 'i').test(haystack));
}

export type RankTier = 'Genin' | 'Jonin' | 'Hashira' | 'Dub Legend';

export type SquadId =
  | 'tamil-shinobi'
  | 'hindi-hashira'
  | 'telugu-titans'
  | 'malayalam-scouts';

export interface FavoriteDubItem {
  id: number;
  title: string;
  year: number;
  language: string;
  platform: string;
  slug?: string;
}

export interface ProfileTierListCard {
  id: string;
  title: string;
  language: string;
  updatedAt: string;
  tiers: {
    S: string[];
    A: string[];
    B: string[];
    C: string[];
  };
}

export interface ProfileReviewCard {
  id: string;
  animeTitle: string;
  language: string;
  platform: string;
  rating: number;
  comment: string;
  timestamp: string;
}

export interface ProfileAnimeCollection {
  id: string;
  title: string;
  description?: string;
  language?: string;
  animeIds: string[];
  items?: Array<{
    id: number | string;
    title: string;
    year: number;
    language: string;
    platform: string;
    slug?: string;
    coverUrl?: string;
  }>;
}

export interface CommunityProfile {
  clerkUserId?: string;
  handle: string; // without leading '@'
  displayName: string;
  avatar?: string;
  coverTheme?: string;
  coverGradient: string;
  bio: string;
  rankTier: RankTier;
  xp: number;
  xpNextTier: number;
  streakDays: number;
  squadId: SquadId;
  squadName: string;
  languageFlair: string;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isPrivate?: boolean;
  isVerifiedCreator?: boolean;
  isFollowing?: boolean;
  isRequested?: boolean;
  followStatus?: 'none' | 'following' | 'requested';
  followsViewer?: boolean;
  isBlocked?: boolean;
  isBlockedByViewer?: boolean;
  isMuted?: boolean;
  canViewContent?: boolean;
  mutualFollowers?: { count: number; handles: string[] };
  watchingNowAnimeId?: string | null;
  watchingNowLabel?: string | null;
  watchingNow?: {
    animeId: string;
    title: string;
    slug?: string;
    language?: string;
    platform?: string;
    label: string;
  } | null;
  pinnedPostIds?: string[];
  animeCollections?: ProfileAnimeCollection[];
  favoriteAnimeIds?: string[];
  favoriteDubs: FavoriteDubItem[];
  tierLists: ProfileTierListCard[];
  reviews: ProfileReviewCard[];
}

export type FeedPostCategory =
  | 'Hot Takes'
  | 'Dub Intel'
  | 'Tier Lists'
  | 'Recommend Me';

export type DubIntelStatus = 'RUMOR' | 'LIKELY' | 'OFFICIAL VERIFIED';

export interface FeedComment {
  id: string;
  authorHandle: string;
  authorName: string;
  authorFlair: string;
  authorAvatar?: string;
  authorIsVerified?: boolean;
  text: string;
  timestamp: string;
  attachedAnime?: {
    id: number | string;
    title: string;
    language: string;
    platform: string;
  };
  isBestPick?: boolean;
}

export interface FeedPost {
  id: string;
  authorId?: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorRank: RankTier;
  authorSquad: string;
  authorFlair: string;
  authorIsVerified?: boolean;
  timestamp: string;
  category: FeedPostCategory;
  title: string;
  body: string;
  isSpoiler?: boolean;
  intelStatus?: DubIntelStatus;
  attachedAnime?: {
    id: number | string;
    title: string;
    year?: number;
    language: string;
    platform: string;
    slug?: string;
  };
  tierList?: {
    S: string[];
    A: string[];
    B: string[];
    C: string[];
  };
  upvotes: number;
  upvoted?: boolean;
  isSaved?: boolean;
  isPinned?: boolean;
  reactions: Record<string, { count: number; reacted: boolean }>;
  commentsCount?: number;
  comments: FeedComment[];
}

export interface ArenaPollOption {
  id: string;
  label: string;
  subtitle: string;
  votes: number;
}

export interface ArenaPoll {
  id: string;
  title: string;
  category: string;
  languageTag: string;
  totalVotes: number;
  votedOptionId?: string | null;
  options: ArenaPollOption[];
}

export interface RegionalSquad {
  id: SquadId;
  name: string;
  shortScript: string;
  language: string;
  flairLabel: string;
  monthlyXp: number;
  membersCount: number;
  accentColor: string;
  motto: string;
}

export interface DreamCastOption {
  id: string;
  actorName: string;
  knownFor: string;
  votes: number;
}

export interface DreamCastCard {
  id: string;
  characterName: string;
  animeTitle: string;
  targetLanguage: string;
  votedActorId?: string | null;
  options: DreamCastOption[];
}

export interface IconicDialogueCard {
  id: string;
  quoteNative: string;
  quoteTranslit: string;
  characterName: string;
  animeTitle: string;
  language: string;
  platform: string;
  submittedByHandle: string;
  upvotes: number;
  upvoted?: boolean;
}

export interface DubRequestItem {
  id: string;
  animeTitle: string;
  releaseYear: number;
  targetLanguage: 'Tamil' | 'Hindi' | 'Telugu' | 'Malayalam' | 'Bengali';
  preferredPlatform: string;
  requestedByHandle: string;
  reason: string;
  upvotes: number;
  upvoted?: boolean;
}

export interface WatchPartyRoom {
  id: string;
  title: string;
  animeTitle: string;
  episodeLabel: string;
  language: string;
  platform: string;
  watchUrl: string;
  hostHandle: string;
  status: 'LIVE SYNC' | 'STARTING SOON';
  viewersCount: number;
  elapsedSeconds: number;
  durationSeconds: number;
  messages: Array<{
    id: string;
    handle: string;
    text: string;
    timestamp: string;
  }>;
}

export const OWN_PROFILE_STORAGE_KEY = 'anidub_community_own_profile_v1';

export const REGIONAL_SQUADS_LIST: RegionalSquad[] = [
  {
    id: 'tamil-shinobi',
    name: 'Tamil Shinobi',
    shortScript: 'த',
    language: 'Tamil',
    flairLabel: 'Tamil Dub OG',
    monthlyXp: 48920,
    membersCount: 1420,
    accentColor: '#7C5CFF',
    motto: 'First to review every Tamil simulcast & Crunchyroll drop',
  },
  {
    id: 'hindi-hashira',
    name: 'Hindi Hashira',
    shortScript: 'हि',
    language: 'Hindi',
    flairLabel: 'Hindi Squad',
    monthlyXp: 47650,
    membersCount: 1680,
    accentColor: '#F97316',
    motto: 'Tracking every Hindi anime dub across Crunchyroll, Netflix & JioHotstar',
  },
  {
    id: 'telugu-titans',
    name: 'Telugu Titans',
    shortScript: 'తె',
    language: 'Telugu',
    flairLabel: 'Telugu Crew',
    monthlyXp: 43100,
    membersCount: 1190,
    accentColor: '#10B981',
    motto: 'Championing high-energy Telugu voice casts & new seasonal dubs',
  },
  {
    id: 'malayalam-scouts',
    name: 'Malayalam Scouts',
    shortScript: 'മ',
    language: 'Malayalam',
    flairLabel: 'Malayalam Scout',
    monthlyXp: 36400,
    membersCount: 740,
    accentColor: '#38BDF8',
    motto: 'Pushing for more official Malayalam dubbed anime releases',
  },
];

export const SEEDED_COMMUNITY_PROFILES: Record<string, CommunityProfile> = {
  tamil_shinobi: {
    handle: 'tamil_shinobi',
    displayName: 'Karthik Rajan',
    coverGradient: 'from-[#7C5CFF]/40 via-[#4F46E5]/25 to-[#0F172A]',
    bio: 'Tamil anime dub reviewer & voice cast tracker. Solo Leveling & Demon Slayer Tamil dub evangelist.',
    rankTier: 'Hashira',
    xp: 4820,
    xpNextTier: 5000,
    streakDays: 24,
    squadId: 'tamil-shinobi',
    squadName: 'Tamil Shinobi',
    languageFlair: 'Tamil Dub OG',
    followersCount: 842,
    followingCount: 129,
    postsCount: 38,
    isVerifiedCreator: true,
    favoriteDubs: [
      { id: 1, title: 'Solo Leveling', year: 2024, language: 'Tamil', platform: 'Crunchyroll', slug: 'solo-leveling' },
      { id: 2, title: 'Demon Slayer', year: 2019, language: 'Tamil', platform: 'Crunchyroll', slug: 'demon-slayer-kimetsu-no-yaiba' },
      { id: 3, title: 'Jujutsu Kaisen', year: 2020, language: 'Tamil', platform: 'Crunchyroll', slug: 'jujutsu-kaisen' },
      { id: 4, title: 'Naruto Shippuden', year: 2007, language: 'Tamil', platform: 'Sony YAY!', slug: 'naruto-shippuden' },
      { id: 5, title: 'Spy x Family', year: 2022, language: 'Tamil', platform: 'Crunchyroll', slug: 'spy-x-family' },
    ],
    tierLists: [
      {
        id: 'tl_tamil_1',
        title: '2026 Crunchyroll Tamil Dub Tier List',
        language: 'Tamil',
        updatedAt: '2d ago',
        tiers: {
          S: ['Solo Leveling', 'Demon Slayer: Hashira Training'],
          A: ['Jujutsu Kaisen S2', 'Kaiju No. 8'],
          B: ['Spy x Family', 'Chainsaw Man'],
          C: ['Tower of God S2'],
        },
      },
    ],
    reviews: [
      {
        id: 'rev_ts_1',
        animeTitle: 'Solo Leveling',
        language: 'Tamil',
        platform: 'Crunchyroll',
        rating: 9.6,
        comment: 'Sung Jin-woo’s "Arise" delivery in Tamil gave pure goosebumps. Mixing & translation are S-tier.',
        timestamp: '1d ago',
      },
      {
        id: 'rev_ts_2',
        animeTitle: 'Demon Slayer',
        language: 'Tamil',
        platform: 'Crunchyroll',
        rating: 9.4,
        comment: 'Breathing technique Localization in Tamil feels natural without losing the original intensity.',
        timestamp: '5d ago',
      },
    ],
  },
  hindi_hashira: {
    handle: 'hindi_hashira',
    displayName: 'Aarav Sharma',
    coverGradient: 'from-[#F97316]/40 via-[#EA580C]/25 to-[#0F172A]',
    bio: 'Tracking every official Hindi anime simulcast since 2021. Voice acting breakdown threads every Friday.',
    rankTier: 'Dub Legend',
    xp: 6450,
    xpNextTier: 7000,
    streakDays: 41,
    squadId: 'hindi-hashira',
    squadName: 'Hindi Hashira',
    languageFlair: 'Hindi Squad',
    followersCount: 1210,
    followingCount: 164,
    postsCount: 54,
    isVerifiedCreator: true,
    favoriteDubs: [
      { id: 2, title: 'Jujutsu Kaisen', year: 2020, language: 'Hindi', platform: 'Crunchyroll', slug: 'jujutsu-kaisen' },
      { id: 1, title: 'Demon Slayer', year: 2019, language: 'Hindi', platform: 'Crunchyroll', slug: 'demon-slayer-kimetsu-no-yaiba' },
      { id: 3, title: 'Solo Leveling', year: 2024, language: 'Hindi', platform: 'Crunchyroll', slug: 'solo-leveling' },
      { id: 6, title: 'Dragon Ball Super', year: 2015, language: 'Hindi', platform: 'Cartoon Network', slug: 'dragon-ball-super' },
      { id: 7, title: 'Death Note', year: 2006, language: 'Hindi', platform: 'Netflix', slug: 'death-note' },
    ],
    tierLists: [
      {
        id: 'tl_hindi_1',
        title: 'Best Shonen Hindi Dub Voice Casts',
        language: 'Hindi',
        updatedAt: '4d ago',
        tiers: {
          S: ['Jujutsu Kaisen', 'Demon Slayer'],
          A: ['Solo Leveling', 'Naruto'],
          B: ['My Hero Academia', 'Blue Lock'],
          C: ['Tokyo Revengers'],
        },
      },
    ],
    reviews: [
      {
        id: 'rev_hh_1',
        animeTitle: 'Jujutsu Kaisen',
        language: 'Hindi',
        platform: 'Crunchyroll',
        rating: 9.7,
        comment: 'Gojo and Sukuna’s Hindi dub dialogue adaptation in the Shibuya arc is peak cinema.',
        timestamp: '2d ago',
      },
    ],
  },
  telugu_otaku: {
    handle: 'telugu_otaku',
    displayName: 'Vikram Reddy',
    coverGradient: 'from-[#10B981]/40 via-[#059669]/25 to-[#0F172A]',
    bio: 'Telugu anime dub curator • Highlighting the best Telugu voice performances on Crunchyroll & Sony YAY!',
    rankTier: 'Jonin',
    xp: 2940,
    xpNextTier: 3500,
    streakDays: 16,
    squadId: 'telugu-titans',
    squadName: 'Telugu Titans',
    languageFlair: 'Telugu Crew',
    followersCount: 615,
    followingCount: 98,
    postsCount: 27,
    isVerifiedCreator: true,
    favoriteDubs: [
      { id: 1, title: 'Demon Slayer', year: 2019, language: 'Telugu', platform: 'Crunchyroll', slug: 'demon-slayer-kimetsu-no-yaiba' },
      { id: 3, title: 'Solo Leveling', year: 2024, language: 'Telugu', platform: 'Crunchyroll', slug: 'solo-leveling' },
      { id: 4, title: 'Naruto Shippuden', year: 2007, language: 'Telugu', platform: 'Sony YAY!', slug: 'naruto-shippuden' },
      { id: 2, title: 'Jujutsu Kaisen', year: 2020, language: 'Telugu', platform: 'Crunchyroll', slug: 'jujutsu-kaisen' },
      { id: 5, title: 'Spy x Family', year: 2022, language: 'Telugu', platform: 'Crunchyroll', slug: 'spy-x-family' },
    ],
    tierLists: [
      {
        id: 'tl_tel_1',
        title: 'Must-Watch Telugu Dubbed Anime Starter Pack',
        language: 'Telugu',
        updatedAt: '1w ago',
        tiers: {
          S: ['Demon Slayer', 'Solo Leveling'],
          A: ['Naruto Shippuden', 'Jujutsu Kaisen'],
          B: ['Spy x Family', 'Mashle'],
          C: ['Bucchigiri'],
        },
      },
    ],
    reviews: [
      {
        id: 'rev_to_1',
        animeTitle: 'Demon Slayer',
        language: 'Telugu',
        platform: 'Crunchyroll',
        rating: 9.5,
        comment: 'Rengoku and Tanjiro’s emotional scenes in Telugu hit with 100% impact.',
        timestamp: '3d ago',
      },
    ],
  },
  dub_scout: {
    handle: 'dub_scout',
    displayName: 'Meera Nair',
    coverGradient: 'from-[#EC4899]/40 via-[#8B5CF6]/25 to-[#0F172A]',
    bio: 'Spotting new Indian OTT anime dub listings on Crunchyroll, JioHotstar, Netflix & Muse India.',
    rankTier: 'Dub Legend',
    xp: 5890,
    xpNextTier: 7000,
    streakDays: 33,
    squadId: 'tamil-shinobi',
    squadName: 'Tamil Shinobi',
    languageFlair: 'Tamil Dub OG',
    followersCount: 1540,
    followingCount: 210,
    postsCount: 62,
    isVerifiedCreator: true,
    favoriteDubs: [
      { id: 5, title: 'Spy x Family', year: 2022, language: 'Tamil', platform: 'Crunchyroll', slug: 'spy-x-family' },
      { id: 3, title: 'Solo Leveling', year: 2024, language: 'Tamil', platform: 'Crunchyroll', slug: 'solo-leveling' },
      { id: 1, title: 'Demon Slayer', year: 2019, language: 'Hindi', platform: 'Crunchyroll', slug: 'demon-slayer-kimetsu-no-yaiba' },
      { id: 2, title: 'Jujutsu Kaisen', year: 2020, language: 'Tamil', platform: 'Crunchyroll', slug: 'jujutsu-kaisen' },
      { id: 4, title: 'Naruto Shippuden', year: 2007, language: 'Malayalam', platform: 'Sony YAY!', slug: 'naruto-shippuden' },
    ],
    tierLists: [
      {
        id: 'tl_ds_1',
        title: 'Indian OTT Platforms Ranked by Dub Catalog',
        language: 'Multi-Audio',
        updatedAt: '3d ago',
        tiers: {
          S: ['Crunchyroll India', 'Sony YAY!'],
          A: ['Netflix India', 'JioHotstar'],
          B: ['Muse India (YouTube)', 'Ani-One India'],
          C: ['Amazon Prime Video'],
        },
      },
    ],
    reviews: [
      {
        id: 'rev_ds_1',
        animeTitle: 'Spy x Family',
        language: 'Tamil',
        platform: 'Crunchyroll',
        rating: 9.3,
        comment: 'Anya’s comedic timing in the Tamil and Hindi dubs makes it the best family-friendly dub in India.',
        timestamp: '4d ago',
      },
    ],
  },
  malayalam_blade: {
    handle: 'malayalam_blade',
    displayName: 'Nithin Menon',
    coverGradient: 'from-[#38BDF8]/40 via-[#0284C7]/25 to-[#0F172A]',
    bio: 'Malayalam anime community builder • Tracking Sony YAY! and Crunchyroll regional releases.',
    rankTier: 'Jonin',
    xp: 2450,
    xpNextTier: 3500,
    streakDays: 12,
    squadId: 'malayalam-scouts',
    squadName: 'Malayalam Scouts',
    languageFlair: 'Malayalam Scout',
    followersCount: 430,
    followingCount: 112,
    postsCount: 19,
    isVerifiedCreator: true,
    favoriteDubs: [
      { id: 4, title: 'Naruto Shippuden', year: 2007, language: 'Malayalam', platform: 'Sony YAY!', slug: 'naruto-shippuden' },
      { id: 3, title: 'Solo Leveling', year: 2024, language: 'Tamil', platform: 'Crunchyroll', slug: 'solo-leveling' },
      { id: 1, title: 'Demon Slayer', year: 2019, language: 'Tamil', platform: 'Crunchyroll', slug: 'demon-slayer-kimetsu-no-yaiba' },
      { id: 2, title: 'Jujutsu Kaisen', year: 2020, language: 'Hindi', platform: 'Crunchyroll', slug: 'jujutsu-kaisen' },
      { id: 5, title: 'Spy x Family', year: 2022, language: 'Telugu', platform: 'Crunchyroll', slug: 'spy-x-family' },
    ],
    tierLists: [],
    reviews: [
      {
        id: 'rev_mb_1',
        animeTitle: 'Naruto Shippuden',
        language: 'Malayalam',
        platform: 'Sony YAY!',
        rating: 9.1,
        comment: 'Having Naruto available in Malayalam on TV brought a whole new generation of fans in Kerala!',
        timestamp: '6d ago',
      },
    ],
  },
};

export function sanitizeHandleInput(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function validateUserHandle(
  rawHandle: string,
  currentOwnHandle?: string
): {
  valid: boolean;
  available: boolean;
  normalized: string;
  message: string;
} {
  const normalized = sanitizeHandleInput(rawHandle);
  if (!normalized) {
    return {
      valid: false,
      available: false,
      normalized: '',
      message: 'Enter a unique @handle (3–20 lowercase letters, numbers, or _)',
    };
  }
  if (!/^[a-z0-9_]{3,20}$/.test(normalized)) {
    return {
      valid: false,
      available: false,
      normalized,
      message: 'Use 3–20 lowercase letters (a-z), numbers (0-9), or underscores (_)',
    };
  }
  const ownClean = sanitizeHandleInput(currentOwnHandle || '');
  const isTakenBySeed =
    normalized !== ownClean &&
    Object.prototype.hasOwnProperty.call(SEEDED_COMMUNITY_PROFILES, normalized);
  if (isTakenBySeed) {
    return {
      valid: false,
      available: false,
      normalized,
      message: `@${normalized} is already claimed by a verified creator`,
    };
  }
  return {
    valid: true,
    available: true,
    normalized,
    message: `@${normalized} available ✓`,
  };
}

function purgeLegacyOwnProfileKey(): void {
  if (typeof localStorage === 'undefined' || typeof localStorage.removeItem !== 'function') {
    return;
  }
  try {
    localStorage.removeItem(OWN_PROFILE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function createEmptyGuestCommunityProfile(): CommunityProfile {
  return {
    handle: '',
    displayName: '',
    avatar: undefined,
    coverGradient: 'from-[#7C5CFF]/25 via-[#4F46E5]/15 to-[#0F172A]',
    bio: '',
    rankTier: '' as RankTier,
    xp: 0,
    xpNextTier: 1000,
    streakDays: 0,
    squadId: '' as SquadId,
    squadName: '',
    languageFlair: '',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    isVerifiedCreator: false,
    isPrivate: false,
    favoriteDubs: [],
    tierLists: [],
    reviews: [],
  };
}

export function getOwnCommunityProfile(
  user?: { id?: string; name?: string; email?: string; avatar?: string } | null
): CommunityProfile {
  const userId = typeof user?.id === 'string' ? user.id.trim() : '';

  // Never read shared/unscoped legacy profile storage for guests or signed-in users
  purgeLegacyOwnProfileKey();

  // Signed-out / guest users always receive a completely blank neutral profile
  if (!userId) {
    return createEmptyGuestCommunityProfile();
  }

  const storageKey = getOwnProfileStorageKey(userId);
  let saved: Partial<CommunityProfile> = {};
  if (storageKey && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed === 'object' &&
          (!parsed.clerkUserId || parsed.clerkUserId === userId)
        ) {
          saved = parsed;
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const rawDerived = sanitizeHandleInput(
    user?.name || user?.email?.split('@')[0] || ''
  ).replace(/[^a-z0-9_]/g, '_');
  const defaultHandle = rawDerived.length >= 3 ? rawDerived.slice(0, 20) : '';
  const defaultDisplayName = user?.name?.trim() || user?.email?.split('@')[0]?.trim() || '';

  const savedSquadId = typeof saved.squadId === 'string' ? saved.squadId.trim() : '';
  const squadObj = savedSquadId
    ? REGIONAL_SQUADS_LIST.find((s) => s.id === savedSquadId)
    : undefined;

  return {
    clerkUserId: userId,
    handle: saved.handle ? sanitizeHandleInput(saved.handle) : defaultHandle,
    displayName: saved.displayName || defaultDisplayName,
    avatar: saved.avatar || user?.avatar,
    coverGradient:
      saved.coverGradient || 'from-[#7C5CFF]/45 via-[#6366F1]/25 to-[#0F172A]',
    bio: saved.bio || '',
    rankTier: (saved.rankTier || '') as RankTier,
    xp: typeof saved.xp === 'number' ? saved.xp : 0,
    xpNextTier: typeof saved.xpNextTier === 'number' && saved.xpNextTier > 0 ? saved.xpNextTier : 1000,
    streakDays: typeof saved.streakDays === 'number' ? saved.streakDays : 0,
    squadId: (squadObj ? squadObj.id : '') as SquadId,
    squadName: squadObj ? squadObj.name : saved.squadName || '',
    languageFlair: saved.languageFlair || (squadObj ? squadObj.flairLabel : ''),
    followersCount: saved.followersCount ?? 0,
    followingCount: saved.followingCount ?? 0,
    postsCount: saved.postsCount ?? 0,
    isVerifiedCreator: Boolean(saved.isVerifiedCreator),
    isPrivate: Boolean(saved.isPrivate),
    favoriteDubs: Array.isArray(saved.favoriteDubs) ? saved.favoriteDubs : [],
    tierLists: Array.isArray(saved.tierLists) ? saved.tierLists : [],
    reviews: Array.isArray(saved.reviews) ? saved.reviews : [],
  };
}

export function saveOwnCommunityProfile(
  patch: Partial<CommunityProfile>,
  user?: { id?: string; name?: string; email?: string; avatar?: string } | null
): CommunityProfile {
  const userId = typeof user?.id === 'string' ? user.id.trim() : '';
  if (!userId) {
    // Guests must never persist community profile data into localStorage
    purgeLegacyOwnProfileKey();
    return createEmptyGuestCommunityProfile();
  }

  const current = getOwnCommunityProfile(user);
  const nextSquadIdRaw =
    patch.squadId !== undefined ? String(patch.squadId).trim() : current.squadId;
  const squadObj = nextSquadIdRaw
    ? REGIONAL_SQUADS_LIST.find((s) => s.id === nextSquadIdRaw)
    : undefined;

  const updated: CommunityProfile = {
    ...current,
    ...patch,
    clerkUserId: userId,
    handle:
      patch.handle !== undefined
        ? sanitizeHandleInput(patch.handle) || current.handle
        : current.handle,
    squadId: (squadObj ? squadObj.id : '') as SquadId,
    squadName: squadObj
      ? squadObj.name
      : patch.squadName !== undefined
        ? patch.squadName
        : current.squadName,
    languageFlair:
      patch.languageFlair !== undefined
        ? patch.languageFlair
        : squadObj
          ? squadObj.flairLabel
          : current.languageFlair,
  };

  const storageKey = getOwnProfileStorageKey(userId);
  if (storageKey && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }
  purgeLegacyOwnProfileKey();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('anidub:profile-updated', { detail: updated }));
  }
  return updated;
}

export function resolveCommunityProfileByHandle(
  rawHandle: string,
  user?: { id?: string; name?: string; email?: string; avatar?: string } | null
): CommunityProfile {
  const clean = sanitizeHandleInput(rawHandle);
  const own = getOwnCommunityProfile(user);
  if (user?.id && own.handle && (!clean || clean === own.handle)) {
    return own;
  }
  if (!clean) {
    return createEmptyGuestCommunityProfile();
  }
  if (SEEDED_COMMUNITY_PROFILES[clean]) {
    return SEEDED_COMMUNITY_PROFILES[clean];
  }
  return {
    handle: clean,
    displayName: clean
      .split('_')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' '),
    coverGradient: 'from-[#6366F1]/35 via-[#8B5CF6]/20 to-[#0F172A]',
    bio: '',
    rankTier: '' as RankTier,
    xp: 0,
    xpNextTier: 1000,
    streakDays: 0,
    squadId: '' as SquadId,
    squadName: '',
    languageFlair: '',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    isVerifiedCreator: false,
    favoriteDubs: [],
    tierLists: [],
    reviews: [],
  };
}

export const INITIAL_FEED_POSTS: FeedPost[] = [
  {
    id: 'post_1',
    authorHandle: 'tamil_shinobi',
    authorName: 'Karthik Rajan',
    authorRank: 'Hashira',
    authorSquad: 'Tamil Shinobi',
    authorFlair: 'Tamil Dub OG',
    timestamp: '25m ago',
    category: 'Hot Takes',
    title: 'Solo Leveling Season 2 Tamil Dub has surpassed every TV dub we grew up with 🔥',
    body: 'The intensity in Sung Jin-woo’s command lines and the shadow monarch echo effects in Tamil are theater-quality. Crunchyroll India’s Chennai dubbing studio deserves huge credit.',
    attachedAnime: {
      id: 3,
      title: 'Solo Leveling',
      year: 2024,
      language: 'Tamil • Hindi • Telugu',
      platform: 'Crunchyroll',
      slug: 'solo-leveling',
    },
    upvotes: 148,
    upvoted: false,
    reactions: {
      '🔥': { count: 64, reacted: false },
      '❤️': { count: 31, reacted: false },
      '😂': { count: 4, reacted: false },
    },
    comments: [
      {
        id: 'c_101',
        authorHandle: 'hindi_hashira',
        authorName: 'Aarav Sharma',
        authorFlair: 'Hindi Squad',
        text: '100% agreed! Both the Tamil and Hindi voice actors went all out during the Jeju Island arc teaser.',
        timestamp: '18m ago',
      },
    ],
  },
  {
    id: 'post_2',
    authorHandle: 'dub_scout',
    authorName: 'Meera Nair',
    authorRank: 'Dub Legend',
    authorSquad: 'Tamil Shinobi',
    authorFlair: 'Tamil Dub OG',
    timestamp: '1h ago',
    category: 'Dub Intel',
    intelStatus: 'OFFICIAL VERIFIED',
    title: 'Demon Slayer Infinity Castle Trilogy confirmed for multi-language Indian regional dubs',
    body: 'Official theatrical & OTT localization schedules list Tamil, Hindi, and Telugu dubbing casts returning with the exact same principal voice actors from the Hashira Training Arc.',
    isSpoiler: true,
    attachedAnime: {
      id: 1,
      title: 'Demon Slayer: Kimetsu no Yaiba',
      year: 2019,
      language: 'Tamil • Hindi • Telugu',
      platform: 'Crunchyroll',
      slug: 'demon-slayer-kimetsu-no-yaiba',
    },
    upvotes: 219,
    upvoted: false,
    reactions: {
      '🔥': { count: 92, reacted: false },
      '❤️': { count: 58, reacted: false },
    },
    comments: [],
  },
  {
    id: 'post_3',
    authorHandle: 'hindi_hashira',
    authorName: 'Aarav Sharma',
    authorRank: 'Dub Legend',
    authorSquad: 'Hindi Hashira',
    authorFlair: 'Hindi Squad',
    timestamp: '3h ago',
    category: 'Tier Lists',
    title: '2026 Indian Regional Dub Quality Tier List (Tamil / Hindi / Telugu)',
    body: 'Ranked strictly by voice acting emotion, lip-sync accuracy, and natural dialogue adaptation without awkward literal translations.',
    tierList: {
      S: ['Solo Leveling', 'Demon Slayer', 'Jujutsu Kaisen'],
      A: ['Naruto Shippuden', 'Spy x Family', 'Kaiju No. 8'],
      B: ['Chainsaw Man', 'My Hero Academia', 'Blue Lock'],
      C: ['Tower of God S2'],
    },
    upvotes: 176,
    upvoted: false,
    reactions: {
      '🔥': { count: 47, reacted: false },
      '❤️': { count: 29, reacted: false },
    },
    comments: [],
  },
  {
    id: 'post_4',
    authorHandle: 'telugu_otaku',
    authorName: 'Vikram Reddy',
    authorRank: 'Jonin',
    authorSquad: 'Telugu Titans',
    authorFlair: 'Telugu Crew',
    timestamp: '5h ago',
    category: 'Recommend Me',
    title: 'Finished Solo Leveling & JJK in Telugu — need a fast-paced action dub for this weekend!',
    body: 'Looking for an anime with complete Tamil or Telugu dubbed episodes on Crunchyroll or Netflix with zero filler. Drop your best pick below!',
    upvotes: 84,
    upvoted: false,
    reactions: {
      '🔥': { count: 19, reacted: false },
    },
    comments: [
      {
        id: 'c_401',
        authorHandle: 'tamil_shinobi',
        authorName: 'Karthik Rajan',
        authorFlair: 'Tamil Dub OG',
        text: 'Watch Demon Slayer Entertainment District & Swordsmith Village in Telugu/Tamil — nonstop hype and zero filler episodes.',
        timestamp: '4h ago',
        attachedAnime: {
          id: 1,
          title: 'Demon Slayer: Kimetsu no Yaiba',
          language: 'Tamil • Hindi • Telugu',
          platform: 'Crunchyroll',
        },
        isBestPick: true,
      },
    ],
  },
];

export const INITIAL_ARENA_POLLS: ArenaPoll[] = [
  {
    id: 'poll_1',
    title: 'Best Tamil Dub Performance This Season?',
    category: 'Dub Battle',
    languageTag: 'Tamil • Crunchyroll',
    totalVotes: 1420,
    votedOptionId: null,
    options: [
      { id: 'opt_1', label: 'Solo Leveling (Sung Jin-woo)', subtitle: 'Crunchyroll Tamil Dub', votes: 680 },
      { id: 'opt_2', label: 'Demon Slayer (Tanjiro & Hashira Cast)', subtitle: 'Crunchyroll Tamil Dub', votes: 490 },
      { id: 'opt_3', label: 'Jujutsu Kaisen (Gojo & Sukuna)', subtitle: 'Crunchyroll Tamil Dub', votes: 250 },
    ],
  },
  {
    id: 'poll_2',
    title: 'Best Action Anime Hindi Dub Voice Acting?',
    category: 'Voice Cast Showdown',
    languageTag: 'Hindi • Multi-OTT',
    totalVotes: 1185,
    votedOptionId: null,
    options: [
      { id: 'opt_h1', label: 'Jujutsu Kaisen — Shibuya Incident', subtitle: 'Crunchyroll Hindi Dub', votes: 540 },
      { id: 'opt_h2', label: 'Naruto Shippuden — Pain Assault Arc', subtitle: 'Sony YAY! Hindi Dub', votes: 395 },
      { id: 'opt_h3', label: 'Solo Leveling — Arise Awakening', subtitle: 'Crunchyroll Hindi Dub', votes: 250 },
    ],
  },
];

export const INITIAL_DREAM_CAST_CARDS: DreamCastCard[] = [
  {
    id: 'dc_1',
    characterName: 'Roronoa Zoro (One Piece Wano Arc)',
    animeTitle: 'One Piece',
    targetLanguage: 'Tamil Dub Dream Cast',
    votedActorId: null,
    options: [
      { id: 'va_1', actorName: 'Arun Alexander Style Deep Baritone', knownFor: 'Action Shonen Lead Voice', votes: 312 },
      { id: 'va_2', actorName: 'Vinoth Kishan (Gritty Swordsman Tone)', knownFor: 'Dark Fantasy Dub Specialist', votes: 248 },
    ],
  },
  {
    id: 'dc_2',
    characterName: 'Ichigo Kurosaki (Bleach TYBW)',
    animeTitle: 'Bleach: Thousand-Year Blood War',
    targetLanguage: 'Hindi Dub Dream Cast',
    votedActorId: null,
    options: [
      { id: 'va_3', actorName: 'Rajesh Kava (High-Energy Bankai Delivery)', knownFor: 'Iconic Shonen Hindi VA', votes: 410 },
      { id: 'va_4', actorName: 'Sanket Mhatre (Intense Action Lead)', knownFor: 'Blockbuster Action Dub VA', votes: 385 },
    ],
  },
];

export const INITIAL_ICONIC_DIALOGUES: IconicDialogueCard[] = [
  {
    id: 'dlg_1',
    quoteNative: '“எழுந்திரு! (Ezhunthiru — Arise!)”',
    quoteTranslit: 'Sung Jin-woo’s Shadow Monarch Awakening command in Tamil',
    characterName: 'Sung Jin-woo',
    animeTitle: 'Solo Leveling',
    language: 'Tamil',
    platform: 'Crunchyroll',
    submittedByHandle: 'tamil_shinobi',
    upvotes: 342,
    upvoted: false,
  },
  {
    id: 'dlg_2',
    quoteNative: '“अपने दिल को जलाओ और अपनी सीमाओं को पार करो!”',
    quoteTranslit: 'Set your heart ablaze — Kyojuro Rengoku’s final stand in Hindi',
    characterName: 'Kyojuro Rengoku',
    animeTitle: 'Demon Slayer: Mugen Train',
    language: 'Hindi',
    platform: 'Crunchyroll',
    submittedByHandle: 'hindi_hashira',
    upvotes: 289,
    upvoted: false,
  },
  {
    id: 'dlg_3',
    quoteNative: '“భయపడకు... నేను ఇక్కడ ఉన్నాను! (Domain Expansion: Infinite Void)”',
    quoteTranslit: 'Satoru Gojo’s Domain Expansion reveal in Telugu',
    characterName: 'Satoru Gojo',
    animeTitle: 'Jujutsu Kaisen',
    language: 'Telugu',
    platform: 'Crunchyroll',
    submittedByHandle: 'telugu_otaku',
    upvotes: 234,
    upvoted: false,
  },
];

export const INITIAL_DUB_REQUESTS: DubRequestItem[] = [
  {
    id: 'req_1',
    animeTitle: 'One Piece (Egghead Island Arc)',
    releaseYear: 2024,
    targetLanguage: 'Tamil',
    preferredPlatform: 'Crunchyroll',
    requestedByHandle: 'tamil_shinobi',
    reason: 'One Piece has a massive Tamil fanbase waiting for an official simulcast dub on Crunchyroll India.',
    upvotes: 942,
    upvoted: false,
  },
  {
    id: 'req_2',
    animeTitle: 'Bleach: Thousand-Year Blood War',
    releaseYear: 2022,
    targetLanguage: 'Hindi',
    preferredPlatform: 'JioHotstar / Netflix',
    requestedByHandle: 'hindi_hashira',
    reason: 'Bankai reveals with an official Hindi and Tamil voice cast would break streaming records in India.',
    upvotes: 815,
    upvoted: false,
  },
  {
    id: 'req_3',
    animeTitle: 'Attack on Titan: The Final Chapters',
    releaseYear: 2023,
    targetLanguage: 'Telugu',
    preferredPlatform: 'Crunchyroll',
    requestedByHandle: 'telugu_otaku',
    reason: 'Completing AoT in Telugu and Tamil on Crunchyroll is the #1 request from South Indian anime fans.',
    upvotes: 764,
    upvoted: false,
  },
  {
    id: 'req_4',
    animeTitle: 'Frieren: Beyond Journey’s End',
    releaseYear: 2023,
    targetLanguage: 'Malayalam',
    preferredPlatform: 'Crunchyroll / Netflix',
    requestedByHandle: 'malayalam_blade',
    reason: 'Frieren’s atmospheric storytelling would sound incredible with a poetic Malayalam dub cast.',
    upvotes: 528,
    upvoted: false,
  },
  {
    id: 'req_5',
    animeTitle: 'Hunter x Hunter (2011)',
    releaseYear: 2011,
    targetLanguage: 'Bengali',
    preferredPlatform: 'Muse India / Netflix',
    requestedByHandle: 'dub_scout',
    reason: 'Chimera Ant and Yorknew City arcs deserve full Bengali & Hindi regional dub coverage.',
    upvotes: 462,
    upvoted: false,
  },
];

export const INITIAL_WATCH_PARTIES: WatchPartyRoom[] = [
  {
    id: 'wp_1',
    title: 'Solo Leveling S2 Ep 6 — Tamil & Hindi Dub Hype Sync',
    animeTitle: 'Solo Leveling',
    episodeLabel: 'Season 2 • Episode 6',
    language: 'Tamil / Hindi / Telugu',
    platform: 'Crunchyroll',
    watchUrl: 'https://www.crunchyroll.com',
    hostHandle: 'tamil_shinobi',
    status: 'LIVE SYNC',
    viewersCount: 48,
    elapsedSeconds: 862, // 14:22
    durationSeconds: 1440, // 24:00
    messages: [
      {
        id: 'wpm_1',
        handle: 'tamil_shinobi',
        text: 'We are synced right at 14:22 on Crunchyroll! Hit play on your official Crunchyroll app to watch together.',
        timestamp: '2m ago',
      },
      {
        id: 'wpm_2',
        handle: 'hindi_hashira',
        text: 'That shadow extraction sound effect at 14:10 was insane 🔥',
        timestamp: '1m ago',
      },
    ],
  },
  {
    id: 'wp_2',
    title: 'Naruto Shippuden Ep 19 — Official Sony YAY! / Crunchyroll Sync',
    animeTitle: 'Naruto Shippuden',
    episodeLabel: 'Season 1 • Episode 19',
    language: 'Tamil / Telugu / Malayalam',
    platform: 'Crunchyroll',
    watchUrl: 'https://www.crunchyroll.com',
    hostHandle: 'telugu_otaku',
    status: 'LIVE SYNC',
    viewersCount: 31,
    elapsedSeconds: 615, // 10:15
    durationSeconds: 1420,
    messages: [
      {
        id: 'wpm_3',
        handle: 'telugu_otaku',
        text: 'Team Guy vs Kisame fight starting right now at 10:15!',
        timestamp: '3m ago',
      },
    ],
  },
];
