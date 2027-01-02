/**
 * Gammit.planetdigit.com — Cloudflare Worker Backend & Static Asset Router
 *
 * Features:
 * 1. Independent user auth (Email + Password, PBKDF2-SHA256) stored in gammit_db (D1).
 * 2. Mathipie Student Verification via read-only HTTPS API (no shared database).
 * 3. Tamper-resistant 15-minute (900s) daily free trial tracked server-side across
 *    user ID, signed HTTP-only device cookie, and hashed IP + client fingerprint.
 * 4. Subscription code redemption & admin code generation.
 * 5. Fast static asset serving via Cloudflare Workers Static Assets (env.ASSETS).
 */

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days
const DEVICE_TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year
const DEFAULT_DAILY_TRIAL_SECONDS = 900; // 15 minutes
const GAMMIT_OTP_COOLDOWN_SECONDS = 86400; // 24 hours (1 OTP/day/account)
const GAMMIT_OTP_MAX_PER_MONTH = 2; // Max 2 OTPs per UTC month per account
const GAMMIT_OTP_TTL_SECONDS = 600; // 10 minutes
const GC_PER_RUPEE = 10000; // 10,000 GCs = Re 1
const GC_MAX_PER_HOUR = 10000; // Max 10,000 Gammit Coins per hour across all games
const GC_MAX_PER_MONTH = 3000000; // Max 3,000,000 Gammit Coins per month (Rs 300)
const GC_MULTIPLAYER_WIN = 500; // 500 GCs per win from multiplayer games only
const GC_WARMUP_LEVEL = 100; // 100 GCs per level completion from warm-ups only
const GC_MONTHLY_PASS_COST = 3000000; // 3,000,000 GCs (Rs 300) for Gammit Monthly Pass
const GC_REFERRAL_BONUS = 10000; // 10,000 GCs per successful referral signup
const MAX_REFERRALS_PER_DAY = 10; // Max 10 referrals per UTC day
const GC_MIN_WITHDRAW_INR = 3000000; // Rs 300/month threshold (max monthly collection)
const GC_MIN_WITHDRAW_USD = 3000000; // Rs 300/month threshold

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Handle API routes
    if (url.pathname.startsWith('/api/')) {
      const resp = await handleApiRequest(request, url, env, ctx);
      const h = new Headers(resp.headers);
      const ch = corsHeaders(request);
      Object.entries(ch).forEach(([k, v]) => { if (!h.has(k)) h.set(k, v); });
      return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
    }

    // Proxy hosted partner/multiplayer apps under gammit.planetdigit.com/<app>/
    const PROXIED_APPS = [
      { prefix: '/sbc-2', upstream: '/sbc-2' },
      { prefix: '/oceanic-tic-tac-toe', upstream: '/oceanic-tic-tac-toe' },
      { prefix: '/cosmicwordle', upstream: '/cosmicwordle' },
      { prefix: '/sky-chess', upstream: '/sky-chess' },
      { prefix: '/connect4', upstream: '/connect4-II' },
      { prefix: '/connect4-II', upstream: '/connect4-II' },
      { prefix: '/frostbie-hoops', upstream: '/frostbie-hoops' },
      { prefix: '/crypto-hack', upstream: '/crypto-hack' },
    ];
    const matchedApp = PROXIED_APPS.find(p => url.pathname === p.prefix || url.pathname.startsWith(p.prefix + '/'));
    if (matchedApp) {
      if (url.pathname === matchedApp.prefix) {
        return Response.redirect(`${url.origin}${matchedApp.prefix}/${url.search}`, 301);
      }
      const restPath = url.pathname.slice(matchedApp.prefix.length);
      const upstream = await fetch(`https://cvms12.github.io${matchedApp.upstream}${restPath}${url.search}`, {
        method: request.method,
        headers: { 'User-Agent': request.headers.get('User-Agent') || 'Gammit-Edge-Proxy' },
      });
      const h = new Headers(upstream.headers);
      h.delete('x-frame-options');
      h.delete('content-security-policy');
      const ct = (h.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') && upstream.status === 200) {
        let html = await upstream.text();
        if (!html.includes('gammit-linked-guard.js')) {
          html = html.replace(/<\/body>/i, '<script src="/js/gammit-linked-guard.js?v=20270102b"></script>\n</body>');
        }
        h.delete('content-length');
        return new Response(html, { status: upstream.status, statusText: upstream.statusText, headers: h });
      }
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: h });
    }

    // Serve static files smoothly from Cloudflare's edge CDN
    if (env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return json({ error: 'Static assets binding not configured' }, 500);
  },
};

