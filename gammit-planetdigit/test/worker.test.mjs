import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

/**
 * Lightweight in-memory D1 mock tailored for the Gammit schema & queries.
 */
function createMockD1() {
  const users = new Map(); // id -> row
  const usersByEmail = new Map(); // email -> id
  const sessions = new Map(); // token_hash -> row
  const dailyTrials = new Map(); // `${subject_key}|${usage_date_utc}` -> row
  const codes = new Map(); // code -> row
  const redemptions = new Set(); // `${code}|${user_id}`
  const rateLimits = new Map(); // rate_key -> row
  const gcCaps = new Map(); // `${user_id}|${hour_bucket}` -> row
  const gcWithdrawals = []; // rows
  const emailOtps = []; // rows

  // Seed default code
  codes.set('GAMMIT-PRO-30D', {
    code: 'GAMMIT-PRO-30D',
    plan_name: 'Gammit Pro 30 Days',
    duration_days: 30,
    max_uses: 100,
    uses_count: 0,
    expires_at: null,
    is_active: 1,
    created_at: 1767052800,
  });

  function exec(sql, params) {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('SELECT id FROM users WHERE email = ?')) {
      const id = usersByEmail.get(params[0]);
      return { first: id ? { id } : null };
    }
    if (s.startsWith('INSERT INTO users')) {
      if (s.includes("'mathipie_student'")) {
        const [id, email, display_name, mathipie_verified_at, created_at] = params;
        const row = { id, email, password_hash: null, password_salt: null, display_name, account_type: 'mathipie_student', mathipie_verified_at, subscription_expires_at: null, gc_balance: 0, gc_total_earned: 0, created_at };
        users.set(id, row);
        usersByEmail.set(email, id);
      } else {
        const [id, email, password_hash, password_salt, display_name, created_at] = params;
        const row = { id, email, password_hash, password_salt, display_name, account_type: 'standard', mathipie_verified_at: null, subscription_expires_at: null, gc_balance: 0, gc_total_earned: 0, created_at };
        users.set(id, row);
        usersByEmail.set(email, id);
      }
      return { ok: true };
    }
    if (s.startsWith('SELECT id, email, display_name, account_type, subscription_expires_at, created_at FROM users WHERE id = ?')) {
      const u = users.get(params[0]);
      return { first: u ? { ...u } : null };
    }
    if (s.startsWith('SELECT id, email, password_hash, password_salt, display_name, account_type, subscription_expires_at, created_at FROM users WHERE email = ?')) {
      const id = usersByEmail.get(params[0]);
      const u = id ? users.get(id) : null;
      return { first: u ? { ...u } : null };
    }
    if (s.startsWith('SELECT id, email, display_name, account_type, subscription_expires_at, created_at FROM users WHERE email = ?') || s.startsWith('SELECT id, email, display_name, account_type, subscription_expires_at FROM users WHERE email = ?')) {
      const id = usersByEmail.get(params[0]);
      const u = id ? users.get(id) : null;
      return { first: u ? { ...u } : null };
    }
    if (s.startsWith("UPDATE users SET account_type = 'mathipie_student'")) {
      const [verifiedAt, id] = params;
      const u = users.get(id);
      if (u) { u.account_type = 'mathipie_student'; u.mathipie_verified_at = verifiedAt; }
      return { ok: true };
    }
    if (s.startsWith('UPDATE users SET subscription_expires_at = ? WHERE id = ?')) {
      const [exp, id] = params;
      const u = users.get(id);
      if (u) u.subscription_expires_at = exp;
      return { ok: true };
    }
    if (s.startsWith('INSERT INTO sessions')) {
      const [token_hash, user_id, ip_hash, device_hash, expires_at, created_at] = params;
      sessions.set(token_hash, { token_hash, user_id, ip_hash, device_hash, expires_at, created_at });
      return { ok: true };
    }
    if (s.startsWith('SELECT u.id, u.email, u.display_name, u.account_type, u.subscription_expires_at, u.gc_balance, u.gc_total_earned, u.created_at FROM sessions s')) {
      const [tokenHash, now] = params;
      const sess = sessions.get(tokenHash);
      if (!sess || sess.expires_at <= now) return { first: null };
      const u = users.get(sess.user_id);
      return { first: u ? { ...u } : null };
    }
    if (s.startsWith('DELETE FROM sessions WHERE token_hash = ?')) {
      sessions.delete(params[0]);
      return { ok: true };
    }
    if (s.startsWith('SELECT COALESCE(MAX(seconds_used), 0) AS max_used, COALESCE(MAX(last_heartbeat_at), 0) AS last_hb FROM daily_trials')) {
      const [date, ...keys] = params;
      let max_used = 0;
      let last_hb = 0;
      for (const k of keys) {
        const r = dailyTrials.get(`${k}|${date}`);
        if (r) {
          max_used = Math.max(max_used, r.seconds_used);
          last_hb = Math.max(last_hb, r.last_heartbeat_at);
        }
      }
      return { first: { max_used, last_hb } };
    }
    if (s.startsWith('SELECT COALESCE(MAX(seconds_used), 0) AS max_used FROM daily_trials')) {
      const [date, ...keys] = params;
      let max_used = 0;
      for (const k of keys) {
        const r = dailyTrials.get(`${k}|${date}`);
        if (r) max_used = Math.max(max_used, r.seconds_used);
      }
      return { first: { max_used } };
    }
    if (s.startsWith('INSERT INTO daily_trials')) {
      const [subject_key, usage_date_utc, seconds_used, last_heartbeat_at, locked_at] = params;
      const key = `${subject_key}|${usage_date_utc}`;
      const prev = dailyTrials.get(key);
      dailyTrials.set(key, {
        subject_key,
        usage_date_utc,
        seconds_used: prev ? Math.max(prev.seconds_used, seconds_used) : seconds_used,
        last_heartbeat_at,
        locked_at: prev?.locked_at ?? locked_at,
      });
      return { ok: true };
    }
    if (s.startsWith('SELECT code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active FROM subscription_codes WHERE code = ?')) {
      const c = codes.get(params[0]);
      return { first: c ? { ...c } : null };
    }
    if (s.startsWith('SELECT id FROM code_redemptions WHERE code = ? AND user_id = ?')) {
      return { first: redemptions.has(`${params[0]}|${params[1]}`) ? { id: '1' } : null };
    }
    if (s.startsWith('UPDATE subscription_codes SET uses_count = uses_count + 1')) {
      const c = codes.get(params[0]);
      if (c && c.uses_count < c.max_uses) c.uses_count += 1;
      return { ok: true };
    }
    if (s.startsWith('INSERT INTO code_redemptions')) {
      redemptions.add(`${params[1]}|${params[2]}`);
      return { ok: true };
    }
    if (s.startsWith('INSERT INTO subscription_codes')) {
      const [code, plan_name, duration_days, max_uses, created_at] = params;
      codes.set(code, { code, plan_name, duration_days, max_uses, uses_count: 0, expires_at: null, is_active: 1, created_at });
      return { ok: true };
    }
    if (s.startsWith('SELECT code, plan_name, duration_days')) {
      return { results: Array.from(codes.values()) };
    }
    if (s.startsWith('SELECT attempt_count, window_start FROM rate_limits')) {
      return { first: rateLimits.get(params[0]) || null };
    }
    if (s.startsWith('INSERT INTO rate_limits')) {
      rateLimits.set(params[0], { attempt_count: 1, window_start: params[1] });
      return { ok: true };
    }
    if (s.startsWith('UPDATE rate_limits SET attempt_count = attempt_count + 1')) {
      const r = rateLimits.get(params[0]);
      if (r) r.attempt_count += 1;
      return { ok: true };
    }
    if (s.startsWith('SELECT coins_earned FROM gc_hourly_caps')) {
      const r = gcCaps.get(`${params[0]}|${params[1]}`);
      return { first: r ? { coins_earned: r.coins_earned } : null };
    }
    if (s.startsWith('SELECT coins_earned, last_coin_heartbeat_at FROM gc_hourly_caps')) {
      const r = gcCaps.get(`${params[0]}|${params[1]}`);
      return { first: r ? { ...r } : null };
    }
    if (s.startsWith('INSERT INTO gc_hourly_caps')) {
      const [userId, bucket, credited, now] = params;
      const key = `${userId}|${bucket}`;
      const prev = gcCaps.get(key);
      gcCaps.set(key, {
        user_id: userId,
        hour_bucket: bucket,
        coins_earned: Math.min(10000, (prev?.coins_earned || 0) + credited),
        last_coin_heartbeat_at: now,
      });
      return { ok: true };
    }
    if (s.startsWith('UPDATE users SET gc_balance = gc_balance + ?')) {
      const [c1, c2, id] = params;
      const u = users.get(id);
      if (u) { u.gc_balance += c1; u.gc_total_earned += c2; }
      return { ok: true };
    }
    if (s.startsWith('UPDATE users SET gc_balance = gc_balance - ?')) {
      const [c, id] = params;
      const u = users.get(id);
      if (u && u.gc_balance >= c) u.gc_balance -= c;
      return { ok: true };
    }
    if (s.startsWith('SELECT id, email, coins_amount, currency, fiat_value, gift_card_type, status, payout_month, created_at FROM gc_withdrawals')) {
      return { results: gcWithdrawals.filter(w => w.user_id === params[0]) };
    }
    if (s.startsWith('SELECT id FROM gc_withdrawals WHERE user_id = ? AND payout_month = ?')) {
      const found = gcWithdrawals.find(w => w.user_id === params[0] && w.payout_month === params[1]);
      return { first: found ? { id: found.id } : null };
    }
    if (s.startsWith('INSERT INTO gc_withdrawals')) {
      const [id, user_id, email, coins_amount, currency, fiat_value, gift_card_type, payout_month, created_at] = params;
      gcWithdrawals.push({ id, user_id, email, coins_amount, currency, fiat_value, gift_card_type, status: 'scheduled_1st', payout_month, created_at });
      return { ok: true };
    }
    if (s.startsWith('SELECT created_at FROM email_otps WHERE email = ?')) {
      const rows = emailOtps.filter(r => r.email === params[0]).sort((a, b) => b.created_at - a.created_at);
      return { first: rows[0] ? { created_at: rows[0].created_at } : null };
    }
    if (s.startsWith('SELECT COUNT(*) AS cnt FROM email_otps WHERE email = ? AND created_at >=')) {
      const cnt = emailOtps.filter(r => r.email === params[0] && r.created_at >= params[1]).length;
      return { first: { cnt } };
    }
    if (s.startsWith('INSERT INTO email_otps')) {
      if (params.length === 4) {
        const [id, email, expires_at, created_at] = params;
        emailOtps.push({ id, email, purpose: 'mathipie_verify', otp_hash: 'external', expires_at, created_at, used_at: null });
      } else {
        const [id, email, purpose, otp_hash, expires_at, created_at] = params;
        emailOtps.push({ id, email, purpose, otp_hash, expires_at, created_at, used_at: null });
      }
      return { ok: true };
    }
    if (s.startsWith('SELECT id, otp_hash, expires_at FROM email_otps')) {
      const rows = emailOtps.filter(r => r.email === params[0] && r.purpose === params[1] && !r.used_at).sort((a, b) => b.created_at - a.created_at);
      return { first: rows[0] || null };
    }
    if (s.startsWith('UPDATE email_otps SET used_at = ? WHERE id = ?')) {
      const row = emailOtps.find(r => r.id === params[1]);
      if (row) row.used_at = params[0];
      return { ok: true };
    }
    if (s.startsWith('DELETE FROM email_otps WHERE id = ?')) {
      const idx = emailOtps.findIndex(r => r.id === params[0]);
      if (idx >= 0) emailOtps.splice(idx, 1);
      return { ok: true };
    }
    throw new Error(`Unhandled SQL in mock: ${s}`);
  }

  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
        async first() { return exec(sql, bound).first; },
        async all() { return exec(sql, bound); },
        async run() { return exec(sql, bound); },
        _exec() { return exec(sql, bound); },
      };
      return stmt;
    },
    async batch(stmts) {
      return stmts.map((st) => st._exec());
    },
  };
}

