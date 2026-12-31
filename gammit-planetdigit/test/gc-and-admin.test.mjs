import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

function createD1FromSqlite(db) {
  return {
    prepare(sql) {
      let bindings = [];
      const stmt = {
        bind(...args) {
          bindings = args;
          return stmt;
        },
        async first() {
          return db.prepare(sql).get(...bindings) || null;
        },
        async all() {
          return { results: db.prepare(sql).all(...bindings) };
        },
        async run() {
          const info = db.prepare(sql).run(...bindings);
          return { success: true, meta: { changes: Number(info.changes || 0) } };
        },
      };
      return stmt;
    },
    async batch(stmts) {
      const results = [];
      for (const s of stmts) results.push(await s.run());
      return results;
    },
  };
}

function createEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const schema = fs.readFileSync(path.join(process.cwd(), 'schema.sql'), 'utf8');
  sqlite.exec(schema);
  return {
    DB: createD1FromSqlite(sqlite),
    ADMIN_EMAIL: 'collabs.vms@gmail.com',
    DAILY_TRIAL_SECONDS: '900',
    SKIP_SIGNUP_OTP: 'true',
    ASSETS: { fetch: () => new Response('ok') },
  };
}

test('GC earning (500/multiplayer win, 100/warm-up level), 3M pass auto-redemption, and Admin Console notifications', async () => {
  const env = createEnv();

  // 1. Register normal player
  const regPlayer = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Player One', email: 'player1@example.com', password: 'password123' }),
  }), env);
  assert.equal(regPlayer.status, 201);
  const playerData = await regPlayer.json();
  assert.equal(playerData.user.isAdmin, false);
  const playerToken = playerData.token;

  // 2. Unregistered user cannot earn GCs
  const anonEarn = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/earn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType: 'multiplayer_win', gameId: 'sky_chess' }),
  }), env);
  assert.equal(anonEarn.status, 401);

  // 3. Multiplayer win awards 500 GCs; Warm-up level awards 100 GCs
  const mpWin = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/earn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${playerToken}` },
    body: JSON.stringify({ eventType: 'multiplayer_win', gameId: 'sky_chess' }),
  }), env);
  assert.equal(mpWin.status, 200);
  const mpData = await mpWin.json();
  assert.equal(mpData.credited, 500);
  assert.equal(mpData.balance, 500);
  assert.equal(mpData.monthlyCap, 3000000);

  const wuWin = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/earn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${playerToken}` },
    body: JSON.stringify({ eventType: 'warmup_level', gameId: 'classic' }),
  }), env);
  assert.equal(wuWin.status, 200);
  const wuData = await wuWin.json();
  assert.equal(wuData.credited, 100);
  assert.equal(wuData.balance, 600);

  // 4. Credit 3,000,000 GCs in DB and redeem Gammit Monthly Pass -> 25-char code auto-applied + admin notification
  await env.DB.prepare('UPDATE users SET gc_balance = 3000000 WHERE email = ?').bind('player1@example.com').run();
  const passRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/redeem-pass', {
    method: 'POST',
    headers: { Authorization: `Bearer ${playerToken}` },
  }), env);
  assert.equal(passRes.status, 200);
  const passData = await passRes.json();
  assert.equal(passData.ok, true);
  assert.match(passData.couponCode, /^[A-Z0-9]{25}$/);
  assert.equal(passData.trial.unlimited, true);
  assert.equal(passData.balance, 0);

  // 5. Register Admin account (collabs.vms@gmail.com) and check notifications
  const regAdmin = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Admin', email: 'collabs.vms@gmail.com', password: 'adminpassword123' }),
  }), env);
  assert.equal(regAdmin.status, 201);
  const adminData = await regAdmin.json();
  assert.equal(adminData.user.isAdmin, true);

  const notifRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/admin/notifications', {
    method: 'GET',
    headers: { Authorization: `Bearer ${adminData.token}` },
  }), env);
  assert.equal(notifRes.status, 200);
  const notifData = await notifRes.json();
  assert.equal(notifData.unreadCount, 1);
  assert.equal(notifData.notifications[0].coupon_code, passData.couponCode);
  assert.equal(notifData.notifications[0].user_email, 'player1@example.com');

  // Non-admin cannot access admin notifications
  const denied = await worker.fetch(new Request('https://gammit.planetdigit.com/api/admin/notifications', {
    method: 'GET',
    headers: { Authorization: `Bearer ${playerToken}` },
  }), env);
  assert.equal(denied.status, 403);
});