async function handleApiRequest(request, url, env) {
  const method = request.method.toUpperCase();
  const path = url.pathname;

  // CORS preflight for local/cross-subdomain calls if needed
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '127.0.0.1';
    const ua = request.headers.get('User-Agent') || 'unknown';
    const fpHeader = request.headers.get('X-Gammit-FP') || '';
    const secret = env.SESSION_SECRET || 'dev-insecure-secret-change-in-prod';

    const ipHash = await sha256Hex(`${ip}|${secret}`);
    // Cross-browser device fingerprint (excludes User-Agent so Chrome/Firefox/Edge on the same device share the same 15-min quota)
    const fpHash = await sha256Hex(`${fpHeader}|${ip}|${secret}`);

    const cookies = parseCookies(request.headers.get('Cookie') || '');
    const authHdr = request.headers.get('Authorization') || '';
    const bearerToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const deviceInfo = await resolveOrCreateDeviceId(cookies.gammit_device, secret);
    const currentUser = await resolveSessionUser(cookies.gammit_session || bearerToken, env.DB, now);

    // Health check
    if (path === '/api/health' && method === 'GET') {
      return json({ ok: true, service: 'gammit-planetdigit', utcDate: getUtcDateString(now) });
    }

    // Auth: Request Signup OTP (First-time signup only; 1 OTP/day/account)
    if (path === '/api/auth/register/request-otp' && method === 'POST') {
      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      const password = String(body?.password || '');
      const referralEmail = normalizeEmail(body?.referralEmail || '');

      if (!isValidEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);
      if (password.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);

      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (existing) return json({ error: 'An account with this email already exists. Please sign in.' }, 409);

      if (referralEmail) {
        if (!isValidEmail(referralEmail) || referralEmail === email) {
          return json({ error: 'Please enter a valid referral email address (cannot be your own email).' }, 400);
        }
        const refUser = await env.DB.prepare('SELECT id, subscription_expires_at FROM users WHERE email = ?').bind(referralEmail).first();
        if (!refUser || !refUser.subscription_expires_at || Number(refUser.subscription_expires_at) <= now) {
          return json({ error: 'Referral email must belong to an active Pro (₹300 plan) subscriber.' }, 400);
        }
      }

      const otpRes = await issueGammitEmailOtp(env, email, 'signup', now, secret);
      if (!otpRes.ok) {
        return json(otpRes, otpRes.status || 429);
      }
      return json({
        ok: true,
        message: 'Verification OTP sent to your email. Please check your inbox.',
        nextAllowedAt: otpRes.nextAllowedAt,
        retryAfterSeconds: GAMMIT_OTP_COOLDOWN_SECONDS,
        ...(otpRes.demoCode ? { demoCode: otpRes.demoCode } : {}),
      });
    }

    // Auth: Register (Requires verified Signup OTP)
    if (path === '/api/auth/register' && method === 'POST') {
      const rateOk = await checkRateLimit(env.DB, `reg:${ipHash}`, 10, 300, now);
      if (!rateOk) return json({ error: 'Too many registration attempts. Please wait a few minutes.' }, 429);

      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      const password = String(body?.password || '');
      const displayName = String(body?.displayName || '').trim() || email.split('@')[0];
      const otp = String(body?.otp || '').trim();
      const referralEmail = normalizeEmail(body?.referralEmail || '');

      if (!isValidEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);
      if (password.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);

      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (existing) return json({ error: 'An account with this email already exists. Please sign in.' }, 409);

      let referrer = null;
      if (referralEmail) {
        if (!isValidEmail(referralEmail) || referralEmail === email) {
          return json({ error: 'Please enter a valid referral email address (cannot be your own email).' }, 400);
        }
        const refRow = await env.DB.prepare('SELECT id, email, subscription_expires_at FROM users WHERE email = ?').bind(referralEmail).first();
        if (!refRow || !refRow.subscription_expires_at || Number(refRow.subscription_expires_at) <= now) {
          return json({ error: 'Referral email must belong to an active Pro (₹300 plan) subscriber.' }, 400);
        }
        referrer = refRow;
      }

      if (env.SKIP_SIGNUP_OTP !== 'true') {
        if (!/^\d{6}$/.test(otp)) {
          return json({ error: 'Please enter the 6-digit verification OTP sent to your email.' }, 400);
        }
        const verified = await verifyGammitEmailOtp(env, email, 'signup', otp, now, secret);
        if (!verified.ok) {
          return json({ error: verified.error }, 400);
        }
      }

      const userId = crypto.randomUUID();
      const salt = randomHex(16);
      const passwordHash = await hashPassword(password, salt);

      await env.DB.prepare(
        `INSERT INTO users (id, email, password_hash, password_salt, display_name, account_type, created_at)
         VALUES (?, ?, ?, ?, ?, 'standard', ?)`
      ).bind(userId, email, passwordHash, salt, displayName.slice(0, 48), now).run();

      if (referrer) {
        const utcDate = getUtcDateString(now);
        const dailyRefRow = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM referrals WHERE referrer_user_id = ? AND utc_date = ?'
        ).bind(referrer.id, utcDate).first().catch(() => ({ cnt: 0 }));
        if (Number(dailyRefRow?.cnt || 0) < MAX_REFERRALS_PER_DAY) {
          await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO referrals (id, referrer_user_id, referrer_email, referred_user_id, referred_email, utc_date, coins_awarded, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(crypto.randomUUID(), referrer.id, referrer.email, userId, email, utcDate, GC_REFERRAL_BONUS, now),
            env.DB.prepare(
              'UPDATE users SET gc_balance = gc_balance + ?, gc_total_earned = gc_total_earned + ? WHERE id = ?'
            ).bind(GC_REFERRAL_BONUS, GC_REFERRAL_BONUS, referrer.id),
            env.DB.prepare(
              'UPDATE users SET gc_balance = gc_balance + ?, gc_total_earned = gc_total_earned + ? WHERE id = ?'
            ).bind(GC_REFERRAL_BONUS, GC_REFERRAL_BONUS, userId),
          ]).catch(() => {});
        }
      }

      const sessionCookie = await createSession(env.DB, userId, ipHash, deviceInfo.deviceId, now);
      const user = await env.DB.prepare('SELECT id, email, display_name, account_type, subscription_expires_at, created_at FROM users WHERE id = ?').bind(userId).first();
      const trial = await getTrialStatus(env, user, deviceInfo.deviceId, ipHash, fpHash, now);

      return json({ user: sanitizeUser(user, now, env), trial, token: sessionCookie }, 201, {
        'Set-Cookie': buildSetCookieHeaders(sessionCookie, deviceInfo, request),
      });
    }

    // Auth: Password Reset — Request OTP (1 OTP/day/account)
    if (path === '/api/auth/reset-password/request-otp' && method === 'POST') {
      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      if (!isValidEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);

      const user = await env.DB.prepare('SELECT id, account_type FROM users WHERE email = ?').bind(email).first();
      if (!user) return json({ error: 'No Gammit account found with this email.' }, 404);

      const otpRes = await issueGammitEmailOtp(env, email, 'reset_password', now, secret);
      if (!otpRes.ok) {
        return json(otpRes, otpRes.status || 429);
      }
      return json({
        ok: true,
        message: 'Password reset OTP sent to your email.',
        nextAllowedAt: otpRes.nextAllowedAt,
        retryAfterSeconds: GAMMIT_OTP_COOLDOWN_SECONDS,
        ...(otpRes.demoCode ? { demoCode: otpRes.demoCode } : {}),
      });
    }

    // Auth: Password Reset — Confirm OTP & Set New Password
    if (path === '/api/auth/reset-password/confirm' && method === 'POST') {
      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      const otp = String(body?.otp || '').trim();
      const newPassword = String(body?.newPassword || '');

      if (!isValidEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);
      if (!/^\d{6}$/.test(otp)) return json({ error: 'Please enter a valid 6-digit OTP.' }, 400);
      if (newPassword.length < 6) return json({ error: 'New password must be at least 6 characters.' }, 400);

      const verified = await verifyGammitEmailOtp(env, email, 'reset_password', otp, now, secret);
      if (!verified.ok) return json({ error: verified.error }, 400);

      const salt = randomHex(16);
      const passwordHash = await hashPassword(newPassword, salt);
      await env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE email = ?')
        .bind(passwordHash, salt, email)
        .run();

      return json({ ok: true, message: 'Password updated! You can now sign in with your new password.' });
    }

    // Auth: Login (Standard Email+Password)
    if (path === '/api/auth/login' && method === 'POST') {
      const rateOk = await checkRateLimit(env.DB, `login:${ipHash}`, 15, 300, now);
      if (!rateOk) return json({ error: 'Too many login attempts. Please wait a few minutes.' }, 429);

      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      const password = String(body?.password || '');

      if (!isValidEmail(email) || !password) {
        return json({ error: 'Email and password are required.' }, 400);
      }

      const user = await env.DB.prepare(
        'SELECT id, email, password_hash, password_salt, display_name, account_type, subscription_expires_at, created_at FROM users WHERE email = ?'
      ).bind(email).first();

      if (!user || !user.password_hash || !user.password_salt) {
        return json({ error: 'Invalid email or password.' }, 401);
      }

      const valid = await verifyPassword(password, user.password_salt, user.password_hash);
      if (!valid) return json({ error: 'Invalid email or password.' }, 401);

      const sessionCookie = await createSession(env.DB, user.id, ipHash, deviceInfo.deviceId, now);
      const trial = await getTrialStatus(env, user, deviceInfo.deviceId, ipHash, fpHash, now);

      return json({ user: sanitizeUser(user, now, env), trial, token: sessionCookie }, 200, {
        'Set-Cookie': buildSetCookieHeaders(sessionCookie, deviceInfo, request),
      });
    }

    // Auth: Mathipie Student Verification (Read-Only API — Separate DB!)
    if (path === '/api/auth/mathipie-verify' && method === 'POST') {
      const rateOk = await checkRateLimit(env.DB, `mathipie:${ipHash}`, 12, 300, now);
      if (!rateOk) return json({ error: 'Too many verification attempts. Try again shortly.' }, 429);

      const body = await readJson(request);
      const email = normalizeEmail(body?.email);
      const otp = String(body?.otp || '').trim();
      const password = String(body?.password || '');
      if (!isValidEmail(email)) return json({ error: 'Please enter a valid Mathipie student email.' }, 400);

      const isRequestingOtp = !otp && !password;
      if (isRequestingOtp) {
        const quota = await checkGammitOtpQuota(env, email, now);
        if (!quota.ok) return json(quota, quota.status || 429);
      }

      const verification = await verifyMathipieStudent(email, env, otp, password);
      if (!verification.isStudent || !verification.active) {
        return json({ error: verification.error || 'Email not found as an active Mathipie student.' }, 403);
      }
      if (verification.otpRequired) {
        if (isRequestingOtp) {
          await env.DB.prepare(
            `INSERT INTO email_otps (id, email, purpose, otp_hash, expires_at, created_at)
             VALUES (?, ?, 'mathipie_verify', 'external', ?, ?)`
          ).bind(crypto.randomUUID(), email, now + GAMMIT_OTP_TTL_SECONDS, now).run().catch(() => {});
        }
        return json({
          otpRequired: true,
          message: verification.message || 'A 6-digit OTP has been sent to your Mathipie email.',
        }, 200);
      }
      if (verification.otpError) {
        return json({ error: verification.otpError }, 400);
      }

      let user = await env.DB.prepare(
        'SELECT id, email, display_name, account_type, subscription_expires_at, created_at FROM users WHERE email = ?'
      ).bind(email).first();

      if (!user) {
        const userId = crypto.randomUUID();
        const displayName = verification.displayName || email.split('@')[0];
        await env.DB.prepare(
          `INSERT INTO users (id, email, display_name, account_type, mathipie_verified_at, created_at)
           VALUES (?, ?, ?, 'mathipie_student', ?, ?)`
        ).bind(userId, email, displayName.slice(0, 48), now, now).run();
        user = await env.DB.prepare(
          'SELECT id, email, display_name, account_type, subscription_expires_at, created_at FROM users WHERE id = ?'
        ).bind(userId).first();
      } else {
        await env.DB.prepare(
          `UPDATE users SET account_type = 'mathipie_student', mathipie_verified_at = ? WHERE id = ?`
        ).bind(now, user.id).run();
        user.account_type = 'mathipie_student';
      }

      const sessionCookie = await createSession(env.DB, user.id, ipHash, deviceInfo.deviceId, now);
      const trial = await getTrialStatus(env, user, deviceInfo.deviceId, ipHash, fpHash, now);

      return json({
        verified: true,
        message: 'Mathipie student verified! Full Gammit access unlocked.',
        user: sanitizeUser(user, now),
        trial,
        token: sessionCookie,
      }, 200, {
        'Set-Cookie': buildSetCookieHeaders(sessionCookie, deviceInfo, request),
      });
    }

    // Auth: Logout
    if (path === '/api/auth/logout' && method === 'POST') {
      if (cookies.gammit_session) {
        const tokenHash = await sha256Hex(cookies.gammit_session);
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
      }
      return json({ ok: true }, 200, {
        'Set-Cookie': `gammit_session=; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0`,
      });
    }

    // Auth & Trial Status: Me
    if (path === '/api/auth/me' && method === 'GET') {
      const trial = await getTrialStatus(env, currentUser, deviceInfo.deviceId, ipHash, fpHash, now);
      const headers = deviceInfo.isNew
        ? { 'Set-Cookie': buildDeviceCookie(deviceInfo.signedValue, request) }
        : {};
      return json({
        user: currentUser ? sanitizeUser(currentUser, now, env) : null,
        trial,
      }, 200, headers);
    }

    // Trial: Heartbeat (Strongly enforced server-side 15-minute daily clock)
    if (path === '/api/trial/heartbeat' && method === 'POST') {
      const trial = await recordTrialHeartbeat(env, currentUser, deviceInfo.deviceId, ipHash, fpHash, now);
      const headers = deviceInfo.isNew
        ? { 'Set-Cookie': buildDeviceCookie(deviceInfo.signedValue, request) }
        : {};
      return json(trial, trial.allowed ? 200 : 403, headers);
    }

    // Subscription: Redeem Code
    if (path === '/api/subscription/redeem' && method === 'POST') {
      if (!currentUser) {
        return json({ error: 'Please sign in or create a Gammit account before redeeming a code.' }, 401);
      }

      const rateOk = await checkRateLimit(env.DB, `redeem:${currentUser.id}`, 10, 300, now);
      if (!rateOk) return json({ error: 'Too many code attempts. Please wait a few minutes.' }, 429);

      const body = await readJson(request);
      const code = String(body?.code || '').trim().toUpperCase();
      if (!code || code.length < 4) return json({ error: 'Please enter a valid subscription code.' }, 400);

      const codeRow = await env.DB.prepare(
        'SELECT code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active FROM subscription_codes WHERE code = ?'
      ).bind(code).first();

      if (!codeRow && /^[A-Z0-9]{20}$/.test(code)) {
        const couponPayload = JSON.stringify({ code, userEmail: currentUser.email, userId: currentUser.id });
        const couponHeaders = { 'Content-Type': 'application/json' };
        let couponResp;
        try {
          if (env.MATHIPIE_API) {
            couponResp = await env.MATHIPIE_API.fetch('https://cvms12-student-hub-api.internal/api/gammit/redeem-coupon', {
              method: 'POST',
              headers: couponHeaders,
              body: couponPayload,
            });
          } else {
            const baseOrigin = new URL(env.MATHIPIE_VERIFY_URL || 'https://cvms12-student-hub-api.collabs-vms.workers.dev/api/verify-student').origin;
            couponResp = await fetch(`${baseOrigin}/api/gammit/redeem-coupon`, {
              method: 'POST',
              headers: couponHeaders,
              body: couponPayload,
            });
          }
        } catch {
          return json({ error: 'Unable to reach Mathipie coupon verification service.' }, 502);
        }

        const couponData = await couponResp.json().catch(() => ({}));
        if (!couponResp.ok || !couponData?.ok) {
          return json({ error: couponData?.error || 'Invalid or already used 20-digit Gammit coupon.' }, couponResp.status || 404);
        }

        const durationDays = Number(couponData.durationDays || 30);
        const planName = couponData.planName || 'Unlimited Gammit Monthly Pass';
        const baseTime = currentUser.subscription_expires_at && currentUser.subscription_expires_at > now
          ? currentUser.subscription_expires_at
          : now;
        const newExpiry = baseTime + durationDays * 86400;

        await env.DB.batch([
          env.DB.prepare(
            `INSERT OR IGNORE INTO subscription_codes (code, plan_name, duration_days, max_uses, uses_count, is_active, created_at)
             VALUES (?, ?, ?, 1, 1, 1, ?)`
          ).bind(code, planName, durationDays, now),
          env.DB.prepare('INSERT INTO code_redemptions (id, code, user_id, redeemed_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), code, currentUser.id, now),
          env.DB.prepare('UPDATE users SET subscription_expires_at = ? WHERE id = ?').bind(newExpiry, currentUser.id),
        ]);

        currentUser.subscription_expires_at = newExpiry;
        const trial = await getTrialStatus(env, currentUser, deviceInfo.deviceId, ipHash, fpHash, now);
        return json({
          ok: true,
          planName,
          durationDays,
          user: sanitizeUser(currentUser, now, env),
          trial,
        });
      }

      if (!codeRow || codeRow.is_active !== 1) {
        return json({ error: 'Invalid or inactive subscription code.' }, 404);
      }
      if (codeRow.expires_at && codeRow.expires_at < now) {
        return json({ error: 'This subscription code has expired.' }, 410);
      }
      if (codeRow.uses_count >= codeRow.max_uses) {
        return json({ error: 'This subscription code has reached its maximum redemptions.' }, 409);
      }

      const alreadyRedeemed = await env.DB.prepare(
        'SELECT id FROM code_redemptions WHERE code = ? AND user_id = ?'
      ).bind(code, currentUser.id).first();
      if (alreadyRedeemed) {
        return json({ error: 'You have already redeemed this code.' }, 409);
      }

      const baseTime = currentUser.subscription_expires_at && currentUser.subscription_expires_at > now
        ? currentUser.subscription_expires_at
        : now;
      const newExpiry = baseTime + codeRow.duration_days * 86400;

      // Atomic batch update in D1
      await env.DB.batch([
        env.DB.prepare('UPDATE subscription_codes SET uses_count = uses_count + 1 WHERE code = ? AND uses_count < max_uses').bind(code),
        env.DB.prepare('INSERT INTO code_redemptions (id, code, user_id, redeemed_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), code, currentUser.id, now),
        env.DB.prepare('UPDATE users SET subscription_expires_at = ? WHERE id = ?').bind(newExpiry, currentUser.id),
      ]);

      currentUser.subscription_expires_at = newExpiry;
      const trial = await getTrialStatus(env, currentUser, deviceInfo.deviceId, ipHash, fpHash, now);

      return json({
        ok: true,
        planName: codeRow.plan_name,
        durationDays: codeRow.duration_days,
        user: sanitizeUser(currentUser, now, env),
        trial,
      });
    }

    // Subscription Config (Gumroad link)
    if (path === '/api/subscription/config' && method === 'GET') {
      return json({
        gumroadUrl: env.GUMROAD_PRODUCT_URL || 'https://gumroad.com',
      });
    }

    // Gumroad Ping / Webhook (Auto-generates subscription code & unlocks matching email)
    if (path === '/api/webhooks/gumroad' && method === 'POST') {
      const ct = (request.headers.get('Content-Type') || '').toLowerCase();
      let params = {};
      if (ct.includes('application/json')) {
        params = (await readJson(request)) || {};
      } else {
        const text = await request.text();
        const usp = new URLSearchParams(text);
        for (const [k, v] of usp.entries()) params[k] = v;
      }

      if (env.GUMROAD_SELLER_ID && params.seller_id !== env.GUMROAD_SELLER_ID) {
        return json({ error: 'Invalid Gumroad seller_id' }, 403);
      }

      const email = normalizeEmail(params.email || params.purchaser_email);
      if (!isValidEmail(email)) {
        return json({ error: 'Valid buyer email is required' }, 400);
      }

      const isRevoked = ['true', '1', true].includes(params.refunded)
        || ['true', '1', true].includes(params.chargebacked)
        || ['true', '1', true].includes(params.cancelled);

      if (isRevoked) {
        await env.DB.prepare('UPDATE users SET subscription_expires_at = ? WHERE email = ?').bind(now, email).run();
        return json({ ok: true, action: 'revoked', email });
      }

      const rec = String(params.recurrence || '').toLowerCase();
      const durationDays = rec === 'yearly' ? 365 : rec === 'quarterly' ? 90 : rec === 'weekly' ? 7 : 31;
      const planName = String(params.product_name || `Gammit Gumroad (${durationDays}d)`).slice(0, 64);
      const code = `GUM-${randomHex(4).toUpperCase()}`;

      await env.DB.prepare(
        `INSERT INTO subscription_codes (code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active, created_at)
         VALUES (?, ?, ?, 1, 0, NULL, 1, ?)`
      ).bind(code, planName, durationDays, now).run();

      let autoUnlocked = false;
      const existingUser = await env.DB.prepare(
        'SELECT id, email, display_name, account_type, subscription_expires_at FROM users WHERE email = ?'
      ).bind(email).first();

      if (existingUser) {
        const baseTime = existingUser.subscription_expires_at && existingUser.subscription_expires_at > now
          ? existingUser.subscription_expires_at
          : now;
        const newExpiry = baseTime + durationDays * 86400;
        await env.DB.batch([
          env.DB.prepare('UPDATE subscription_codes SET uses_count = uses_count + 1 WHERE code = ? AND uses_count < max_uses').bind(code),
          env.DB.prepare('INSERT INTO code_redemptions (id, code, user_id, redeemed_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), code, existingUser.id, now),
          env.DB.prepare('UPDATE users SET subscription_expires_at = ? WHERE id = ?').bind(newExpiry, existingUser.id),
        ]);
        autoUnlocked = true;
      }

      return json({ ok: true, code, planName, durationDays, email, autoUnlocked }, 200);
    }

    // Admin: Create / List Subscription Codes
    if (path === '/api/admin/codes') {
      const authHeader = request.headers.get('Authorization') || '';
      const adminSecret = env.ADMIN_SECRET;
      if (!adminSecret || authHeader !== `Bearer ${adminSecret}`) {
        return json({ error: 'Unauthorized' }, 401);
      }

      if (method === 'GET') {
        const rows = await env.DB.prepare(
          'SELECT code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active, created_at FROM subscription_codes ORDER BY created_at DESC LIMIT 100'
        ).all();
        return json({ codes: rows.results || [] });
      }

      if (method === 'POST') {
        const body = await readJson(request);
        const durationDays = Math.max(1, Math.min(3650, Number(body?.durationDays || 30)));
        const maxUses = Math.max(1, Math.min(10000, Number(body?.maxUses || 1)));
        const planName = String(body?.planName || `Gammit ${durationDays}-Day Pass`).slice(0, 64);
        const customCode = body?.code ? String(body.code).trim().toUpperCase() : `GAMMIT-${randomHex(4).toUpperCase()}`;

        await env.DB.prepare(
          `INSERT INTO subscription_codes (code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active, created_at)
           VALUES (?, ?, ?, ?, 0, NULL, 1, ?)`
        ).bind(customCode, planName, durationDays, maxUses, now).run();

        return json({ code: customCode, planName, durationDays, maxUses }, 201);
      }
    }

    // Refer & Earn Status (Active Pro Rs 300 subscribers only)
    if (path === '/api/referrals/status' && method === 'GET') {
      const utcDate = getUtcDateString(now);
      if (!currentUser) {
        return json({ eligible: false, referralEmail: '', dailyCount: 0, dailyLimit: MAX_REFERRALS_PER_DAY, bonusPerReferral: GC_REFERRAL_BONUS, totalReferrals: 0, totalCoinsEarned: 0, referrals: [] });
      }
      const eligible = Boolean(currentUser.subscription_expires_at && Number(currentUser.subscription_expires_at) > now);
      const [dailyRow, totalRow, listRes] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM referrals WHERE referrer_user_id = ? AND utc_date = ?').bind(currentUser.id, utcDate).first().catch(() => ({ cnt: 0 })),
        env.DB.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(coins_awarded), 0) AS total_coins FROM referrals WHERE referrer_user_id = ?').bind(currentUser.id).first().catch(() => ({ cnt: 0, total_coins: 0 })),
        env.DB.prepare('SELECT referred_email, coins_awarded, utc_date, created_at FROM referrals WHERE referrer_user_id = ? ORDER BY created_at DESC LIMIT 25').bind(currentUser.id).all().catch(() => ({ results: [] })),
      ]);
      return json({
        eligible,
        referralEmail: currentUser.email,
        dailyCount: Number(dailyRow?.cnt || 0),
        dailyLimit: MAX_REFERRALS_PER_DAY,
        bonusPerReferral: GC_REFERRAL_BONUS,
        totalReferrals: Number(totalRow?.cnt || 0),
        totalCoinsEarned: Number(totalRow?.total_coins || 0),
        referrals: listRes?.results || [],
      });
    }

    // Gammit Coins (GCs): Status
    if (path === '/api/coins/status' && method === 'GET') {
      if (!currentUser) {
        return json({
          balance: 0,
          totalEarned: 0,
          hourlyEarned: 0,
          hourlyCap: GC_MAX_PER_HOUR,
          monthlyEarned: 0,
          monthlyCap: GC_MAX_PER_MONTH,
          rupeesValue: 0,
          passCost: GC_MONTHLY_PASS_COST,
          gcPerRupee: GC_PER_RUPEE,
          minWithdrawInr: GC_MIN_WITHDRAW_INR,
          minWithdrawUsd: GC_MIN_WITHDRAW_USD,
          nextPayoutDate: getNextFirstOfMonth(now),
          withdrawals: [],
        });
      }
      const status = await getCoinsStatus(env.DB, currentUser, now);
      return json(status);
    }

    // Gammit Coins (GCs): Event-Based Earning ONLY (500/multiplayer win, 100/warm-up level; registered emails only)
    if (path === '/api/coins/earn' && method === 'POST') {
      if (!currentUser) {
        return json({ error: 'Sign in with a registered email to earn Gammit Coins (GCs).', requiresLogin: true }, 401);
      }
      const body = await readJson(request);
      const eventType = String(body?.eventType || '').trim();
      const gameId = String(body?.gameId || '').trim().slice(0, 64);
      if (eventType !== 'multiplayer_win' && eventType !== 'warmup_level') {
        return json({ error: 'Coins are only awarded for multiplayer wins (500 GCs) or warm-up level completions (100 GCs).' }, 400);
      }
      const rewardAmount = eventType === 'multiplayer_win' ? GC_MULTIPLAYER_WIN : GC_WARMUP_LEVEL;
      const result = await recordCoinsEarned(env.DB, currentUser, rewardAmount, now, eventType, gameId);
      return json(result);
    }

    // Gammit Coins (GCs): Legacy heartbeat returns status with 0 passive coins credited
    if (path === '/api/coins/heartbeat' && method === 'POST') {
      if (!currentUser) {
        return json({ error: 'Sign in to collect Gammit Coins (GCs).', requiresLogin: true }, 401);
      }
      const status = await getCoinsStatus(env.DB, currentUser, now);
      return json({ credited: 0, ...status });
    }

    // Gammit Coins (GCs): Redeem 3,000,000 GCs (Rs 300) -> Auto-generated 25-char alphanumeric coupon auto-applied to same email + Admin Notification
    if (path === '/api/coins/redeem-pass' && method === 'POST') {
      if (!currentUser) {
        return json({ error: 'Please sign in before redeeming a Gammit Monthly Pass.' }, 401);
      }
      const currentBalance = Number(currentUser.gc_balance || 0);
      if (currentBalance < GC_MONTHLY_PASS_COST) {
        return json({
          error: `You need ${GC_MONTHLY_PASS_COST.toLocaleString()} GCs (₹300) to redeem a Gammit Monthly Pass. Current balance: ${currentBalance.toLocaleString()} GCs.`,
        }, 400);
      }

      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      let couponCode = '';
      for (let attempt = 0; attempt < 5; attempt++) {
        const bytes = new Uint8Array(25);
        crypto.getRandomValues(bytes);
        let candidate = '';
        for (let i = 0; i < 25; i++) candidate += chars[bytes[i] % chars.length];
        const exists = await env.DB.prepare('SELECT code FROM subscription_codes WHERE code = ?').bind(candidate).first();
        if (!exists) {
          couponCode = candidate;
          break;
        }
      }
      if (!couponCode) {
        return json({ error: 'Could not generate unique 25-character coupon code.' }, 500);
      }

      const baseTime = currentUser.subscription_expires_at && currentUser.subscription_expires_at > now
        ? currentUser.subscription_expires_at
        : now;
      const newExpiry = baseTime + 30 * 86400;
      const notifMsg = `${currentUser.display_name || currentUser.email} (${currentUser.email}) redeemed 3,000,000 GCs (₹300) for a Gammit Monthly Pass. Auto-generated 25-char code: ${couponCode}`;

      await env.DB.batch([
        env.DB.prepare(
          'UPDATE users SET gc_balance = gc_balance - ?, subscription_expires_at = ? WHERE id = ? AND gc_balance >= ?'
        ).bind(GC_MONTHLY_PASS_COST, newExpiry, currentUser.id, GC_MONTHLY_PASS_COST),
        env.DB.prepare(
          `INSERT INTO subscription_codes (code, plan_name, duration_days, max_uses, uses_count, is_active, created_at)
           VALUES (?, 'Gammit Monthly Pass (3M GCs)', 30, 1, 1, 1, ?)`
        ).bind(couponCode, now),
        env.DB.prepare(
          'INSERT INTO code_redemptions (id, code, user_id, redeemed_at) VALUES (?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), couponCode, currentUser.id, now),
        env.DB.prepare(
          `INSERT INTO admin_notifications (id, notif_type, user_id, user_email, display_name, coupon_code, coins_spent, rupees_value, message, is_read, created_at)
           VALUES (?, 'gc_monthly_pass', ?, ?, ?, ?, ?, 300, ?, 0, ?)`
        ).bind(crypto.randomUUID(), currentUser.id, currentUser.email, currentUser.display_name || '', couponCode, GC_MONTHLY_PASS_COST, notifMsg, now),
      ]);

      currentUser.gc_balance = currentBalance - GC_MONTHLY_PASS_COST;
      currentUser.subscription_expires_at = newExpiry;
      const trial = await getTrialStatus(env, currentUser, deviceInfo.deviceId, ipHash, fpHash, now);
      const status = await getCoinsStatus(env.DB, currentUser, now);

      return json({
        ok: true,
        couponCode,
        message: `3,000,000 GCs redeemed! Code ${couponCode} has been automatically applied to ${currentUser.email} for +30 days.`,
        user: sanitizeUser(currentUser, now, env),
        trial,
        ...status,
      });
    }

    // Admin Console Notifications (collabs.vms@gmail.com only)
    if (path === '/api/admin/notifications' && method === 'GET') {
      if (!isAdminUser(currentUser, env)) {
        return json({ error: 'Admin access required.' }, 403);
      }
      const res = await env.DB.prepare(
        'SELECT id, notif_type, user_id, user_email, display_name, coupon_code, coins_spent, rupees_value, message, is_read, created_at FROM admin_notifications ORDER BY created_at DESC LIMIT 100'
      ).all().catch(() => ({ results: [] }));
      const notifications = res?.results || [];
      const unreadCount = notifications.filter((n) => Number(n.is_read) === 0).length;
      return json({ notifications, unreadCount });
    }

    if (path === '/api/admin/notifications/read' && method === 'POST') {
      if (!isAdminUser(currentUser, env)) {
        return json({ error: 'Admin access required.' }, 403);
      }
      await env.DB.prepare('UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0').run().catch(() => {});
      return json({ ok: true });
    }

    // Gammit Coins (GCs): Gift Card Withdrawal (Processed 1st of every month)
    if (path === '/api/coins/withdraw' && method === 'POST') {
      if (!currentUser) {
        return json({ error: 'Please sign in before requesting a withdrawal.' }, 401);
      }
      const body = await readJson(request);
      const currency = String(body?.currency || 'INR').toUpperCase() === 'USD' ? 'USD' : 'INR';
      const giftCardType = String(body?.giftCardType || (currency === 'INR' ? 'Amazon India' : 'Amazon Global')).slice(0, 48);
      const deliveryEmail = normalizeEmail(body?.email || currentUser.email);

      if (!isValidEmail(deliveryEmail)) {
        return json({ error: 'Please provide a valid email address for gift card delivery.' }, 400);
      }

      const minCoins = GC_MIN_WITHDRAW_INR;
      const fiatValue = 300;
      const currentBalance = Number(currentUser.gc_balance || 0);

      if (currentBalance < minCoins) {
        return json({
          error: `Withdrawal is available at the ₹300/month threshold (${minCoins.toLocaleString()} GCs).`,
        }, 400);
      }

      const payoutMonth = getNextPayoutMonth(now);
      const existingReq = await env.DB.prepare(
        'SELECT id FROM gc_withdrawals WHERE user_id = ? AND payout_month = ?'
      ).bind(currentUser.id, payoutMonth).first();

      if (existingReq) {
        return json({ error: `You already have a withdrawal scheduled for ${payoutMonth}-01 (once every 1st of the month).` }, 409);
      }

      const withdrawalId = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET gc_balance = gc_balance - ? WHERE id = ? AND gc_balance >= ?').bind(minCoins, currentUser.id, minCoins),
        env.DB.prepare(
          `INSERT INTO gc_withdrawals (id, user_id, email, coins_amount, currency, fiat_value, gift_card_type, status, payout_month, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled_1st', ?, ?)`
        ).bind(withdrawalId, currentUser.id, deliveryEmail, minCoins, currency, fiatValue, giftCardType, payoutMonth, now),
      ]);

      currentUser.gc_balance = currentBalance - minCoins;
      const status = await getCoinsStatus(env.DB, currentUser, now);
      return json({
        ok: true,
        message: `Withdrawal of ${currency === 'INR' ? 'Rs 1,000' : '$10'} (${giftCardType}) scheduled for ${payoutMonth}-01 to ${deliveryEmail}.`,
        ...status,
      });
    }

    return json({ error: 'Not found' }, 404);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', path, message: err?.message || String(err) }));
    return json({ error: 'Internal server error' }, 500);
  }
}