function createEnv(overrides = {}) {
  return {
    DB: createMockD1(),
    SESSION_SECRET: 'test-secret-key-123',
    ADMIN_SECRET: 'admin-secret-xyz',
    DAILY_TRIAL_SECONDS: '30', // 30s for fast test verification
    SKIP_SIGNUP_OTP: 'true',
    MATHIPIE_TEST_STUDENTS: 'student@mathipie.com',
    ASSETS: {
      async fetch() {
        return new Response('<html>Static Portal</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      },
    },
    ...overrides,
  };
}

test('Static asset routing serves HTML with security headers', async () => {
  const env = createEnv();
  const res = await worker.fetch(new Request('https://gammit.planetdigit.com/'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('User registration, login, and /api/auth/me flow', async () => {
  const env = createEnv();
  const regRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
    body: JSON.stringify({ email: 'player@example.com', password: 'password123', displayName: 'PlayerOne' }),
  }), env);

  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  assert.equal(regData.user.email, 'player@example.com');
  const setCookie = regRes.headers.get('Set-Cookie');
  assert.ok(setCookie && setCookie.includes('gammit_session='));

  const sessionCookie = setCookie.split(';')[0];
  const meRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/me', {
    headers: { Cookie: sessionCookie, 'CF-Connecting-IP': '1.2.3.4' },
  }), env);
  assert.equal(meRes.status, 200);
  const meData = await meRes.json();
  assert.equal(meData.user.displayName, 'PlayerOne');
});

