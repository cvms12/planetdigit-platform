/**
 * Gammit Auth, Mathipie Student Verification, 15-Min Daily Trial & Subscription Code Client
 */
(function () {
  const HEARTBEAT_INTERVAL_MS = 20000;
  let heartbeatTimer = null;
  let localCountdownTimer = null;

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

  function updateAuthAndTrialUI() {
    const pill = document.getElementById('trial-status-pill');
    const trialText = document.getElementById('trial-timer-text');
    const userLabel = document.getElementById('header-domain-label');
    const userAvatar = document.getElementById('header-user-avatar');
    const authBtn = document.getElementById('header-auth-btn');
    const lockOverlay = document.getElementById('trial-lock-overlay');
    const sideStatus = document.getElementById('sidebar-access-status');

    const { user, trial } = authState;

    if (user) {
      if (userLabel) userLabel.textContent = user.displayName || user.email;
      if (userAvatar) userAvatar.textContent = (user.displayName || user.email).slice(0, 2).toUpperCase();
      if (authBtn) {
        authBtn.innerHTML = `<i class="ph-bold ph-user-circle text-base text-emerald-400"></i><span class="hidden sm:inline">Account</span>`;
      }
    } else {
      if (userLabel) userLabel.textContent = 'Guest (Trial)';
      if (userAvatar) userAvatar.textContent = 'GP';
      if (authBtn) {
        authBtn.innerHTML = `<i class="ph-bold ph-sign-in text-base text-pink-400"></i><span class="hidden sm:inline">Sign In</span>`;
      }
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
          ? 'flex items-center gap-2 px-3 py-2 rounded-2xl bg-rose-500/20 border border-rose-500/50 text-rose-300 text-xs font-bold animate-pulse'
          : 'flex items-center gap-2 px-3 py-2 rounded-2xl bg-gammit-card border border-gammit-border/70 text-amber-300 text-xs font-bold';
      }
      if (sideStatus) sideStatus.textContent = `Daily Free Trial: ${rem} left`;

      if (!trial.allowed) {
        if (typeof window.closeEmbedPlayer === 'function') window.closeEmbedPlayer();
        if (lockOverlay) lockOverlay.classList.remove('hidden');
      } else if (lockOverlay) {
        lockOverlay.classList.add('hidden');
      }
    }

    // Update account modal summary if open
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
  }

  async function syncSessionAndTrial() {
    try {
      const res = await apiFetch('/api/auth/me', { method: 'GET' });
      if (!res.ok) {
        authState.apiAvailable = false;
        return;
      }
      if (res.data.user !== undefined) authState.user = res.data.user;
      if (res.data.trial) authState.trial = res.data.trial;
      updateAuthAndTrialUI();
    } catch {
      authState.apiAvailable = false;
    }
  }

  async function sendTrialHeartbeat() {
    if (!authState.apiAvailable || authState.trial.unlimited) return;
    try {
      const res = await apiFetch('/api/trial/heartbeat', { method: 'POST', body: '{}' });
      if (res.data && typeof res.data.secondsRemaining === 'number') {
        authState.trial = res.data;
        updateAuthAndTrialUI();
      }
    } catch {
      // Ignore transient network errors
    }
  }

  function startTrialTimers() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (localCountdownTimer) clearInterval(localCountdownTimer);

    heartbeatTimer = setInterval(sendTrialHeartbeat, HEARTBEAT_INTERVAL_MS);
    localCountdownTimer = setInterval(() => {
      if (!authState.trial.unlimited && authState.trial.allowed && authState.trial.secondsRemaining > 0) {
        authState.trial.secondsRemaining = Math.max(0, authState.trial.secondsRemaining - 1);
        updateAuthAndTrialUI();
        if (authState.trial.secondsRemaining === 0) {
          sendTrialHeartbeat();
        }
      }
    }, 1000);
  }

  // Gate game launches when trial is expired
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
          ? 'px-3 py-2 rounded-xl text-xs font-bold bg-gammit-gradient text-white'
          : 'px-3 py-2 rounded-xl text-xs font-semibold bg-gammit-card text-gammit-muted hover:text-white';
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
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return showAuthError(res.data.error || 'Login failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    updateAuthAndTrialUI();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Signed in to Gammit!');
  };

  window.handleGammitRegister = async function (e) {
    e.preventDefault();
    const displayName = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const res = await apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ displayName, email, password }),
    });
    if (!res.ok) return showAuthError(res.data.error || 'Registration failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    updateAuthAndTrialUI();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Account created!');
  };

  window.handleMathipieVerify = async function (e) {
    e.preventDefault();
    const email = document.getElementById('mathipie-email').value.trim();
    const res = await apiFetch('/api/auth/mathipie-verify', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    if (!res.ok) return showAuthError(res.data.error || 'Mathipie verification failed');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    updateAuthAndTrialUI();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') window.showToast('Mathipie Student Verified! Unlimited access unlocked.');
  };

  window.handleRedeemCode = async function (e) {
    e.preventDefault();
    const code = document.getElementById('redeem-code-input').value.trim();
    const res = await apiFetch('/api/subscription/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    if (!res.ok) return showAuthError(res.data.error || 'Could not redeem code');
    authState.user = res.data.user;
    authState.trial = res.data.trial;
    updateAuthAndTrialUI();
    window.closeAuthModal();
    if (typeof window.showToast === 'function') {
      window.showToast(`Code redeemed! ${res.data.planName} active.`);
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
