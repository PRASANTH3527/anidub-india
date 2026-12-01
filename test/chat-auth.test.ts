import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVerifiedChatIdentity,
  getVerifiedClerkUsername,
  isReservedChatName,
  validateChatSender,
} from '../src/utils/chatIdentity';
import { ChatRoom } from '../src/chat-room';
import { onRequest } from '../functions/api/[[route]]';

function createMockWebSocket() {
  const sent: string[] = [];
  let attachment: any = null;
  return {
    sent,
    send(payload: string) {
      sent.push(payload);
    },
    serializeAttachment(data: any) {
      attachment = data;
    },
    deserializeAttachment() {
      return attachment;
    },
    close() {},
  };
}

function createSignedJwt(payload: Record<string, any>, privateKeyPem: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = Buffer.from(
    JSON.stringify({
      iat: now - 5,
      nbf: now - 5,
      exp: now + 300,
      azp: 'https://anidub.in',
      ...payload,
    })
  ).toString('base64url');
  const unsigned = `${header}.${fullPayload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKeyPem).toString('base64url');
  return `${unsigned}.${sig}`;
}

test('Reserved names protection blocks Admin, System, Moderator, obfuscations, and configured ADMIN_EMAIL', () => {
  const env = { ADMIN_EMAIL: 'chief.curator@anidub.in' };

  assert.equal(isReservedChatName('Admin', env), true);
  assert.equal(isReservedChatName('ADMIN', env), true);
  assert.equal(isReservedChatName('A_d.m-i n', env), true);
  assert.equal(isReservedChatName('System', env), true);
  assert.equal(isReservedChatName('Moderator', env), true);
  assert.equal(isReservedChatName('mod', env), true);
  assert.equal(isReservedChatName('Staff', env), true);
  assert.equal(isReservedChatName('AniDub Bot', env), true);
  assert.equal(isReservedChatName('chief.curator@anidub.in', env), true);
  assert.equal(isReservedChatName('chief.curator', env), true);

  assert.equal(isReservedChatName('Rohan_Dubs', env), false);
  assert.equal(isReservedChatName('ChennaiOtaku', env), false);
});

test('getVerifiedClerkUsername and validateChatSender enforce exact Clerk identity and reject spoofing', () => {
  const env = { ADMIN_EMAIL: 'boss@anidub.in' };
  const regularUser = {
    id: 'user_regular_123',
    username: 'otaku_rohan',
    firstName: 'Rohan',
    lastName: 'K',
    primaryEmailAddress: { emailAddress: 'rohan@example.com' },
  };

  const clientUsername = getVerifiedClerkUsername(regularUser);
  assert.equal(clientUsername, 'otaku_rohan');

  const identity = buildVerifiedChatIdentity({
    userId: regularUser.id,
    email: 'rohan@example.com',
    isAdmin: false,
    clerkUser: regularUser,
  });
  assert.ok(identity);

  // Matching verified username is allowed
  const validResult = validateChatSender({
    claimedUsername: 'otaku_rohan',
    identity,
    env,
  });
  assert.equal(validResult.ok, true);
  assert.equal(validResult.verifiedUsername, 'otaku_rohan');

  // Impersonating another user is rejected with 403 USERNAME_MISMATCH
  const spoofOther = validateChatSender({
    claimedUsername: 'another_user',
    identity,
    env,
  });
  assert.equal(spoofOther.ok, false);
  assert.equal(spoofOther.status, 403);
  assert.equal(spoofOther.code, 'USERNAME_MISMATCH');

  // Claiming reserved names as regular user is rejected with 403 RESERVED_USERNAME
  for (const reserved of ['Admin', 'System', 'Moderator', 'boss@anidub.in', 'boss']) {
    const res = validateChatSender({
      claimedUsername: reserved,
      identity,
      env,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.equal(res.code, 'RESERVED_USERNAME');
  }

  // Missing username is rejected with 400
  const missingResult = validateChatSender({
    claimedUsername: '',
    identity,
    env,
  });
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.status, 400);
  assert.equal(missingResult.code, 'MISSING_USERNAME');

  // Even if a regular user somehow set their Clerk profile name to "Admin", non-admins get safe fallback & cannot broadcast "Admin"
  const cheekyUserIdentity = buildVerifiedChatIdentity({
    userId: 'user_998877',
    username: 'Admin',
    email: 'cheeky@example.com',
    isAdmin: false,
  });
  const cheekyAttempt = validateChatSender({
    claimedUsername: 'Admin',
    identity: cheekyUserIdentity,
    env,
  });
  assert.equal(cheekyAttempt.ok, false);
  assert.equal(cheekyAttempt.code, 'RESERVED_USERNAME');

  // Actual Admin can send with their verified admin profile
  const adminIdentity = buildVerifiedChatIdentity({
    userId: 'user_admin_1',
    username: 'Admin',
    email: 'boss@anidub.in',
    isAdmin: true,
  });
  const adminCheck = validateChatSender({
    claimedUsername: 'Admin',
    identity: adminIdentity,
    env,
  });
  assert.equal(adminCheck.ok, true);
  assert.equal(adminCheck.verifiedUsername, 'Admin');

  // User summary object { id, name, email } (like App.tsx currentUserSummary) resolves to "Prasanth" instead of "User_hUrD3s"
  const summaryUser = {
    id: 'user_2xYzAbChUrD3s',
    name: 'Prasanth',
    email: 'prasanth@example.com',
    isAdmin: false,
  };
  assert.equal(getVerifiedClerkUsername(summaryUser), 'Prasanth');

  // Even if a client sends its own auto-generated User_xxxxxx fallback ID while JWT claims have "Prasanth",
  // validateChatSender recognizes it as the same authenticated Clerk user and normalizes to "Prasanth"
  const prasanthIdentity = buildVerifiedChatIdentity({
    userId: 'user_2xYzAbChUrD3s',
    email: 'prasanth@example.com',
    claims: { sub: 'user_2xYzAbChUrD3s', name: 'Prasanth' },
  });
  const fallbackCheck = validateChatSender({
    claimedUsername: 'User_hUrD3s',
    identity: prasanthIdentity,
    env,
  });
  assert.equal(fallbackCheck.ok, true);
  assert.equal(fallbackCheck.verifiedUsername, 'Prasanth');
});

test('ChatRoom Durable Object rejects URL ?token=, authenticates via initial { type: "auth" } payload, and rejects spoofed WS messages', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const env = {
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicKey,
  };

  const connectedSockets: any[] = [];
  const fakeState = {
    getWebSockets: () => connectedSockets,
  };
  const room = new ChatRoom(fakeState, env);

  // 1. Passing JWT token in URL query string must be rejected with 401 URL_TOKEN_FORBIDDEN
  const urlTokenReq = new Request('https://anidub.in/ws?token=leaked.jwt.token', {
    headers: { Upgrade: 'websocket' },
  });
  const urlTokenRes = await room.fetch(urlTokenReq);
  assert.equal(urlTokenRes.status, 401);
  const urlTokenJson: any = await urlTokenRes.json();
  assert.equal(urlTokenJson.code, 'URL_TOKEN_FORBIDDEN');

  // 2. Unauthenticated WS frame before sending `{ type: 'auth', token }` must be rejected with UNAUTHORIZED
  const pendingWs = createMockWebSocket();
  connectedSockets.push(pendingWs);
  const preAuthRes = await room.processMessageForSocket(
    pendingWs,
    JSON.stringify({ id: 'msg_preauth', user: 'tamil_otaku', text: 'Too early!' })
  );
  assert.equal(preAuthRes.accepted, false);
  assert.equal(preAuthRes.code, 'UNAUTHORIZED');

  // 3. Initial `{ type: 'auth', token }` payload authenticates the socket cleanly
  const validJwt = createSignedJwt(
    {
      sub: 'user_clerk_42',
      sid: 'sess_42',
      username: 'tamil_otaku',
      email: 'tamil_otaku@example.com',
      azp: 'https://anidub-india-a1y.pages.dev',
    },
    privateKey
  );
  const authRes = await room.processMessageForSocket(
    pendingWs,
    JSON.stringify({ type: 'auth', token: validJwt, username: 'tamil_otaku' })
  );
  assert.equal(authRes.accepted, true);
  assert.equal(authRes.payload?.type, 'auth_ok');
  assert.equal(authRes.payload?.user, 'tamil_otaku');

  const senderWs = pendingWs;
  const bystanderWs = createMockWebSocket();
  connectedSockets.push(bystanderWs);

  // 4. Spoofed username payload -> rejected, error event sent to senderWs, nothing broadcast to bystanderWs
  const spoofedRes = await room.processMessageForSocket(
    senderWs,
    JSON.stringify({
      id: 'msg_spoof_1',
      user: 'Admin',
      text: 'I am pretending to be Admin!',
    })
  );
  assert.equal(spoofedRes.accepted, false);
  assert.equal(spoofedRes.code, 'RESERVED_USERNAME');
  assert.equal(bystanderWs.sent.length, 0);

  const errFrame = JSON.parse(senderWs.sent[senderWs.sent.length - 1]);
  assert.equal(errFrame.type, 'error');
  assert.equal(errFrame.code, 'RESERVED_USERNAME');
  assert.equal(errFrame.messageId, 'msg_spoof_1');
  assert.ok(errFrame.error.includes('reserved'));

  // 5. Mismatched non-reserved username -> rejected with USERNAME_MISMATCH
  const mismatchRes = await room.processMessageForSocket(
    senderWs,
    JSON.stringify({
      id: 'msg_spoof_2',
      user: 'SomeOtherUser',
      text: 'Trying another name',
    })
  );
  assert.equal(mismatchRes.accepted, false);
  assert.equal(mismatchRes.code, 'USERNAME_MISMATCH');
  assert.equal(bystanderWs.sent.length, 0);

  // 6. Valid verified username -> accepted and broadcasted to all connected sockets with server-stamped clerk_user_id
  const validRes = await room.processMessageForSocket(
    senderWs,
    JSON.stringify({
      id: 'msg_valid_1',
      user: 'tamil_otaku',
      text: 'Hello everyone!',
    })
  );
  assert.equal(validRes.accepted, true);
  assert.equal(bystanderWs.sent.length, 1);
  const broadcastFrame = JSON.parse(bystanderWs.sent[0]);
  assert.equal(broadcastFrame.user, 'tamil_otaku');
  assert.equal(broadcastFrame.clerk_user_id, 'user_clerk_42');
  assert.equal(broadcastFrame.text, 'Hello everyone!');
});

test('/api/chat POST and /ws enforce Clerk JWT auth and reject impersonation with cryptographic tokens', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const env = {
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicKey,
    DB: null,
  };

  // 1. Unauthenticated /api/chat POST -> 401
  const unauthChatRes = await onRequest({
    request: new Request('https://anidub.in/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'Admin', text: 'Spoof attempt' }),
    }),
    env,
  });
  assert.equal(unauthChatRes.status, 401);

  // 2. URL ?token= on /ws -> rejected with 401 URL_TOKEN_FORBIDDEN, and forged Bearer token -> 401
  const urlTokenWsRes = await onRequest({
    request: new Request('https://anidub.in/ws?token=invalid.jwt.token&username=Admin', {
      headers: { Upgrade: 'websocket' },
    }),
    env,
  });
  assert.equal(urlTokenWsRes.status, 401);
  const urlTokenWsJson: any = await urlTokenWsRes.json();
  assert.equal(urlTokenWsJson.code, 'URL_TOKEN_FORBIDDEN');

  const forgedBearerWsRes = await onRequest({
    request: new Request('https://anidub.in/ws', {
      headers: {
        Upgrade: 'websocket',
        Authorization: 'Bearer invalid.jwt.token',
      },
    }),
    env,
  });
  assert.equal(forgedBearerWsRes.status, 401);

  // 3. Valid signed Clerk user JWT attempting to impersonate "Admin" on POST /api/chat -> 403
  const regularJwt = createSignedJwt(
    {
      sub: 'user_signed_101',
      sid: 'sess_101',
      username: 'verified_listener',
      email: 'listener@example.com',
    },
    privateKey
  );

  const spoofPostRes = await onRequest({
    request: new Request('https://anidub.in/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regularJwt}`,
      },
      body: JSON.stringify({ user: 'Admin', text: 'Trying to impersonate admin' }),
    }),
    env,
  });
  assert.equal(spoofPostRes.status, 403);
  const spoofPostJson: any = await spoofPostRes.json();
  assert.equal(spoofPostJson.code, 'RESERVED_USERNAME');

  // 4. Valid signed Clerk user JWT attempting to claim another user's username on /ws handshake via Bearer header -> 403
  const spoofWsHandshake = await onRequest({
    request: new Request('https://anidub.in/ws?username=System', {
      headers: {
        Upgrade: 'websocket',
        Authorization: `Bearer ${regularJwt}`,
      },
    }),
    env,
  });
  assert.equal(spoofWsHandshake.status, 403);

  // 5. Valid signed Clerk user JWT posting with their exact verified username -> 200 & stamped username
  const validPostRes = await onRequest({
    request: new Request('https://anidub.in/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regularJwt}`,
      },
      body: JSON.stringify({ user: 'verified_listener', text: 'Great Tamil dub!' }),
    }),
    env,
  });
  assert.equal(validPostRes.status, 200);
  const validPostJson: any = await validPostRes.json();
  assert.equal(validPostJson.success, true);
  assert.equal(validPostJson.message.user, 'verified_listener');
  assert.equal(validPostJson.message.clerk_user_id, 'user_signed_101');

  // 6. Explicit token passed directly in JSON payload with a Cloudflare Pages preview/production subdomain azp -> 200
  const subdomainJwt = createSignedJwt(
    {
      sub: 'user_subdomain_202',
      sid: 'sess_202',
      username: 'Prasanth',
      azp: 'https://preview-123.anidub-india-a1y.pages.dev',
    },
    privateKey
  );
  const explicitPayloadRes = await onRequest({
    request: new Request('https://anidub-india-a1y.pages.dev/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'message',
        user: 'Prasanth',
        text: 'Hello from preview subdomain!',
        token: subdomainJwt,
      }),
    }),
    env,
  });
  assert.equal(explicitPayloadRes.status, 200);
  const explicitPayloadJson: any = await explicitPayloadRes.json();
  assert.equal(explicitPayloadJson.success, true);
  assert.equal(explicitPayloadJson.message.user, 'Prasanth');
  assert.equal(explicitPayloadJson.message.clerk_user_id, 'user_subdomain_202');
});