// ==================== MATHIPIE READ-ONLY VERIFICATION ====================
async function verifyMathipieStudent(email, env, otp = '', password = '') {
  // Optional test allowlist for local/staging testing without Mathipie live server
  if (env.MATHIPIE_TEST_STUDENTS) {
    const allowed = env.MATHIPIE_TEST_STUDENTS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.includes(email)) {
      return { isStudent: true, active: true, displayName: email.split('@')[0] };
    }
  }

  if (!env.MATHIPIE_VERIFY_URL) {
    return { isStudent: false, active: false };
  }

  try {
    const hasCredential = Boolean(otp || password);
    const endpoint = hasCredential
      ? env.MATHIPIE_VERIFY_URL.replace(/\/api\/verify-student\/?$/, '/api/verify-student/confirm')
      : env.MATHIPIE_VERIFY_URL;
    const internalPath = hasCredential ? '/api/verify-student/confirm' : '/api/verify-student';
    const payload = password ? { email, password } : otp ? { email, otp } : { email };
    const reqInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.MATHIPIE_API_KEY ? { 'X-Mathipie-Api-Key': env.MATHIPIE_API_KEY } : {}),
      },
      body: JSON.stringify(payload),
    };
    const res = env.MATHIPIE_API
      ? await env.MATHIPIE_API.fetch(`https://mathipie-internal${internalPath}`, reqInit)
      : await fetch(endpoint, reqInit);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (hasCredential && res.status === 400) {
        return { isStudent: true, active: true, otpError: data?.error || 'Verification failed.' };
      }
      return { isStudent: false, active: false, error: data?.error };
    }
    if (!hasCredential && data?.otpRequired) {
      return {
        isStudent: Boolean(data?.isStudent),
        active: Boolean(data?.active ?? data?.isStudent),
        otpRequired: true,
        message: data?.message,
      };
    }
    return {
      isStudent: Boolean(data?.isStudent),
      active: Boolean(data?.active ?? data?.isStudent),
      displayName: data?.displayName || null,
    };
  } catch (err) {
    console.error(JSON.stringify({ level: 'warn', event: 'mathipie_verify_failed', message: err?.message }));
    return { isStudent: false, active: false };
  }
}