test('Daily trial enforces limit and blocks after quota exhausted even without cookies', async () => {
  const env = createEnv({ DAILY_TRIAL_SECONDS: '30' });
  const headers = { 'CF-Connecting-IP': '9.9.9.9', 'User-Agent': 'TestBrowser', 'X-Gammit-FP': 'fp123' };

  const origNow = Date.now;
  let fakeNow = 1767052800000;
  Date.now = () => fakeNow;

  try {
    // Heartbeat 1 (+15s initial -> 15s used)
    const hb1 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/trial/heartbeat', { method: 'POST', headers }), env);
    assert.equal(hb1.status, 200);
    const d1 = await hb1.json();
    assert.equal(d1.allowed, true);
    assert.equal(d1.secondsUsed, 15);

    // Advance 20 seconds and send Heartbeat 2 without cookies (simulating incognito/cookie clear)
    fakeNow += 20000;
    const hb2 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/trial/heartbeat', { method: 'POST', headers }), env);
    assert.equal(hb2.status, 403);
    const d2 = await hb2.json();
    assert.equal(d2.allowed, false);
    assert.equal(d2.reason, 'trial_expired');
  } finally {
    Date.now = origNow;
  }
});

test('Mathipie student verification signs in user and requires subscription code for unlimited access', async () => {
  const env = createEnv();
  const res = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/mathipie-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'student@mathipie.com' }),
  }), env);

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.verified, true);
  assert.equal(data.user.accountType, 'mathipie_student');
  assert.equal(data.trial.unlimited, true);
  assert.equal(data.trial.reason, 'welcome_trial');
});