test('LiveChat.tsx and AnimeDetailPage.tsx enforce Clerk verified username and handle errors cleanly', () => {
  const liveChatCode = fs.readFileSync(path.join(process.cwd(), 'src/components/LiveChat.tsx'), 'utf-8');
  assert.ok(liveChatCode.includes('fetchChatMessages'));
  assert.ok(liveChatCode.includes('sendChatMessage'));
  assert.ok(liveChatCode.includes('document.hidden'));
  assert.ok(liveChatCode.includes('getVerifiedClerkUsername(user)'));
  assert.ok(liveChatCode.includes('setChatError(errorText)'));
  assert.equal(liveChatCode.includes('new WebSocket('), false, 'LiveChat must use Free-Tier D1 cursor polling, not paid WebSockets');

  const detailPageCode = fs.readFileSync(path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'), 'utf-8');
  assert.ok(detailPageCode.includes('getVerifiedClerkUsername(user)'));
  assert.ok(detailPageCode.includes("msgData?.type === 'error'"));
});

test('getCloudflareWsUrl omits URL tokens and anime-chat worker sets CORS headers for anidub-india-a1y.pages.dev', async () => {
  const { getCloudflareWsUrl } = await import('../src/config/cloudflare');
  const wsUrl = getCloudflareWsUrl('/ws');
  assert.equal(wsUrl, 'wss://anime-chat.samayaprasanth0.workers.dev/ws');
  assert.equal(wsUrl.includes('token='), false);

  const edgeModule = await import('../src/edge-entry');
  const preflightRes = await edgeModule.default.fetch(
    new Request('https://anime-chat.samayaprasanth0.workers.dev/ws', {
      method: 'OPTIONS',
      headers: { Origin: 'https://anidub-india-a1y.pages.dev' },
    }),
    { DB: null }
  );
  assert.equal(preflightRes.status, 204);
  assert.equal(preflightRes.headers.get('Access-Control-Allow-Origin'), 'https://anidub-india-a1y.pages.dev');

  const room = new ChatRoom({}, {});
  const roomOptionsRes = await room.fetch(
    new Request('https://anime-chat.samayaprasanth0.workers.dev/ws', {
      method: 'OPTIONS',
      headers: { Origin: 'https://anidub-india-a1y.pages.dev' },
    })
  );
  assert.equal(roomOptionsRes.status, 204);
  assert.equal(roomOptionsRes.headers.get('Access-Control-Allow-Origin'), 'https://anidub-india-a1y.pages.dev');
});

test('edge-entry.ts and functions/api/[[route]].ts preserve non-enumerable Cloudflare env secret bindings without spread loss', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const secretBackingStore: Record<string, any> = {
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicKey,
    CLERK_SECRET_KEY: '',
    DB: null,
  };

  // Simulate Cloudflare workerd Proxy env where secrets are accessible via env.KEY but omitted from Object.keys / {...env}
  const proxyEnv = new Proxy({}, {
    get(_target, prop) {
      return secretBackingStore[String(prop)];
    },
    ownKeys() {
      return [];
    },
  });

  const jwt = createSignedJwt(
    {
      sub: 'user_proxy_secret_1',
      sid: 'sess_proxy_1',
      username: 'Prasanth',
      azp: 'https://anidub-india-a1y.pages.dev',
    },
    privateKey
  );

  const edgeModule = await import('../src/edge-entry');
  const res = await edgeModule.default.fetch(
    new Request('https://anime-chat.samayaprasanth0.workers.dev/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://anidub-india-a1y.pages.dev',
      },
      body: JSON.stringify({
        type: 'message',
        user: 'Prasanth',
        text: 'Testing live env secret propagation',
        token: jwt,
      }),
    }),
    proxyEnv as any
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://anidub-india-a1y.pages.dev');
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.message.clerk_user_id, 'user_proxy_secret_1');
});