// ==================== 15-MINUTE DAILY FREE TRIAL SECURITY ====================
function hasUnlimitedAccess(user, now, env) {
  if (!user) return { unlimited: false, reason: 'trial' };
  if (isAdminUser(user, env)) {
    return { unlimited: true, reason: 'admin' };
  }
  if (user.subscription_expires_at && user.subscription_expires_at > now) {
    return { unlimited: true, reason: 'subscription' };
  }
  if (user.created_at && (now - Number(user.created_at)) < 86400) {
    return { unlimited: true, reason: 'welcome_trial', trialEndsAt: Number(user.created_at) + 86400 };
  }
  return { unlimited: false, reason: 'trial' };
}

function getTrialSubjectKeys(user, deviceId, ipHash, fpHash) {
  if (user?.id) return [`usr:${user.id}`];
  return [`dev:${deviceId}`, `ip:${ipHash}`, `fp:${fpHash}`];
}

async function getTrialStatus(env, user, deviceId, ipHash, fpHash, now) {
  const dailyLimit = Number(env.DAILY_TRIAL_SECONDS || DEFAULT_DAILY_TRIAL_SECONDS);
  const access = hasUnlimitedAccess(user, now, env);
  const utcDate = getUtcDateString(now);
  const resetsAtUtc = getNextUtcMidnight(now);

  if (access.unlimited) {
    return {
      allowed: true,
      unlimited: true,
      reason: access.reason,
      trialEndsAt: access.trialEndsAt || null,
      secondsUsed: 0,
      secondsRemaining: dailyLimit,
      dailyLimit,
      resetsAtUtc,
    };
  }

  const keys = getTrialSubjectKeys(user, deviceId, ipHash, fpHash);
  const placeholders = keys.map(() => '?').join(',');
  const row = await env.DB.prepare(
    `SELECT COALESCE(MAX(seconds_used), 0) AS max_used FROM daily_trials WHERE usage_date_utc = ? AND subject_key IN (${placeholders})`
  ).bind(utcDate, ...keys).first();

  const secondsUsed = Number(row?.max_used || 0);
  const secondsRemaining = Math.max(0, dailyLimit - secondsUsed);

  return {
    allowed: secondsRemaining > 0,
    unlimited: false,
    reason: secondsRemaining > 0 ? 'trial' : 'trial_expired',
    secondsUsed,
    secondsRemaining,
    dailyLimit,
    resetsAtUtc,
  };
}