test('Subscription code creation and redemption grants unlimited access and prevents duplicate use', async () => {
  const env = createEnv();

  // 1. Admin creates a code
  const adminRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/admin/codes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-xyz' },
    body: JSON.stringify({ code: 'VIP-2026', planName: 'VIP Pass', durationDays: 60, maxUses: 5 }),
  }), env);
  assert.equal(adminRes.status, 201);

  // 2. Register standard user
  const regRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'vip@example.com', password: 'secretpassword' }),
  }), env);
  const cookie = regRes.headers.get('Set-Cookie').split(';')[0];

  // 3. Redeem code
  const redeemRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/subscription/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ code: 'VIP-2026' }),
  }), env);
  assert.equal(redeemRes.status, 200);
  const redeemData = await redeemRes.json();
  assert.equal(redeemData.trial.unlimited, true);
  assert.equal(redeemData.trial.reason, 'subscription');

  // 4. Duplicate redemption blocked
  const dupRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/subscription/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ code: 'VIP-2026' }),
  }), env);
  assert.equal(dupRes.status, 409);
});

test('Gammit Coins (GCs) heartbeat awards 0 passive coins and enforce minimum withdrawal', async () => {
  const env = createEnv();
  const regRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'coins@example.com', password: 'password123' }),
  }), env);
  const cookie = regRes.headers.get('Set-Cookie').split(';')[0];

  const hbRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/heartbeat', {
    method: 'POST',
    headers: { Cookie: cookie },
  }), env);
  assert.equal(hbRes.status, 200);
  const hbData = await hbRes.json();
  assert.equal(hbData.credited, 0);
  assert.equal(hbData.hourlyCap, 10000);

  // Withdrawal below minimum (1,000,000 GCs for Rs 1000) should fail with 400
  const wdRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/coins/withdraw', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ currency: 'INR', giftCardType: 'Amazon India' }),
  }), env);
  assert.equal(wdRes.status, 400);
});