test('verifyChatTokenDirect rejects unverified or invalid JWT tokens with strict signature verification', async () => {
  const { verifyChatTokenDirect } = await import('../src/utils/auth');

  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'unknown_kid' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_jwks_fallback_99',
      username: 'FallbackUser',
      email: 'fallback@example.com',
      email_verified: true,
    })
  ).toString('base64url');
  const invalidJwt = `${header}.${payload}.fake_signature_xyz`;

  const session = await verifyChatTokenDirect(invalidJwt, {
    CLERK_SECRET_KEY: 'sk_test_fake_key_for_jwks_test',
  });

  assert.equal(session.authenticated, false);
  assert.equal(session.userId, null);
});

test('formatChatAnimeAttachment and parseChatAnimeAttachment round-trip anime share cards cleanly without backend schema changes', async () => {
  const {
    formatChatAnimeAttachment,
    parseChatAnimeAttachment,
  } = await import('../src/utils/chatModeration');

  const attachment = {
    id: 42,
    title: 'Solo Leveling',
    year: 2024,
    image: 'https://cdn.example.com/solo.jpg',
    languages: ['Tamil', 'Hindi', 'Telugu'],
    slug: 'solo-leveling',
  };

  const encoded = formatChatAnimeAttachment('Peak Tamil dub!', attachment);
  assert.ok(encoded.includes('Peak Tamil dub!'));
  assert.ok(encoded.includes('[ANIME_CARD:'));

  const decoded = parseChatAnimeAttachment(encoded);
  assert.equal(decoded.text, 'Peak Tamil dub!');
  assert.ok(decoded.attachment);
  assert.equal(decoded.attachment?.title, 'Solo Leveling');
  assert.equal(decoded.attachment?.year, 2024);
  assert.deepEqual(decoded.attachment?.languages, ['Tamil', 'Hindi', 'Telugu']);

  const plain = parseChatAnimeAttachment('Just a normal message');
  assert.equal(plain.text, 'Just a normal message');
  assert.equal(plain.attachment, null);
});