async function recordTrialHeartbeat(env, user, deviceId, ipHash, fpHash, now) {
  const dailyLimit = Number(env.DAILY_TRIAL_SECONDS || DEFAULT_DAILY_TRIAL_SECONDS);
  const access = hasUnlimitedAccess(user, now, env);
  const utcDate = getUtcDateString(now);
  const resetsAtUtc = getNextUtcMidnight(now);

  if (access.unlimited) {
    return {
      allowed: true,
      unlimited: true,
      reason: access.reason,
      trialEndsAt: access.trialEndsAt || null,
      secondsUsed: 0,
      secondsRemaining: dailyLimit,
      dailyLimit,
      resetsAtUtc,
    };
  }

  const keys = getTrialSubjectKeys(user, deviceId, ipHash, fpHash);
  const placeholders = keys.map(() => '?').join(',');
  const existing = await env.DB.prepare(
    `SELECT COALESCE(MAX(seconds_used), 0) AS max_used, COALESCE(MAX(last_heartbeat_at), 0) AS last_hb
     FROM daily_trials WHERE usage_date_utc = ? AND subject_key IN (${placeholders})`
  ).bind(utcDate, ...keys).first();

  const prevUsed = Number(existing?.max_used || 0);
  const lastHb = Number(existing?.last_hb || 0);

  // Server-calculated elapsed seconds (prevents client clock tampering).
  // Clamped between 5s and 45s per heartbeat; if gap > 120s (tab reopened), counts 15s resume tick.
  let delta = 15;
  if (lastHb > 0) {
    const rawDelta = now - lastHb;
    if (rawDelta <= 120) {
      delta = Math.max(0, Math.min(45, rawDelta));
    }
  }

  const newUsed = Math.min(dailyLimit, prevUsed + delta);
  const lockedAt = newUsed >= dailyLimit ? now : null;

  const stmts = keys.map((key) =>
    env.DB.prepare(
      `INSERT INTO daily_trials (subject_key, usage_date_utc, seconds_used, last_heartbeat_at, locked_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(subject_key, usage_date_utc) DO UPDATE SET
         seconds_used = MAX(daily_trials.seconds_used, excluded.seconds_used),
         last_heartbeat_at = excluded.last_heartbeat_at,
         locked_at = COALESCE(daily_trials.locked_at, excluded.locked_at)`
    ).bind(key, utcDate, newUsed, now, lockedAt)
  );
  await env.DB.batch(stmts);

  const secondsRemaining = Math.max(0, dailyLimit - newUsed);
  return {
    allowed: secondsRemaining > 0,
    unlimited: false,
    reason: secondsRemaining > 0 ? 'trial' : 'trial_expired',
    secondsUsed: newUsed,
    secondsRemaining,
    dailyLimit,
    resetsAtUtc,
  };
}