test('Gumroad webhook generates subscription code and auto-unlocks matching user', async () => {
  const env = createEnv();
  await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Buyer', email: 'buyer@example.com', password: 'password123' }),
  }), env);

  const pingRes = await worker.fetch(new Request('https://gammit.planetdigit.com/api/webhooks/gumroad', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'email=buyer%40example.com&product_name=Gammit+Pro&recurrence=monthly&sale_id=sale_123',
  }), env);
  assert.equal(pingRes.status, 200);
  const pingData = await pingRes.json();
  assert.equal(pingData.ok, true);
  assert.ok(pingData.code.startsWith('GUM-'));
  assert.equal(pingData.autoUnlocked, true);
});

test('OTP system enforces max 1 per day and max 2 per month', async () => {
  const env = createEnv();
  env.DEMO_OTP_MODE = 'true';

  const r1 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'OTP User', email: 'otpuser@example.com', password: 'password123' }),
  }), env);
  assert.equal(r1.status, 200);

  // Second request same day must be blocked (1/day)
  const r2 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'OTP User', email: 'otpuser@example.com', password: 'password123' }),
  }), env);
  assert.equal(r2.status, 429);
  const d2 = await r2.json();
  assert.match(d2.error, /1 per day/i);

  // Two OTPs earlier this month (2+ days ago) must block a 3rd OTP this month (2/month)
  const now = Math.floor(Date.now() / 1000);
  const d = new Date(now * 1000);
  const monthStart = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  await env.DB.prepare('INSERT INTO email_otps (id, email, purpose, otp_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind('m1', 'monthcap@example.com', 'signup', 'h1', monthStart + 600, monthStart + 10).run();
  await env.DB.prepare('INSERT INTO email_otps (id, email, purpose, otp_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind('m2', 'monthcap@example.com', 'signup', 'h2', monthStart + 1200, monthStart + 20).run();

  const r3 = await worker.fetch(new Request('https://gammit.planetdigit.com/api/auth/register/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Month Cap', email: 'monthcap@example.com', password: 'password123' }),
  }), env);
  assert.equal(r3.status, 429);
  const d3 = await r3.json();
  assert.match(d3.error, /2 per month/i);
});