test('validateUserHandle and resolveCommunityProfileByHandle enforce ^[a-z0-9_]{3,20}$ format, check uniqueness, and resolve seeded & dynamic profiles', async () => {
  const {
    validateUserHandle,
    resolveCommunityProfileByHandle,
    SEEDED_COMMUNITY_PROFILES,
  } = await import('../src/utils/communityHubData');

  assert.equal(Object.keys(SEEDED_COMMUNITY_PROFILES).length, 5);

  // Valid available handle
  const validRes = validateUserHandle('@chennai_shinobi_99');
  assert.equal(validRes.valid, true);
  assert.equal(validRes.normalized, 'chennai_shinobi_99');
  assert.equal(validRes.message, '@chennai_shinobi_99 available ✓');

  // Invalid characters or length
  const shortRes = validateUserHandle('ab');
  assert.equal(shortRes.valid, false);

  const invalidCharsRes = validateUserHandle('bad-handle!');
  assert.equal(invalidCharsRes.valid, false);

  // Taken seeded handle when not owned by current user
  const takenRes = validateUserHandle('tamil_shinobi', 'my_own_handle');
  assert.equal(takenRes.valid, false);
  assert.ok(takenRes.message.includes('already claimed'));

  // Allowed when it is the user's current handle
  const ownRes = validateUserHandle('tamil_shinobi', 'tamil_shinobi');
  assert.equal(ownRes.valid, true);

  // Resolve seeded creator profile
  const seeded = resolveCommunityProfileByHandle('@hindi_hashira');
  assert.equal(seeded.handle, 'hindi_hashira');
  assert.equal(seeded.rankTier, 'Dub Legend');

  // Resolve dynamic unknown handle cleanly with zero fabricated counts or verified badges
  const dynamic = resolveCommunityProfileByHandle('new_otaku_fan');
  assert.equal(dynamic.handle, 'new_otaku_fan');
  assert.equal(dynamic.followersCount, 0);
  assert.equal(dynamic.followingCount, 0);
  assert.equal(dynamic.isVerifiedCreator, false);
  assert.ok(Array.isArray(dynamic.favoriteDubs));
});