// ==================== CRYPTO, SESSIONS & HELPERS ====================
async function createSession(db, userId, ipHash, deviceId, now) {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  await db.prepare(
    `INSERT INTO sessions (token_hash, user_id, ip_hash, device_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(tokenHash, userId, ipHash, deviceId, now + SESSION_TTL_SECONDS, now).run();
  return rawToken;
}

async function resolveSessionUser(rawToken, db, now) {
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await db.prepare(
    `SELECT u.id, u.email, u.display_name, u.account_type, u.subscription_expires_at, u.gc_balance, u.gc_total_earned, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(tokenHash, now).first();
  return row || null;
}

async function resolveOrCreateDeviceId(cookieVal, secret) {
  if (cookieVal && cookieVal.includes('.')) {
    const [id, sig] = cookieVal.split('.');
    if (id && sig && (await hmacHex(id, secret)) === sig) {
      return { deviceId: id, signedValue: cookieVal, isNew: false };
    }
  }
  const newId = randomHex(16);
  const sig = await hmacHex(newId, secret);
  return { deviceId: newId, signedValue: `${newId}.${sig}`, isNew: true };
}

async function checkRateLimit(db, rateKey, maxAttempts, windowSeconds, now) {
  const row = await db.prepare('SELECT attempt_count, window_start FROM rate_limits WHERE rate_key = ?').bind(rateKey).first();
  if (!row || now - row.window_start > windowSeconds) {
    await db.prepare(
      `INSERT INTO rate_limits (rate_key, attempt_count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(rate_key) DO UPDATE SET attempt_count = 1, window_start = excluded.window_start`
    ).bind(rateKey, now).run();
    return true;
  }
  if (row.attempt_count >= maxAttempts) return false;
  await db.prepare('UPDATE rate_limits SET attempt_count = attempt_count + 1 WHERE rate_key = ?').bind(rateKey).run();
  return true;
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bufToHex(bits);
}

async function verifyPassword(password, saltHex, expectedHash) {
  const computed = await hashPassword(password, saltHex);
  return timingSafeEqual(computed, expectedHash);
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bufToHex(buf);
}

async function hmacHex(input, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(input));
  return bufToHex(sig);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bufToHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bufToHex(arr.buffer);
}

