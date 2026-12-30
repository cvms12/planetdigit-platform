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

  async function apiFetch(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'X-Gammit-FP': getClientFingerprint(),
      ...(options.headers || {}),
    };
    const res = await fetch(url, {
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
    const { balance, hourlyEarned, hourlyCap, nextPayoutDate, withdrawals } = authState.coins;
    const headerGc = document.getElementById('header-gc-badge');
    const dashBal = document.getElementById('gc-balance-text');
    const dashFiat = document.getElementById('gc-fiat-text');
    const dashHourly = document.getElementById('gc-hourly-text');
    const dashBar = document.getElementById('gc-hourly-bar');
    const payoutDateEl = document.getElementById('gc-next-payout-date');
    const listEl = document.getElementById('gc-withdrawals-list');

    if (headerGc) headerGc.textContent = `${balance.toLocaleString()} GC`;
    if (dashBal) dashBal.textContent = `${balance.toLocaleString()} GCs`;
    if (dashFiat) {
      const inr = ((balance / 10000) * 10).toFixed(2);
      const usd = (balance / 10000).toFixed(2);
      dashFiat.textContent = `≈ ₹${inr} INR / $${usd} USD`;
    }
    if (dashHourly) dashHourly.textContent = `${hourlyEarned.toLocaleString()} / ${hourlyCap.toLocaleString()} GCs this hour`;
    if (dashBar) dashBar.style.width = `${Math.min(100, (hourlyEarned / hourlyCap) * 100).toFixed(1)}%`;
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

    const userPill = document.getElementById('header-user-pill');

    if (user) {
      if (userLabel) userLabel.textContent = user.displayName || user.email;
      if (userAvatar) userAvatar.textContent = (user.displayName || user.email).slice(0, 2).toUpperCase();
      if (userPill) userPill.classList.remove('hidden');
      if (authBtn) {
        authBtn.innerHTML = `<i class="ph-bold ph-user-circle text-base text-emerald-500"></i><span class="hidden sm:inline">Account</span>`;
      }
      if (redeemLoginReq) redeemLoginReq.classList.add('hidden');
      if (redeemFormBox) redeemFormBox.classList.remove('hidden');
    } else {
      if (userPill) userPill.classList.add('hidden');
      if (authBtn) {
        authBtn.innerHTML = `<i class="ph-bold ph-sign-in text-base text-sky-500"></i><span class="hidden sm:inline">Sign In</span>`;
      }
      if (redeemLoginReq) redeemLoginReq.classList.remove('hidden');
      if (redeemFormBox) redeemFormBox.classList.add('hidden');
    }

    if (trial.unlimited) {
      const badgeLabel = trial.reason === 'mathipie_student' ? 'Mathipie Student • Unlimited' : 'Pro Pass • Unlimited';
      if (trialText) trialText.textContent = badgeLabel;
      if (pill) {
        pill.className = 'flex items-center gap-2 px-3 py-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold';
      }
      if (sideStatus) sideStatus.textContent = badgeLabel;
      if (lockOverlay) lockOverlay.classList.add('hidden');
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
        if (lockOverlay) lockOverlay.classList.remove('hidden');
      } else if (lockOverlay) {
        lockOverlay.classList.add('hidden');
      }
    }

    const accSummary = document.getElementById('account-status-summary');
    if (accSummary) {
      if (user) {
        const expText = user.subscriptionExpiresAt
          ? `Active until ${new Date(user.subscriptionExpiresAt * 1000).toLocaleDateString()}`
          : user.accountType === 'mathipie_student'
            ? 'Verified Mathipie Student (Unlimited)'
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

  function saveLocalTrialUsed(secondsUsed) {
    try {
      localStorage.setItem(TRIAL_STORAGE_KEY, JSON.stringify({
        utcDate: getTodayUtc(),
        secondsUsed: Math.min(900, Math.max(0, Math.floor(secondsUsed))),
      }));
    } catch {}
  }

  async function syncSessionAndTrial() {
    const localUsed = loadLocalTrialUsed();
    authState.trial.secondsUsed = localUsed;
    authState.trial.secondsRemaining = Math.max(0, 900 - localUsed);
    authState.trial.allowed = authState.trial.secondsRemaining > 0;
    updateAuthAndTrialUI();

    try {
      const res = await apiFetch('/api/auth/me', { method: 'GET' });
      if (!res.ok) {
        authState.apiAvailable = false;
        return;
      }
      if (res.data.user !== undefined) authState.user = res.data.user;
      if (res.data.trial) {
        const mergedUsed = Math.max(localUsed, Number(res.data.trial.secondsUsed || 0));
        authState.trial = {
          ...res.data.trial,
          secondsUsed: res.data.trial.unlimited ? 0 : mergedUsed,
          secondsRemaining: res.data.trial.unlimited ? res.data.trial.dailyLimit : Math.max(0, (res.data.trial.dailyLimit || 900) - mergedUsed),
          allowed: res.data.trial.unlimited || mergedUsed < (res.data.trial.dailyLimit || 900),
        };
        if (!res.data.trial.unlimited) saveLocalTrialUsed(mergedUsed);
      }
      const coinRes = await apiFetch('/api/coins/status', { method: 'GET' });
      if (coinRes.ok && coinRes.data) authState.coins = coinRes.data;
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
    if (isGameActive && authState.user) {
      try {
        const cRes = await apiFetch('/api/coins/heartbeat', { method: 'POST', body: '{}' });
        if (cRes.ok && cRes.data) {
          authState.coins = cRes.data;
          updateCoinsUI();
        }
      } catch {}
    }
  }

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
          navigator.sendBeacon('/api/trial/heartbeat', '{}');
        }
      }
    });
  }

  window.setGammitPlayingActive = function (active) {
    isGameActive = Boolean(active);
  };

  window.canLaunchGammitGame = function () {
    if (authState.trial.unlimited || authState.trial.allowed) return true;
    const lockOverlay = document.getElementById('trial-lock-overlay');
    if (lockOverlay) lockOverlay.classList.remove('hidden');
    return false;
  };

  window.openAuthModal = function (tab = 'login') {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    window.switchAuthTab(tab);
    updateAuthAndTrialUI();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  window.closeAuthModal = function () {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.switchAuthTab = function (tab) {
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
  };

  function showAuthError(msg) {
    const err = document.getElementById('auth-error-msg');
    if (!err) return;
    err.textContent = msg;
    err.classList.remove('hidden');
  }

  window.handleGammitLogin = async function (e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (!res.ok) return showAuthError(res.data.error || 'Login failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    await syncSessionAndTrial();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Signed in to Gammit!');
  };

  window.handleGammitRegister = async function (e) {
    e.preventDefault();
    const displayName = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const res = await apiFetch('/api/auth/register', { method: 'POST', body: JSON.stringify({ displayName, email, password }) });
    if (!res.ok) return showAuthError(res.data.error || 'Registration failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    await syncSessionAndTrial();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Account created!');
  };

  window.handleMathipieVerify = async function (e) {
    e.preventDefault();
    const email = document.getElementById('mathipie-email').value.trim();
    const res = await apiFetch('/api/auth/mathipie-verify', { method: 'POST', body: JSON.stringify({ email }) });
    if (!res.ok) return showAuthError(res.data.error || 'Mathipie verification failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    await syncSessionAndTrial();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Mathipie Student Verified! Unlimited access unlocked.');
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
    authState.user = null;
    await syncSessionAndTrial();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Signed out');
  };

  window.addEventListener('DOMContentLoaded', async () => {
    await syncSessionAndTrial();
    startTrialTimers();
  });
})();
