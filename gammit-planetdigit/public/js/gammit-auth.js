/**
 * Gammit Auth, Mathipie Student Verification, 15-Min Daily Trial,
 * Subscription Code (Login-Gated) & Gammit Coins (GCs) Client
 */
(function () {
  const HEARTBEAT_INTERVAL_MS = 20000;
  let heartbeatTimer = null;
  let localCountdownTimer = null;
  let isGameActive = false;

  const authState = {
    user: null,
    trial: {
      allowed: true,
      unlimited: false,
      reason: 'trial',
      secondsUsed: 0,
      secondsRemaining: 900,
      dailyLimit: 900,
    },
    coins: {
      balance: 0,
      totalEarned: 0,
      hourlyEarned: 0,
      hourlyCap: 10000,
      minWithdrawInr: 1000000,
      minWithdrawUsd: 100000,
      nextPayoutDate: '',
      withdrawals: [],
    },
    apiAvailable: true,
  };

  function getClientFingerprint() {
    try {
      const parts = [
        navigator.language || '',
        screen.width + 'x' + screen.height,
        Intl.DateTimeFormat().resolvedOptions().timeZone || '',
        navigator.hardwareConcurrency || '',
      ];
      return btoa(parts.join('|')).slice(0, 32);
    } catch {
      return 'fp-default';
    }
  }

  const API_BASE = (
    location.hostname.endsWith('workers.dev') ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === 'gammit.planetdigit.com'
  ) ? '' : 'https://gammit-planetdigit.collabs-vms.workers.dev';

  const SESSION_TOKEN_KEY = 'gammit_session_token_v1';
  function getStoredSessionToken() {
    try { return localStorage.getItem(SESSION_TOKEN_KEY) || ''; } catch { return ''; }
  }
  function saveStoredSessionToken(tok) {
    try {
      if (tok) localStorage.setItem(SESSION_TOKEN_KEY, tok);
      else localStorage.removeItem(SESSION_TOKEN_KEY);
      if (trialChannel) trialChannel.postMessage({ type: 'auth_sync' });
    } catch {}
  }

  async function apiFetch(url, options = {}) {
    const targetUrl = url.startsWith('/api/') ? `${API_BASE}${url}` : url;
    const tok = getStoredSessionToken();
    const headers = {
      'Content-Type': 'application/json',
      'X-Gammit-FP': getClientFingerprint(),
      ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(targetUrl, {
      ...options,
      credentials: 'include',
      headers,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function formatSeconds(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function updateCoinsUI() {
    const {
      balance = 0,
      hourlyEarned = 0,
      hourlyCap = 10000,
      monthlyEarned = 0,
      monthlyCap = 3000000,
      passCost = 3000000,
      nextPayoutDate,
      withdrawals
    } = authState.coins;
    const headerGc = document.getElementById('header-gc-badge');
    const dashBal = document.getElementById('gc-balance-text');
    const dashFiat = document.getElementById('gc-fiat-text');
    const dashHourly = document.getElementById('gc-hourly-text');
    const dashBar = document.getElementById('gc-hourly-bar');
    const dashMonthly = document.getElementById('gc-monthly-text');
    const dashMonthlyBar = document.getElementById('gc-monthly-bar');
    const passBtn = document.getElementById('gc-redeem-pass-btn');
    const payoutDateEl = document.getElementById('gc-next-payout-date');
    const listEl = document.getElementById('gc-withdrawals-list');

    if (headerGc) headerGc.textContent = `${balance.toLocaleString()} GC`;
    if (dashBal) dashBal.textContent = `${balance.toLocaleString()} GCs`;
    if (dashFiat) {
      const inr = (balance / 10000).toFixed(2);
      dashFiat.textContent = `= ₹${inr} INR (10,000 GCs = ₹1)`;
    }
    if (dashHourly) dashHourly.textContent = `${hourlyEarned.toLocaleString()} / ${hourlyCap.toLocaleString()} GCs this hour`;
    if (dashBar) dashBar.style.width = `${Math.min(100, (hourlyEarned / hourlyCap) * 100).toFixed(1)}%`;
    if (dashMonthly) dashMonthly.textContent = `${monthlyEarned.toLocaleString()} / ${monthlyCap.toLocaleString()} GCs this month`;
    if (dashMonthlyBar) dashMonthlyBar.style.width = `${Math.min(100, (monthlyEarned / monthlyCap) * 100).toFixed(1)}%`;
    if (passBtn) {
      const canRedeem = Boolean(authState.user) && balance >= passCost;
      passBtn.disabled = !canRedeem;
      passBtn.classList.toggle('opacity-50', !canRedeem);
      passBtn.classList.toggle('cursor-not-allowed', !canRedeem);
    }
    if (payoutDateEl && nextPayoutDate) payoutDateEl.textContent = nextPayoutDate;

    if (listEl) {
      if (!withdrawals || withdrawals.length === 0) {
        listEl.innerHTML = `<div class="text-xs text-gammit-muted">No gift card withdrawals scheduled yet.</div>`;
      } else {
        listEl.innerHTML = withdrawals.map((w) => `
          <div class="flex items-center justify-between p-2.5 rounded-xl bg-gammit-input border border-gammit-border/60 text-xs">
            <div>
              <div class="font-bold text-white">${w.gift_card_type} (${w.currency === 'INR' ? '₹' + w.fiat_value : '$' + w.fiat_value})</div>
              <div class="text-[11px] text-gammit-muted">${w.email} • Payout: ${w.payout_month}-01</div>
            </div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">${w.status}</span>
          </div>
        `).join('');
      }
    }
  }

  function updateAuthAndTrialUI() {
    const pill = document.getElementById('trial-status-pill');
    const trialText = document.getElementById('trial-timer-text');
    const userLabel = document.getElementById('header-domain-label');
    const userAvatar = document.getElementById('header-user-avatar');
    const authBtn = document.getElementById('header-auth-btn');
    const lockOverlay = document.getElementById('trial-lock-overlay');
    const sideStatus = document.getElementById('sidebar-access-status');

    // Login-first gate for Subscription Code tab
    const redeemLoginReq = document.getElementById('redeem-login-required');
    const redeemFormBox = document.getElementById('redeem-form-box');

    const { user, trial } = authState;

    const navAdminBtn = document.getElementById('nav-admin-btn');
    if (navAdminBtn) {
      const showAdmin = Boolean(user && user.isAdmin);
      navAdminBtn.classList.toggle('hidden', !showAdmin);
      navAdminBtn.style.display = showAdmin ? '' : 'none';
    }
    if (user && user.isAdmin) {
      loadAdminNotifications();
    }

    const userPill = document.getElementById('header-user-pill');
    const mathipieBtn = document.getElementById('header-mathipie-btn');

    if (user) {
      if (userLabel) userLabel.textContent = user.displayName || user.email;
      if (userAvatar) userAvatar.textContent = (user.displayName || user.email).slice(0, 2).toUpperCase();
      if (userPill) userPill.classList.remove('hidden');
      if (authBtn) authBtn.classList.add('hidden');
      if (mathipieBtn) { mathipieBtn.classList.add('hidden'); mathipieBtn.style.display = 'none'; }
      if (redeemLoginReq) redeemLoginReq.classList.add('hidden');
      if (redeemFormBox) redeemFormBox.classList.remove('hidden');
    } else {
      if (userPill) userPill.classList.add('hidden');
      if (authBtn) {
        authBtn.classList.remove('hidden');
        authBtn.innerHTML = `<i class="ph-bold ph-sign-in text-base text-sky-500"></i><span class="hidden sm:inline">Sign In</span>`;
      }
      if (mathipieBtn) { mathipieBtn.classList.remove('hidden'); mathipieBtn.style.display = ''; }
      if (redeemLoginReq) redeemLoginReq.classList.remove('hidden');
      if (redeemFormBox) redeemFormBox.classList.add('hidden');
    }

    if (trial.unlimited) {
      const badgeLabel = trial.reason === 'welcome_trial'
        ? '1-Day Free Trial • Unlimited'
        : trial.reason === 'admin'
          ? 'Admin • Unlimited'
          : 'Pro Pass • Unlimited';
      if (trialText) trialText.textContent = badgeLabel;
      if (pill) {
        pill.className = 'flex items-center gap-2 px-3 py-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold';
      }
      if (sideStatus) sideStatus.textContent = badgeLabel;
      if (lockOverlay) lockOverlay.classList.add('hidden');
      ensureDynamicLockOverlay(false);
    } else {
      const rem = formatSeconds(trial.secondsRemaining);
      if (trialText) trialText.textContent = `Free Trial: ${rem}`;
      const low = trial.secondsRemaining <= 120;
      if (pill) {
        pill.className = low
          ? 'flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-500/50 text-rose-400 text-xs font-bold animate-pulse'
          : 'flex items-center gap-2 px-3 py-2 rounded-xl theme-card border text-amber-400 text-xs font-bold';
      }
      if (sideStatus) sideStatus.textContent = `Daily Free Trial: ${rem} left`;

      if (!trial.allowed) {
        if (typeof window.closeEmbedPlayer === 'function') window.closeEmbedPlayer();
        ensureDynamicLockOverlay(true);
      } else {
        ensureDynamicLockOverlay(false);
      }
    }

    const tabsBar = document.getElementById('auth-tabs-bar');
    const loggedInPanel = document.getElementById('auth-logged-in-panel');
    const showSimpleLoggedIn = Boolean(user && trial.unlimited && trial.reason !== 'welcome_trial');
    if (tabsBar) tabsBar.classList.toggle('hidden', showSimpleLoggedIn);
    if (loggedInPanel) {
      loggedInPanel.classList.toggle('hidden', !showSimpleLoggedIn);
      if (showSimpleLoggedIn) {
        const liEmail = document.getElementById('logged-in-email');
        const liExp = document.getElementById('logged-in-expiry');
        if (liEmail) liEmail.textContent = user.email;
        if (liExp) {
          liExp.textContent = user.subscriptionExpiresAt
            ? `Subscription valid until ${new Date(user.subscriptionExpiresAt * 1000).toLocaleDateString()}`
            : 'Unlimited Access Active';
        }
        ['login', 'register', 'mathipie', 'redeem', 'reset'].forEach((t) => {
          document.getElementById(`auth-panel-${t}`)?.classList.add('hidden');
        });
      }
    }

    const accSummary = document.getElementById('account-status-summary');
    if (accSummary) {
      accSummary.classList.toggle('hidden', showSimpleLoggedIn);
      if (user) {
        const expText = user.subscriptionExpiresAt
          ? `Active until ${new Date(user.subscriptionExpiresAt * 1000).toLocaleDateString()}`
          : trial.reason === 'welcome_trial' && trial.trialEndsAt
            ? `1-Day Free Trial until ${new Date(trial.trialEndsAt * 1000).toLocaleString()} (then 15 min/day)`
            : 'Free Daily Trial (15 min/day)';
        accSummary.innerHTML = `
          <div class="text-xs text-slate-300"><strong class="text-white">${user.email}</strong></div>
          <div class="text-[11px] text-emerald-400 mt-0.5">${expText}</div>
        `;
      } else {
        accSummary.innerHTML = `<div class="text-xs text-gammit-muted">Not signed in. Playing on 15-minute daily free trial.</div>`;
      }
    }

    updateCoinsUI();
  }

  const TRIAL_STORAGE_KEY = 'gammit_trial_v1';
  const trialChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('gammit_trial_sync') : null;

  function getTodayUtc() {
    return new Date().toISOString().slice(0, 10);
  }

  function loadLocalTrialUsed() {
    try {
      const raw = JSON.parse(localStorage.getItem(TRIAL_STORAGE_KEY) || 'null');
      if (raw && raw.utcDate === getTodayUtc() && typeof raw.secondsUsed === 'number') {
        return Math.min(900, Math.max(0, Math.floor(raw.secondsUsed)));
      }
    } catch {}
    return 0;
  }

  function saveLocalTrialUsed(secondsUsed, broadcast = true) {
    const clamped = Math.min(900, Math.max(0, Math.floor(secondsUsed)));
    try {
      localStorage.setItem(TRIAL_STORAGE_KEY, JSON.stringify({
        utcDate: getTodayUtc(),
        secondsUsed: clamped,
      }));
    } catch {}
    if (broadcast && trialChannel) {
      try { trialChannel.postMessage({ type: 'trial_sync', utcDate: getTodayUtc(), secondsUsed: clamped }); } catch {}
    }
  }

  function ensureDynamicLockOverlay(show) {
    let el = document.getElementById('trial-lock-overlay') || document.getElementById('gammit-dynamic-lock');
    if (!el && show) {
      el = document.createElement('div');
      el.id = 'gammit-dynamic-lock';
      el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(8,7,16,0.96);backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:center;padding:24px;color:#fff;font-family:Inter,sans-serif;text-align:center;';
      el.innerHTML = `
        <div style="max-width:420px;width:100%;background:#151226;border:1px solid rgba(255,255,255,0.14);border-radius:24px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.6);">
          <div style="font-size:32px;margin-bottom:10px;">🔒</div>
          <h2 style="font-size:20px;font-weight:800;margin:0 0 8px;">Daily 15-Minute Free Trial Complete</h2>
          <p style="font-size:13px;color:#94a3b8;line-height:1.5;margin:0 0 18px;">Your 15-minute daily free session has ended and resets at UTC midnight. Sign in with a Mathipie Student Email or redeem a Subscription Code on the Gammit portal to continue.</p>
          <a href="${API_BASE || './index.html'}" target="_top" style="display:inline-block;padding:10px 20px;border-radius:12px;background:linear-gradient(90deg,#2563EB,#4F46E5);color:#fff;font-weight:700;font-size:13px;text-decoration:none;">Go to Gammit Sign In</a>
        </div>
      `;
      document.body.appendChild(el);
    }
    if (el) {
      el.classList.toggle('hidden', !show);
      if (el.id === 'gammit-dynamic-lock') el.style.display = show ? 'flex' : 'none';
    }
  }

  if (trialChannel) {
    trialChannel.onmessage = (ev) => {
      const msg = ev.data;
      if (msg && msg.type === 'auth_sync') {
        syncSessionAndTrial();
        return;
      }
      if (msg && msg.type === 'trial_sync' && msg.utcDate === getTodayUtc() && !authState.trial.unlimited) {
        if (msg.secondsUsed > (authState.trial.secondsUsed || 0)) {
          authState.trial.secondsUsed = msg.secondsUsed;
          authState.trial.secondsRemaining = Math.max(0, 900 - msg.secondsUsed);
          authState.trial.allowed = authState.trial.secondsRemaining > 0;
          updateAuthAndTrialUI();
        }
      }
    };
  }

  window.addEventListener('storage', (ev) => {
    if (ev.key === SESSION_TOKEN_KEY) {
      syncSessionAndTrial();
      return;
    }
    if (ev.key === TRIAL_STORAGE_KEY && !authState.trial.unlimited) {
      const used = loadLocalTrialUsed();
      if (used > (authState.trial.secondsUsed || 0)) {
        authState.trial.secondsUsed = used;
        authState.trial.secondsRemaining = Math.max(0, 900 - used);
        authState.trial.allowed = authState.trial.secondsRemaining > 0;
        updateAuthAndTrialUI();
      }
    }
  });

  async function syncSessionAndTrial() {
    const localUsed = loadLocalTrialUsed();
    const hasToken = Boolean(getStoredSessionToken());
    if (!hasToken) {
      authState.trial.secondsUsed = localUsed;
      authState.trial.secondsRemaining = Math.max(0, 900 - localUsed);
      authState.trial.allowed = authState.trial.secondsRemaining > 0;
      updateAuthAndTrialUI();
    }

    try {
      const res = await apiFetch('/api/auth/me', { method: 'GET' });
      if (!res.ok) {
        authState.apiAvailable = false;
        updateAuthAndTrialUI();
        return;
      }
      if (res.data.user !== undefined) authState.user = res.data.user;
      if (res.data.trial) {
        const isSignedIn = Boolean(authState.user);
        const mergedUsed = isSignedIn
          ? Number(res.data.trial.secondsUsed || 0)
          : Math.max(localUsed, Number(res.data.trial.secondsUsed || 0));
        authState.trial = {
          ...res.data.trial,
          secondsUsed: res.data.trial.unlimited ? 0 : mergedUsed,
          secondsRemaining: res.data.trial.unlimited ? res.data.trial.dailyLimit : Math.max(0, (res.data.trial.dailyLimit || 900) - mergedUsed),
          allowed: res.data.trial.unlimited || mergedUsed < (res.data.trial.dailyLimit || 900),
        };
        if (!res.data.trial.unlimited && !isSignedIn) saveLocalTrialUsed(mergedUsed);
      }
      const coinRes = await apiFetch('/api/coins/status', { method: 'GET' });
      if (coinRes.ok && coinRes.data) authState.coins = coinRes.data;
      const refRes = await apiFetch('/api/referrals/status', { method: 'GET' });
      if (refRes.ok && refRes.data) updateReferUI(refRes.data);
      updateAuthAndTrialUI();
    } catch {
      authState.apiAvailable = false;
    }
  }

  async function sendHeartbeats() {
    if (!authState.apiAvailable) return;
    if (!authState.trial.unlimited) {
      try {
        const res = await apiFetch('/api/trial/heartbeat', { method: 'POST', body: '{}' });
        if (res.data && typeof res.data.secondsRemaining === 'number') {
          authState.trial = res.data;
          updateAuthAndTrialUI();
        }
      } catch {}
    }
  }

  async function awardCoins(eventType, gameId) {
    if (!authState.apiAvailable || !authState.user) return null;
    try {
      const res = await apiFetch('/api/coins/earn', {
        method: 'POST',
        body: JSON.stringify({ eventType, gameId: String(gameId || '') }),
      });
      if (res.ok && res.data) {
        authState.coins = res.data;
        updateCoinsUI();
        if (trialChannel) {
          try { trialChannel.postMessage({ type: 'coins_sync', coins: res.data }); } catch {}
        }
        if (res.data.credited > 0 && typeof window.showToast === 'function') {
          window.showToast(`+${res.data.credited} GCs earned!`);
        }
        return res.data;
      }
    } catch {}
    return null;
  }

  window.GammitAuth = {
    awardWarmupLevel: (gameId) => awardCoins('warmup_level', gameId),
    awardMultiplayerWin: (gameId) => awardCoins('multiplayer_win', gameId),
    getState: () => authState,
  };

  window.addEventListener('message', (ev) => {
    const d = ev?.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'gammit_warmup_level') awardCoins('warmup_level', d.gameId || '');
    if (d.type === 'gammit_multiplayer_win') awardCoins('multiplayer_win', d.gameId || '');
  });

  window.redeemGcMonthlyPass = async function () {
    const fb = document.getElementById('gc-pass-feedback');
    if (!authState.user) {
      if (typeof window.openAuthModal === 'function') window.openAuthModal('login');
      return;
    }
    if (fb) fb.innerHTML = `<span class="text-sky-300">Generating 25-character pass & applying to ${authState.user.email}...</span>`;
    try {
      const res = await apiFetch('/api/coins/redeem-pass', { method: 'POST', body: '{}' });
      if (!res.ok) {
        if (fb) fb.innerHTML = `<span class="text-rose-400">${res.data?.error || 'Could not redeem pass.'}</span>`;
        return;
      }
      if (res.data.user) authState.user = res.data.user;
      if (res.data.trial) authState.trial = res.data.trial;
      authState.coins = res.data;
      updateAuthAndTrialUI();
      updateCoinsUI();
      if (fb) {
        fb.innerHTML = `<span class="text-emerald-400 font-bold">✅ ${res.data.message}</span>`;
      }
      if (typeof window.showToast === 'function') window.showToast('Gammit Monthly Pass activated (+30 days)!');
    } catch {
      if (fb) fb.innerHTML = `<span class="text-rose-400">Network error while redeeming pass.</span>`;
    }
  };

  async function loadAdminNotifications() {
    if (!authState.user?.isAdmin) return;
    try {
      const res = await apiFetch('/api/admin/notifications', { method: 'GET' });
      if (!res.ok) return;
      const notifs = res.data?.notifications || [];
      const unread = Number(res.data?.unreadCount || 0);
      const badge = document.getElementById('admin-notif-badge');
      if (badge) {
        badge.textContent = String(unread);
        badge.classList.toggle('hidden', unread === 0);
      }
      const list = document.getElementById('admin-notifications-list');
      if (list) {
        list.innerHTML = notifs.length
          ? notifs.map((n) => `
            <div class="p-3.5 rounded-xl bg-gammit-input border ${n.is_read ? 'border-white/10 opacity-80' : 'border-emerald-400/50'} flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div class="space-y-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-white">${n.display_name || n.user_email}</span>
                  <span class="text-gammit-muted">(${n.user_email})</span>
                  ${!n.is_read ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">NEW</span>` : ''}
                </div>
                <div class="text-slate-300">${n.message}</div>
                <div class="font-mono text-[11px] text-indigo-300">🎟️ 25-Char Code: <b>${n.coupon_code}</b> • ${new Date(n.created_at * 1000).toLocaleString()}</div>
              </div>
              <span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 font-bold shrink-0">-3,000,000 GCs (₹300)</span>
            </div>
          `).join('')
          : `<div class="text-xs text-gammit-muted py-6 text-center">No Gammit Monthly Pass notifications yet.</div>`;
      }
    } catch {}
  }

  window.markAdminNotificationsRead = async function () {
    try {
      await apiFetch('/api/admin/notifications/read', { method: 'POST', body: '{}' });
      await loadAdminNotifications();
    } catch {}
  };

  function startTrialTimers() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (localCountdownTimer) clearInterval(localCountdownTimer);

    heartbeatTimer = setInterval(sendHeartbeats, HEARTBEAT_INTERVAL_MS);
    localCountdownTimer = setInterval(() => {
      if (!authState.trial.unlimited && authState.trial.allowed && authState.trial.secondsRemaining > 0) {
        authState.trial.secondsUsed = Math.min(900, (authState.trial.secondsUsed || 0) + 1);
        authState.trial.secondsRemaining = Math.max(0, 900 - authState.trial.secondsUsed);
        authState.trial.allowed = authState.trial.secondsRemaining > 0;
        saveLocalTrialUsed(authState.trial.secondsUsed);
        updateAuthAndTrialUI();
        if (authState.trial.secondsRemaining === 0) {
          sendHeartbeats();
        }
      }
    }, 1000);

    window.addEventListener('pagehide', () => {
      if (!authState.trial.unlimited) {
        saveLocalTrialUsed(authState.trial.secondsUsed || 0);
        if (authState.apiAvailable && navigator.sendBeacon) {
          navigator.sendBeacon(`${API_BASE}/api/trial/heartbeat`, '{}');
        }
      }
    });
  }

  window.setGammitPlayingActive = function (active) {
    isGameActive = Boolean(active);
  };

  window.isGammitTrialLocked = function () {
    return !authState.trial.unlimited && !authState.trial.allowed;
  };

  window.canLaunchGammitGame = function () {
    if (authState.trial.unlimited || authState.trial.allowed) return true;
    ensureDynamicLockOverlay(true);
    return false;
  };

  window.openAuthModal = function (tab = 'login') {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    showAuthError('');
    window.switchAuthTab(tab);
    updateAuthAndTrialUI();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  window.closeAuthModal = function () {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    showAuthError('');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.switchAuthTab = function (tab) {
    showAuthError('');
    if (authState.user && authState.trial?.unlimited) {
      updateAuthAndTrialUI();
      return;
    }
    ['login', 'register', 'mathipie', 'redeem'].forEach((t) => {
      const panel = document.getElementById(`auth-panel-${t}`);
      const btn = document.getElementById(`auth-tab-${t}`);
      if (panel) panel.classList.toggle('hidden', t !== tab);
      if (btn) {
        btn.className = t === tab
          ? 'px-3 py-2 rounded-xl text-xs font-bold bg-gammit-gradient text-white shadow'
          : 'px-3 py-2 rounded-xl text-xs font-semibold theme-card border text-gammit-muted hover:opacity-90';
      }
    });
    const err = document.getElementById('auth-error-msg');
    if (err) err.classList.add('hidden');
    const resetPanel = document.getElementById('auth-panel-reset');
    if (resetPanel) resetPanel.classList.add('hidden');
  };

  function showAuthError(msg) {
    const err = document.getElementById('auth-error-msg');
    if (!err) return;
    if (!msg) {
      err.textContent = '';
      err.classList.add('hidden');
      return;
    }
    err.textContent = msg;
    err.classList.remove('hidden');
  }

  async function postSignInFlow(successToast) {
    await syncSessionAndTrial();
    if (!authState.trial?.unlimited) {
      if (authState.trial?.allowed) {
        window.closeAuthModal();
        if (typeof window.showToast === 'function') {
          window.showToast(`${successToast} 15:00 free trial active!`);
        }
        return;
      }
      window.openAuthModal('redeem');
      if (typeof window.showToast === 'function') {
        window.showToast('Daily 15-minute limit reached. Enter your Subscription Code for unlimited access.');
      }
      return;
    }
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast(successToast);
  }

  window.handleGammitLogin = async function (e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (!res.ok) return showAuthError(res.data.error || 'Login failed');
    if (res.data.token) saveStoredSessionToken(res.data.token);
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    await postSignInFlow('Signed in to Gammit!');
  };

  const otpTimerIntervals = {};

  function formatHms(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function startOtpCooldownTimer(nextAllowedAtSec, timerElId, btnElId) {
    const timerEl = document.getElementById(timerElId);
    const btnEl = document.getElementById(btnElId);
    if (otpTimerIntervals[timerElId]) clearInterval(otpTimerIntervals[timerElId]);

    const tick = () => {
      const rem = Math.max(0, Math.floor(nextAllowedAtSec - Date.now() / 1000));
      if (rem <= 0) {
        clearInterval(otpTimerIntervals[timerElId]);
        if (timerEl) { timerEl.textContent = ''; timerEl.classList.add('hidden'); }
        if (btnEl) { btnEl.disabled = false; btnEl.classList.remove('opacity-50', 'cursor-not-allowed'); }
        return;
      }
      if (timerEl) {
        timerEl.textContent = `Try again after ${formatHms(rem)}`;
        timerEl.classList.remove('hidden');
      }
      if (btnEl) { btnEl.disabled = true; btnEl.classList.add('opacity-50', 'cursor-not-allowed'); }
    };
    tick();
    otpTimerIntervals[timerElId] = setInterval(tick, 1000);
  }

  function updateReferUI(data) {
    const locked = document.getElementById('refer-locked-card');
    const active = document.getElementById('refer-active-panel');
    const eligible = Boolean(data?.eligible);
    if (locked) locked.classList.toggle('hidden', eligible);
    if (active) active.classList.toggle('hidden', !eligible);
    if (!eligible) return;
    const emailEl = document.getElementById('refer-my-email');
    const dailyEl = document.getElementById('refer-daily-text');
    const totalEl = document.getElementById('refer-total-text');
    const countEl = document.getElementById('refer-count-text');
    const listEl = document.getElementById('refer-history-list');
    if (emailEl) emailEl.textContent = data.referralEmail || authState.user?.email || '';
    if (dailyEl) dailyEl.textContent = `${data.dailyCount || 0} / ${data.dailyLimit || 10}`;
    if (totalEl) totalEl.textContent = `${Number(data.totalCoinsEarned || 0).toLocaleString()} GCs`;
    if (countEl) countEl.textContent = `From ${data.totalReferrals || 0} successful signup${data.totalReferrals === 1 ? '' : 's'}`;
    if (listEl) {
      const rows = data.referrals || [];
      listEl.innerHTML = rows.length
        ? rows.map((r) => `
          <div class="flex items-center justify-between p-2.5 rounded-xl bg-gammit-input border border-white/10 text-xs">
            <div>
              <div class="font-bold text-white">${r.referred_email}</div>
              <div class="text-[11px] text-gammit-muted">${new Date(r.created_at * 1000).toLocaleString()}</div>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300">+${Number(r.coins_awarded || 10000).toLocaleString()} GCs</span>
          </div>
        `).join('')
        : `<div class="text-xs text-gammit-muted py-4 text-center">No referrals yet — share your registered email with friends!</div>`;
    }
  }

  function copyToClipboard(text, toastMsg) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        if (typeof window.showToast === 'function') window.showToast(toastMsg);
      }).catch(() => fallbackCopy(text, toastMsg));
    } else {
      fallbackCopy(text, toastMsg);
    }
  }

  function fallbackCopy(text, toastMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      if (typeof window.showToast === 'function') window.showToast(toastMsg);
    } catch {}
    document.body.removeChild(ta);
  }

  window.copyReferralEmail = function () {
    const email = (authState.user?.email || document.getElementById('refer-my-email')?.textContent || '').trim();
    if (!email || email === '—') return;
    copyToClipboard(email, 'Referral email copied!');
  };

  window.copyReferralLink = function () {
    const email = (authState.user?.email || document.getElementById('refer-my-email')?.textContent || '').trim();
    if (!email || email === '—') return;
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const link = `${baseUrl}?ref=${encodeURIComponent(email)}`;
    copyToClipboard(link, 'Referral signup link copied!');
  };

  window.requestGammitSignupOtp = async function () {
    showAuthError('');
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const referralEmail = document.getElementById('reg-referral-email')?.value.trim() || '';
    if (!email || !password || password.length < 6) {
      return showAuthError('Enter your email and password (min 6 characters) first.');
    }
    const res = await apiFetch('/api/auth/register/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email, password, referralEmail }),
    });
    if (res.status === 429 && res.data?.nextAllowedAt) {
      startOtpCooldownTimer(res.data.nextAllowedAt, 'reg-otp-timer', 'reg-send-otp-btn');
      return showAuthError(res.data.error || 'OTP limit reached (1 per 24 hours).');
    }
    if (!res.ok) return showAuthError(res.data?.error || 'Could not send verification OTP.');
    document.getElementById('reg-otp-box')?.classList.remove('hidden');
    if (res.data?.nextAllowedAt) {
      startOtpCooldownTimer(res.data.nextAllowedAt, 'reg-otp-timer', 'reg-send-otp-btn');
    }
    if (typeof window.showToast === 'function') window.showToast('Verification OTP sent to your email!');
  };

  window.handleGammitRegister = async function (e) {
    e.preventDefault();
    showAuthError('');
    const displayName = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const referralEmail = document.getElementById('reg-referral-email')?.value.trim() || '';
    const otp = document.getElementById('reg-otp-code')?.value.trim() || '';
    if (!otp) return showAuthError('Click "Send Email Verification OTP" and enter the 6-digit code.');
    const res = await apiFetch('/api/auth/register', { method: 'POST', body: JSON.stringify({ displayName, email, password, otp, referralEmail }) });
    if (!res.ok) return showAuthError(res.data.error || 'Registration failed');
    if (res.data.token) saveStoredSessionToken(res.data.token);
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    await postSignInFlow('Account verified and created!');
  };

  window.toggleResetPasswordBox = function (show) {
    showAuthError('');
    document.getElementById('auth-panel-login')?.classList.toggle('hidden', show);
    document.getElementById('auth-panel-reset')?.classList.toggle('hidden', !show);
  };

  window.requestGammitResetOtp = async function () {
    showAuthError('');
    const email = document.getElementById('reset-email').value.trim();
    if (!email) return showAuthError('Enter your registered email first.');
    const res = await apiFetch('/api/auth/reset-password/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    if (res.status === 429 && res.data?.nextAllowedAt) {
      startOtpCooldownTimer(res.data.nextAllowedAt, 'reset-otp-timer', 'reset-send-otp-btn');
      return showAuthError(res.data.error || 'OTP limit reached (1 per 24 hours).');
    }
    if (!res.ok) return showAuthError(res.data?.error || 'Could not send reset OTP.');
    document.getElementById('reset-otp-box')?.classList.remove('hidden');
    if (res.data?.nextAllowedAt) {
      startOtpCooldownTimer(res.data.nextAllowedAt, 'reset-otp-timer', 'reset-send-otp-btn');
    }
    if (typeof window.showToast === 'function') window.showToast('Password reset OTP sent to your email!');
  };

  window.handleGammitResetConfirm = async function (e) {
    e.preventDefault();
    showAuthError('');
    const email = document.getElementById('reset-email').value.trim();
    const otp = document.getElementById('reset-otp-code').value.trim();
    const newPassword = document.getElementById('reset-new-password').value;
    const res = await apiFetch('/api/auth/reset-password/confirm', {
      method: 'POST',
      body: JSON.stringify({ email, otp, newPassword }),
    });
    if (!res.ok) return showAuthError(res.data?.error || 'Could not reset password.');
    window.toggleResetPasswordBox(false);
    if (typeof window.showToast === 'function') window.showToast('Password updated! Please sign in.');
  };

  let mathipieVerifyMode = 'otp';
  window.setMathipieVerifyMode = function (mode) {
    mathipieVerifyMode = mode === 'password' ? 'password' : 'otp';
    const isPw = mathipieVerifyMode === 'password';
    const otpBtn = document.getElementById('mp-mode-otp');
    const pwBtn = document.getElementById('mp-mode-pw');
    const pwBox = document.getElementById('mathipie-pw-box');
    const otpBox = document.getElementById('mathipie-otp-box');
    const subBtn = document.getElementById('mathipie-submit-btn');
    if (otpBtn) otpBtn.className = !isPw ? 'py-1.5 rounded-lg bg-indigo-600 text-white transition' : 'py-1.5 rounded-lg text-slate-400 hover:text-white transition';
    if (pwBtn) pwBtn.className = isPw ? 'py-1.5 rounded-lg bg-indigo-600 text-white transition' : 'py-1.5 rounded-lg text-slate-400 hover:text-white transition';
    if (pwBox) pwBox.classList.toggle('hidden', !isPw);
    if (otpBox) otpBox.classList.add('hidden');
    if (subBtn) subBtn.textContent = isPw ? 'Verify with Password & Unlock' : 'Send Verification OTP';
    showAuthError('');
  };

  window.handleMathipieVerify = async function (e) {
    e.preventDefault();
    const email = document.getElementById('mathipie-email').value.trim();
    const otpBox = document.getElementById('mathipie-otp-box');
    const otpInput = document.getElementById('mathipie-otp');
    const otpInfo = document.getElementById('mathipie-otp-info');
    const pwInput = document.getElementById('mathipie-password');
    const btn = document.getElementById('mathipie-submit-btn');

    let payload = { email };
    if (mathipieVerifyMode === 'password') {
      const password = pwInput?.value || '';
      if (!password) return showAuthError('Please enter your Mathipie password.');
      payload = { email, password };
    } else {
      const otp = otpBox && !otpBox.classList.contains('hidden') ? (otpInput?.value || '').trim() : '';
      if (otpBox && !otpBox.classList.contains('hidden') && !/^\d{6}$/.test(otp)) {
        return showAuthError('Please enter the 6-digit OTP sent to your Mathipie email.');
      }
      if (otp) payload = { email, otp };
    }

    const res = await apiFetch('/api/auth/mathipie-verify', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (!res.ok) return showAuthError(res.data.error || 'Mathipie verification failed');

    if (res.data.otpRequired) {
      if (otpBox) otpBox.classList.remove('hidden');
      if (otpInfo) otpInfo.textContent = res.data.message || 'A 6-digit OTP has been sent to your Mathipie email.';
      if (btn) btn.textContent = 'Confirm OTP & Unlock';
      if (otpInput) otpInput.focus();
      showAuthError('');
      return;
    }

    if (res.data.token) saveStoredSessionToken(res.data.token);
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    if (otpBox) otpBox.classList.add('hidden');
    if (otpInput) otpInput.value = '';
    if (pwInput) pwInput.value = '';
    if (btn) btn.textContent = mathipieVerifyMode === 'password' ? 'Verify with Password & Unlock' : 'Send Verification OTP';
    await postSignInFlow('Mathipie Student Verified! Unlimited access unlocked.');
  };

  window.handleRedeemCode = async function (e) {
    e.preventDefault();
    const code = document.getElementById('redeem-code-input').value.trim();
    const res = await apiFetch('/api/subscription/redeem', { method: 'POST', body: JSON.stringify({ code }) });
    if (!res.ok) return showAuthError(res.data.error || 'Could not redeem code');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    updateAuthAndTrialUI();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast(`Code redeemed! ${res.data.planName} active.`);
  };

  window.handleGcWithdraw = async function (e) {
    e.preventDefault();
    const feedback = document.getElementById('gc-withdraw-feedback');
    if (!authState.user) {
      window.openAuthModal('login');
      return;
    }
    const currency = document.getElementById('gc-withdraw-currency').value;
    const giftCardType = document.getElementById('gc-withdraw-card').value;
    const email = document.getElementById('gc-withdraw-email').value.trim() || authState.user.email;

    const res = await apiFetch('/api/coins/withdraw', {
      method: 'POST',
      body: JSON.stringify({ currency, giftCardType, email }),
    });
    if (!res.ok) {
      if (feedback) {
        feedback.textContent = res.data.error || 'Withdrawal failed';
        feedback.className = 'text-xs font-semibold text-rose-400 mt-2';
      }
      return;
    }
    authState.coins = res.data;
    updateCoinsUI();
    if (feedback) {
      feedback.textContent = res.data.message || 'Withdrawal scheduled for the 1st of the month!';
      feedback.className = 'text-xs font-semibold text-emerald-400 mt-2';
    }
  };

  window.handleGammitLogout = async function () {
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    saveStoredSessionToken('');
    authState.user = null;
    await syncSessionAndTrial();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Signed out');
  };

  async function detectIncognitoMode() {
    try {
      // 1. Firefox Private Browsing blocks IndexedDB
      if (navigator.userAgent.includes('Firefox')) {
        const blocked = await new Promise((resolve) => {
          try {
            const req = indexedDB.open('gammit_priv_check');
            req.onerror = () => resolve(true);
            req.onsuccess = () => {
              try { req.result.close(); indexedDB.deleteDatabase('gammit_priv_check'); } catch {}
              resolve(false);
            };
          } catch {
            resolve(true);
          }
        });
        if (blocked) return true;
      }
      // 2. Chromium Incognito caps temporary storage quota (usually <= ~120-500 MB)
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number' && est.quota > 0 && est.quota < 500 * 1024 * 1024) {
          return true;
        }
      }
      // 3. Legacy WebKit FileSystem check
      if (window.webkitRequestFileSystem) {
        const blockedFs = await new Promise((resolve) => {
          window.webkitRequestFileSystem(window.TEMPORARY, 100, () => resolve(false), () => resolve(true));
        });
        if (blockedFs) return true;
      }
    } catch {}
    return false;
  }

  function showIncognitoBlockedOverlay() {
    if (typeof window.closeEmbedPlayer === 'function') window.closeEmbedPlayer();
    const el = document.createElement('div');
    el.id = 'gammit-incognito-block';
    el.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(8,7,16,0.98);backdrop-filter:blur(14px);display:flex;align-items:center;justify-content:center;padding:24px;color:#fff;font-family:Inter,sans-serif;text-align:center;';
    el.innerHTML = `
      <div style="max-width:440px;width:100%;background:#151226;border:1px solid rgba(244,63,94,0.35);border-radius:24px;padding:30px;box-shadow:0 24px 60px rgba(0,0,0,0.7);">
        <div style="font-size:36px;margin-bottom:10px;">🚫</div>
        <h2 style="font-size:20px;font-weight:800;margin:0 0 10px;color:#fda4af;">Incognito / Private Mode Not Allowed</h2>
        <p style="font-size:13px;color:#cbd5e1;line-height:1.6;margin:0;">
          Gammit cannot be opened in Incognito or Private browsing mode. Please close this private window and open Gammit in a normal browser window.
        </p>
      </div>
    `;
    document.body.innerHTML = '';
    document.body.appendChild(el);
  }

  async function loadSubscriptionConfig() {
    try {
      const res = await apiFetch('/api/subscription/config', { method: 'GET' });
      const link = document.getElementById('gumroad-buy-link');
      if (link && res.ok && res.data?.gumroadUrl) {
        link.href = res.data.gumroadUrl;
      }
    } catch {}
  }

  window.addEventListener('DOMContentLoaded', async () => {
    if (await detectIncognitoMode()) {
      showIncognitoBlockedOverlay();
      return;
    }
    loadSubscriptionConfig();
    await syncSessionAndTrial();
    if (!authState.trial.unlimited) {
      await sendHeartbeats();
    }
    const urlCode = new URLSearchParams(window.location.search).get('code');
    if (urlCode && /^[A-Z0-9]{20}$/i.test(urlCode.trim()) && !authState.trial?.unlimited) {
      const codeInput = document.getElementById('redeem-code-input');
      if (codeInput) codeInput.value = urlCode.trim().toUpperCase();
      openAuthModal('redeem');
    } else {
      const urlRef = new URLSearchParams(window.location.search).get('ref');
      if (urlRef && urlRef.includes('@') && !authState.user) {
        const refInput = document.getElementById('reg-referral-email');
        if (refInput) refInput.value = urlRef.trim().toLowerCase();
        openAuthModal('register');
      }
    }
    startTrialTimers();
  });

  // CoBrowser Real-Time Activity Mirror (scroll + clicks when embedded inside CoBrowser)
  if (window.self !== window.top) {
    let cbReplaying = false;
    let lastScrollPost = 0;
    const getSelector = (el) => {
      if (!el || el === document.body) return null;
      if (el.id) return `#${CSS.escape(el.id)}`;
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
        let sel = cur.tagName.toLowerCase();
        if (cur.id) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
        const parent = cur.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
          if (siblings.length > 1) sel += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
        parts.unshift(sel);
        cur = parent;
      }
      return parts.join(' > ');
    };
    window.addEventListener('scroll', () => {
      if (cbReplaying) return;
      const now = performance.now();
      if (now - lastScrollPost < 50) return;
      lastScrollPost = now;
      try { window.parent.postMessage({ type: 'CB_INNER_OUT', ev: { kind: 'scroll', x: window.scrollX, y: window.scrollY } }, '*'); } catch {}
    }, { passive: true });
    document.addEventListener('scroll', (e) => {
      if (cbReplaying || e.target === document) return;
      const now = performance.now();
      if (now - lastScrollPost < 50) return;
      lastScrollPost = now;
      const sel = getSelector(e.target);
      if (sel) {
        try { window.parent.postMessage({ type: 'CB_INNER_OUT', ev: { kind: 'el_scroll', selector: sel, top: e.target.scrollTop, left: e.target.scrollLeft } }, '*'); } catch {}
      }
    }, { capture: true, passive: true });
    document.addEventListener('click', (e) => {
      if (cbReplaying) return;
      const target = e.target.closest('button, a, [onclick], [data-nav], input, select') || e.target;
      const sel = getSelector(target);
      if (sel) {
        try { window.parent.postMessage({ type: 'CB_INNER_OUT', ev: { kind: 'click', selector: sel } }, '*'); } catch {}
      }
    }, true);
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || d.type !== 'CB_INNER_IN' || !d.ev) return;
      cbReplaying = true;
      try {
        if (d.ev.kind === 'scroll') {
          window.scrollTo({ top: Number(d.ev.y || 0), left: Number(d.ev.x || 0), behavior: 'auto' });
        } else if (d.ev.kind === 'el_scroll' && d.ev.selector) {
          const el = document.querySelector(d.ev.selector);
          if (el) { el.scrollTop = Number(d.ev.top || 0); el.scrollLeft = Number(d.ev.left || 0); }
        } else if (d.ev.kind === 'click' && d.ev.selector) {
          const el = document.querySelector(d.ev.selector);
          if (el) el.click();
        }
      } catch {}
      setTimeout(() => { cbReplaying = false; }, 60);
    });
  }
})();