function parseCookies(header) {
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function buildDeviceCookie(signedValue, request) {
  const isHttps = request.url.startsWith('https://');
  const sameSite = isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax';
  return `gammit_device=${encodeURIComponent(signedValue)}; Path=/; HttpOnly; ${sameSite}; Max-Age=${DEVICE_TTL_SECONDS}`;
}

function buildSetCookieHeaders(sessionToken, deviceInfo, request) {
  const isHttps = request.url.startsWith('https://');
  const sameSite = isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax';
  const sessionCookie = `gammit_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; ${sameSite}; Max-Age=${SESSION_TTL_SECONDS}`;
  return sessionCookie;
}

function isAdminUser(user, env) {
  if (!user || !user.email) return false;
  const adminEmail = normalizeEmail(env?.ADMIN_EMAIL || 'collabs.vms@gmail.com');
  return normalizeEmail(user.email) === adminEmail;
}

function sanitizeUser(user, now, env) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    accountType: user.account_type,
    isAdmin: isAdminUser(user, env),
    hasActiveSubscription: Boolean(user.subscription_expires_at && user.subscription_expires_at > now),
    subscriptionExpiresAt: user.subscription_expires_at || null,
    gcBalance: Number(user.gc_balance || 0),
    gcTotalEarned: Number(user.gc_total_earned || 0),
  };
}

