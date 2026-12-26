import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  LEGACY_PERSONAL_STORAGE_KEYS,
  getOwnProfileStorageKey,
  transitionAccountStorage,
} from '../src/utils/accountIsolation';
import {
  OWN_PROFILE_STORAGE_KEY,
  getOwnCommunityProfile,
  saveOwnCommunityProfile,
  resolveCommunityProfileByHandle,
} from '../src/utils/communityHubData';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return Array.from(this.map.keys());
  }
}

function withMockLocalStorage<T>(storage: MemoryStorage, fn: () => T): T {
  const prev = (globalThis as any).localStorage;
  (globalThis as any).localStorage = storage;
  try {
    return fn();
  } finally {
    if (prev === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prev;
    }
  }
}

test('Signed-out getOwnCommunityProfile returns blank neutral state and ignores/purges stale unscoped key', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    OWN_PROFILE_STORAGE_KEY,
    JSON.stringify({
      handle: 'prasanth',
      displayName: 'Prasanth',
      bio: 'Leaked bio',
      rankTier: 'Genin',
      squadId: 'malayalam-scouts',
      squadName: 'Malayalam Scouts',
      languageFlair: 'Malayalam Scout',
      xp: 4250,
      streakDays: 14,
    })
  );

  const guestProfile = withMockLocalStorage(storage, () => getOwnCommunityProfile(null));

  assert.equal(guestProfile.handle, '');
  assert.equal(guestProfile.displayName, '');
  assert.equal(guestProfile.bio, '');
  assert.equal(guestProfile.rankTier, '');
  assert.equal(guestProfile.squadId, '');
  assert.equal(guestProfile.squadName, '');
  assert.equal(guestProfile.languageFlair, '');
  assert.equal(guestProfile.xp, 0);
  assert.equal(guestProfile.streakDays, 0);
  assert.deepEqual(guestProfile.favoriteDubs, []);
  assert.deepEqual(guestProfile.tierLists, []);
  assert.deepEqual(guestProfile.reviews, []);

  // Legacy unscoped key was purged
  assert.equal(storage.getItem(OWN_PROFILE_STORAGE_KEY), null);
});

test('Guest saveOwnCommunityProfile never writes to localStorage', () => {
  const storage = new MemoryStorage();
  const result = withMockLocalStorage(storage, () =>
    saveOwnCommunityProfile(
      {
        handle: 'should_not_persist',
        displayName: 'Guest',
        squadId: 'malayalam-scouts',
      },
      null
    )
  );
  assert.equal(result.handle, '');
  assert.deepEqual(storage.keys(), []);
});

test('Signed-in profiles are strictly isolated per Clerk userId under anidub_profile_<userId>', () => {
  const storage = new MemoryStorage();
  // Seed stale legacy unscoped key too — signed-in user MUST ignore it
  storage.setItem(
    OWN_PROFILE_STORAGE_KEY,
    JSON.stringify({ handle: 'prasanth', displayName: 'Prasanth', squadName: 'Malayalam Scouts' })
  );

  const userA = { id: 'user_A', name: 'Aarav', email: 'aarav@example.com' };
  const userB = { id: 'user_B', name: 'K', email: 'k@example.com' };

  withMockLocalStorage(storage, () => {
    const initialA = getOwnCommunityProfile(userA);
    assert.equal(initialA.handle, 'aarav');
    assert.equal(initialA.displayName, 'Aarav');
    assert.equal(initialA.bio, '');
    assert.equal(initialA.rankTier, '');
    assert.equal(initialA.squadName, '');
    assert.equal(initialA.xp, 0);
    assert.equal(storage.getItem(OWN_PROFILE_STORAGE_KEY), null);

    saveOwnCommunityProfile(
      { handle: 'aarav_tamil', bio: 'Tamil dub fan', squadId: 'tamil-shinobi' },
      userA
    );
    assert.ok(storage.getItem(getOwnProfileStorageKey('user_A')));
    assert.equal(storage.getItem(OWN_PROFILE_STORAGE_KEY), null);

    // User B must NOT see User A's handle/squad, and short name never falls back to 'prasanth'
    const initialB = getOwnCommunityProfile(userB);
    assert.equal(initialB.handle, '');
    assert.equal(initialB.displayName, 'K');
    assert.equal(initialB.bio, '');
    assert.equal(initialB.squadName, '');
    assert.notEqual(initialB.handle, 'prasanth');
    assert.notEqual(initialB.handle, 'aarav_tamil');

    // User A still has their saved handle when queried again
    const loadedA = getOwnCommunityProfile(userA);
    assert.equal(loadedA.handle, 'aarav_tamil');
    assert.equal(loadedA.squadName, 'Tamil Shinobi');
  });
});

test('transitionAccountStorage clears legacy unscoped profile key on logout and account switch', () => {
  assert.ok(LEGACY_PERSONAL_STORAGE_KEYS.includes('anidub_community_own_profile_v1'));

  const storage = new MemoryStorage();
  storage.setItem(OWN_PROFILE_STORAGE_KEY, JSON.stringify({ handle: 'prasanth' }));
  storage.setItem('anidub_profile_user_A', JSON.stringify({ handle: 'aarav_tamil' }));

  const logoutRes = transitionAccountStorage('user_A', null, { storage });
  assert.ok(logoutRes.clearedKeys.includes(OWN_PROFILE_STORAGE_KEY));
  assert.equal(storage.getItem(OWN_PROFILE_STORAGE_KEY), null);
});

test('resolveCommunityProfileByHandle never falls back to blank/leaked guest own profile', () => {
  const storage = new MemoryStorage();
  withMockLocalStorage(storage, () => {
    const empty = resolveCommunityProfileByHandle('', null);
    assert.equal(empty.handle, '');
    assert.equal(empty.displayName, '');
    assert.equal(empty.rankTier, '');
    assert.equal(empty.squadName, '');

    const unknown = resolveCommunityProfileByHandle('fresh_visitor', null);
    assert.equal(unknown.handle, 'fresh_visitor');
    assert.equal(unknown.rankTier, '');
    assert.equal(unknown.squadName, '');
    assert.equal(unknown.xp, 0);
  });
});

test('ProfileView gates @handle card behind user auth and PublicProfileModal removes prasanth placeholder', () => {
  const profileViewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ProfileView.tsx'),
    'utf8'
  );
  assert.match(
    profileViewSrc,
    /\{user && \(\s*<div\s+data-testid="profile-community-handle-card"/
  );
  assert.doesNotMatch(profileViewSrc, /prasanth/i);
  assert.doesNotMatch(profileViewSrc, /Malayalam Scouts/i);

  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/community/PublicProfileModal.tsx'),
    'utf8'
  );
  assert.doesNotMatch(modalSrc, /placeholder="prasanth"/i);

  const hubDataSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/utils/communityHubData.ts'),
    'utf8'
  );
  assert.doesNotMatch(hubDataSrc, /'prasanth'/i);
  assert.doesNotMatch(hubDataSrc, /'Prasanth'/i);
});