test('Gammit first-time signup OTP verification & 24h (1/day/account) cooldown timer', async () => {
  const env = createEnv();
  env.SKIP_SIGNUP_OTP = 'false';
  env.DEMO_OTP_MODE = 'true';

  // 1. Register without OTP must fail
  const noOtp = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otpuser@example.com', password: 'password123' }),
  }), env);
  assert.equal(noOtp.status, 400);

  // 2. Request signup OTP succeeds
  const req1 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otpuser@example.com', password: 'password123' }),
  }), env);
  assert.equal(req1.status, 200);
  const d1 = await req1.json();
  assert.match(d1.demoCode, /^\d{6}$/);

  // 3. Second OTP request within 24 hours returns 429 with retryAfterSeconds ~ 86400
  const req2 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otpuser@example.com', password: 'password123' }),
  }), env);
  assert.equal(req2.status, 429);
  const d2 = await req2.json();
  assert.ok(d2.retryAfterSeconds > 86300);

  // 4. Complete registration with the 6-digit OTP -> gets auto 1-day unlimited welcome trial
  const regOk = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'OTP User', email: 'otpuser@example.com', password: 'password123', otp: d1.demoCode }),
  }), env);
  assert.equal(regOk.status, 201);
  const regOkData = await regOk.json();
  assert.equal(regOkData.trial.unlimited, true);
  assert.equal(regOkData.trial.reason, 'welcome_trial');

  // After 24 hours without subscription, drops back to 15 min/day trial
  await env.DB.prepare('UPDATE users SET created_at = created_at - 90000 WHERE email = ?').bind('otpuser@example.com').run();
  const meAfter24h = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/me', {
    method: 'GET',
    headers: { Authorization: `Bearer ${regOkData.token}` },
  }), env);
  assert.equal(meAfter24h.status, 200);
  const meAfterData = await meAfter24h.json();
  assert.equal(meAfterData.trial.unlimited, false);
  assert.equal(meAfterData.trial.reason, 'trial');

  // 5. Password reset OTP also respects the 1/day/account 24h limit
  const resetReq = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/reset-password/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otpuser@example.com' }),
  }), env);
  assert.equal(resetReq.status, 429);
});

test('Refer & Earn: Pro-only eligibility, 10,000 GC bonus on signup, and 10/day cap', async () => {
  const env = createEnv();

  // 1. Register a non-Pro user -> eligible: false
  const regFree = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Free User', email: 'free@example.com', password: 'password123' }),
  }), env);
  assert.equal(regFree.status, 201);
  const freeData = await regFree.json();

  const freeStatusRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/referrals/status', {
    headers: { Authorization: `Bearer ${freeData.token}` },
  }), env);
  assert.equal(freeStatusRes.status, 200);
  const freeStatus = await freeStatusRes.json();
  assert.equal(freeStatus.eligible, false);

  // 2. New signup using non-Pro user's email as referralEmail must fail with 400
  const badRefReg = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: 'Invitee Bad',
      email: 'inviteebad@example.com',
      password: 'password123',
      referralEmail: 'free@example.com',
    }),
  }), env);
  assert.equal(badRefReg.status, 400);

  // 3. Upgrade free@example.com to Pro -> eligible: true
  const futureExpiry = Math.floor(Date.now() / 1000) + 30 * 86400;
  await env.DB.prepare('UPDATE users SET subscription_expires_at = ? WHERE email = ?')
    .bind(futureExpiry, 'free@example.com')
    .run();

  const proStatusRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/referrals/status', {
    headers: { Authorization: `Bearer ${freeData.token}` },
  }), env);
  assert.equal(proStatusRes.status, 200);
  const proStatus = await proStatusRes.json();
  assert.equal(proStatus.eligible, true);
  assert.equal(proStatus.bonusPerReferral, 10000);
  assert.equal(proStatus.dailyLimit, 10);

  // 4. New user signs up with Pro user's referralEmail -> Pro user earns +10,000 GCs
  const goodRefReg = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: 'Invitee Good',
      email: 'inviteegood@example.com',
      password: 'password123',
      referralEmail: 'free@example.com',
    }),
  }), env);
  assert.equal(goodRefReg.status, 201);
  const goodRefData = await goodRefReg.json();

  const afterStatusRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/referrals/status', {
    headers: { Authorization: `Bearer ${freeData.token}` },
  }), env);
  assert.equal(afterStatusRes.status, 200);
  const afterStatus = await afterStatusRes.json();
  assert.equal(afterStatus.dailyCount, 1);
  assert.equal(afterStatus.totalReferrals, 1);
  assert.equal(afterStatus.totalCoinsEarned, 10000);

  const meRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/me', {
    headers: { Authorization: `Bearer ${freeData.token}` },
  }), env);
  const meData = await meRes.json();
  assert.equal(meData.user.gcBalance, 10000);

  // Referred friend also receives 10,000 GCs
  const inviteeMeRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/me', {
    headers: { Authorization: `Bearer ${goodRefData.token}` },
  }), env);
  const inviteeMeData = await inviteeMeRes.json();
  assert.equal(inviteeMeData.user.gcBalance, 10000);
});