// ==================== GAMMIT COINS (GCs) ENGINE ====================
function getNextPayoutMonth(unixSec) {
  const d = new Date(unixSec * 1000);
  if (d.getUTCDate() === 1) {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getNextFirstOfMonth(unixSec) {
  return `${getNextPayoutMonth(unixSec)}-01`;
}

function getUtcMonthKey(unixSec) {
  return new Date(unixSec * 1000).toISOString().slice(0, 7);
}

async function getCoinsStatus(db, user, now) {
  const hourBucket = Math.floor(now / 3600);
  const monthKey = getUtcMonthKey(now);
  const capRow = await db.prepare(
    'SELECT coins_earned FROM gc_hourly_caps WHERE user_id = ? AND hour_bucket = ?'
  ).bind(user.id, hourBucket).first();
  const monthRow = await db.prepare(
    'SELECT coins_earned FROM gc_monthly_caps WHERE user_id = ? AND month_key = ?'
  ).bind(user.id, monthKey).first().catch(() => null);
  const withdrawalsRes = await db.prepare(
    'SELECT id, email, coins_amount, currency, fiat_value, gift_card_type, status, payout_month, created_at FROM gc_withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 10'
  ).bind(user.id).all();

  const balance = Number(user.gc_balance || 0);
  return {
    balance,
    totalEarned: Number(user.gc_total_earned || 0),
    hourlyEarned: Number(capRow?.coins_earned || 0),
    hourlyCap: GC_MAX_PER_HOUR,
    monthlyEarned: Number(monthRow?.coins_earned || 0),
    monthlyCap: GC_MAX_PER_MONTH,
    rupeesValue: Math.floor(balance / GC_PER_RUPEE),
    passCost: GC_MONTHLY_PASS_COST,
    gcPerRupee: GC_PER_RUPEE,
    minWithdrawInr: GC_MIN_WITHDRAW_INR,
    minWithdrawUsd: GC_MIN_WITHDRAW_USD,
    nextPayoutDate: getNextFirstOfMonth(now),
    withdrawals: withdrawalsRes?.results || [],
  };
}

async function recordCoinsEarned(db, user, requestedAmount, now, eventType, gameId) {
  const hourBucket = Math.floor(now / 3600);
  const monthKey = getUtcMonthKey(now);
  const [capRow, monthRow] = await Promise.all([
    db.prepare('SELECT coins_earned FROM gc_hourly_caps WHERE user_id = ? AND hour_bucket = ?').bind(user.id, hourBucket).first(),
    db.prepare('SELECT coins_earned FROM gc_monthly_caps WHERE user_id = ? AND month_key = ?').bind(user.id, monthKey).first().catch(() => null),
  ]);

  const alreadyEarnedThisHour = Number(capRow?.coins_earned || 0);
  const alreadyEarnedThisMonth = Number(monthRow?.coins_earned || 0);
  const remainingHourly = Math.max(0, GC_MAX_PER_HOUR - alreadyEarnedThisHour);
  const remainingMonthly = Math.max(0, GC_MAX_PER_MONTH - alreadyEarnedThisMonth);
  const credited = Math.min(requestedAmount, remainingHourly, remainingMonthly);

  if (credited > 0) {
    await db.batch([
      db.prepare(
        `INSERT INTO gc_hourly_caps (user_id, hour_bucket, coins_earned, last_coin_heartbeat_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, hour_bucket) DO UPDATE SET
           coins_earned = MIN(${GC_MAX_PER_HOUR}, gc_hourly_caps.coins_earned + ?),
           last_coin_heartbeat_at = excluded.last_coin_heartbeat_at`
      ).bind(user.id, hourBucket, credited, now, credited),
      db.prepare(
        `INSERT INTO gc_monthly_caps (user_id, month_key, coins_earned)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, month_key) DO UPDATE SET
           coins_earned = MIN(${GC_MAX_PER_MONTH}, gc_monthly_caps.coins_earned + ?)`
      ).bind(user.id, monthKey, credited, credited),
      db.prepare(
        'UPDATE users SET gc_balance = gc_balance + ?, gc_total_earned = gc_total_earned + ? WHERE id = ?'
      ).bind(credited, credited, user.id),
    ]);
    user.gc_balance = Number(user.gc_balance || 0) + credited;
    user.gc_total_earned = Number(user.gc_total_earned || 0) + credited;
  }

  const status = await getCoinsStatus(db, user, now);
  return { credited, eventType, gameId, ...status };
}

async function checkGammitOtpQuota(env, email, now) {
  const lastOtp = await env.DB.prepare(
    'SELECT created_at FROM email_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1'
  ).bind(email).first();

  if (lastOtp && now - Number(lastOtp.created_at) < GAMMIT_OTP_COOLDOWN_SECONDS) {
    const retryAfterSeconds = GAMMIT_OTP_COOLDOWN_SECONDS - (now - Number(lastOtp.created_at));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      nextAllowedAt: Number(lastOtp.created_at) + GAMMIT_OTP_COOLDOWN_SECONDS,
      error: 'OTP limit reached (max 1 per day, 2 per month).',
    };
  }

  const d = new Date(now * 1000);
  const monthStart = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  const nextMonthStart = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
  const monthRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM email_otps WHERE email = ? AND created_at >= ?'
  ).bind(email, monthStart).first();

  if (Number(monthRow?.cnt || 0) >= GAMMIT_OTP_MAX_PER_MONTH) {
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: Math.max(60, nextMonthStart - now),
      nextAllowedAt: nextMonthStart,
      error: 'Monthly OTP limit reached (max 2 per month, 1 per day).',
    };
  }

  return { ok: true };
}

async function issueGammitEmailOtp(env, email, purpose, now, secret) {
  const quota = await checkGammitOtpQuota(env, email, now);
  if (!quota.ok) return quota;

  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const code = String(100000 + (arr[0] % 900000));
  const otpHash = await sha256Hex(`${email}|${purpose}|${code}|${secret}`);
  const otpId = crypto.randomUUID();
  const expiresAt = now + GAMMIT_OTP_TTL_SECONDS;

  await env.DB.prepare(
    `INSERT INTO email_otps (id, email, purpose, otp_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(otpId, email, purpose, otpHash, expiresAt, now).run();

  const customSubject = purpose === 'signup'
    ? 'Verify your lifetime Gammit portal access'
    : 'Reset your Gammit portal password';
  const customBody = purpose === 'signup'
    ? `Welcome to Gammit (gammit.planetdigit.com)!\n\nYour 6-digit verification code is: ${code}\n\nEnter this code to verify your email and activate your lifetime Gammit portal access. This code expires in 10 minutes.\n\nIf you did not request this, please ignore this email.`
    : `Your Gammit portal password reset code is: ${code}\n\nThis code expires in 10 minutes. If you did not request a password reset, please ignore this email.`;

  if (env.DEMO_OTP_MODE === 'true') {
    return { ok: true, demoCode: code, nextAllowedAt: now + GAMMIT_OTP_COOLDOWN_SECONDS };
  }

  try {
    const payload = JSON.stringify({ email, code, purpose, ttlMin: 10, customSubject, customBody });
    const headers = { 'Content-Type': 'application/json' };
    let resp;
    if (env.MATHIPIE_API) {
      resp = await env.MATHIPIE_API.fetch('https://cvms12-student-hub-api.internal/api/gammit/send-otp-email', {
        method: 'POST',
        headers,
        body: payload,
      });
    } else {
      const baseOrigin = new URL(env.MATHIPIE_VERIFY_URL || 'https://cvms12-student-hub-api.collabs-vms.workers.dev/api/verify-student').origin;
      resp = await fetch(`${baseOrigin}/api/gammit/send-otp-email`, { method: 'POST', headers, body: payload });
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      await env.DB.prepare('DELETE FROM email_otps WHERE id = ?').bind(otpId).run();
      return { ok: false, status: 502, error: data?.error || 'Could not deliver verification OTP email.' };
    }
  } catch {
    await env.DB.prepare('DELETE FROM email_otps WHERE id = ?').bind(otpId).run();
    return { ok: false, status: 502, error: 'Email delivery service is temporarily unavailable.' };
  }

  return { ok: true, nextAllowedAt: now + GAMMIT_OTP_COOLDOWN_SECONDS };
}

async function verifyGammitEmailOtp(env, email, purpose, code, now, secret) {
  const row = await env.DB.prepare(
    `SELECT id, otp_hash, expires_at FROM email_otps
     WHERE email = ? AND purpose = ? AND used_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  ).bind(email, purpose).first();

  if (!row) return { ok: false, error: 'No active OTP found. Please request a verification code first.' };
  if (Number(row.expires_at) < now) return { ok: false, error: 'Verification OTP has expired.' };

  const expectedHash = await sha256Hex(`${email}|${purpose}|${code}|${secret}`);
  if (expectedHash !== row.otp_hash) return { ok: false, error: 'Invalid 6-digit verification OTP.' };

  await env.DB.prepare('UPDATE email_otps SET used_at = ? WHERE id = ?').bind(now, row.id).run();
  return { ok: true };
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getUtcDateString(unixSec) {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

function getNextUtcMidnight(unixSec) {
  const d = new Date(unixSec * 1000);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) / 1000);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Gammit-FP',
    'Access-Control-Allow-Credentials': 'true',
  };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}
