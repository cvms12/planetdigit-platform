(() => {
  if (window.__gammitLinkedGuardLoaded || window.self !== window.top) return;
  window.__gammitLinkedGuardLoaded = true;

  const SESSION_TOKEN_KEY = 'gammit_session_token_v1';
  const DAILY_LIMIT = 900;
  let unlimited = false;
  let remaining = DAILY_LIMIT;
  let locked = false;

  function getFP() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const raw = `${screen.width}x${screen.height}x${screen.colorDepth}|${navigator.language || 'en'}|${tz}|${navigator.hardwareConcurrency || 2}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < raw.length; i++) {
        h ^= raw.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16);
    } catch { return '0'; }
  }

  function getTok() {
    try { return localStorage.getItem(SESSION_TOKEN_KEY) || ''; } catch { return ''; }
  }

  async function api(path, method = 'GET') {
    const tok = getTok();
    const res = await fetch(path, {
      method,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Gammit-FP': getFP(),
        ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    return res.json().catch(() => ({}));
  }

  function fmt(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  const pill = document.createElement('div');
  pill.id = 'gammit-linked-trial-pill';
  pill.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:99998;display:none;align-items:center;gap:6px;padding:6px 12px;border-radius:9999px;background:rgba(15,23,42,0.86);color:#FDE68A;border:1px solid rgba(245,158,11,0.45);font:700 12px/1.2 system-ui,-apple-system,sans-serif;backdrop-filter:blur(10px);box-shadow:0 8px 20px rgba(0,0,0,0.3);cursor:pointer;';
  pill.title = 'Click to sign in on Gammit for unlimited access';
  pill.onclick = () => { window.open('https://gammit.planetdigit.com/', '_blank', 'noopener'); };
  document.body.appendChild(pill);

  const lock = document.createElement('div');
  lock.id = 'gammit-linked-trial-lock';
  lock.style.cssText = 'position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(8,7,16,0.95);backdrop-filter:blur(16px);font-family:system-ui,-apple-system,sans-serif;';
  lock.innerHTML = `
    <div style="max-width:420px;width:100%;background:#0F172A;border:1px solid rgba(236,72,153,0.45);border-radius:24px;padding:28px;text-align:center;color:#F8FAFC;box-shadow:0 24px 60px rgba(0,0,0,0.6);">
      <div style="width:56px;height:56px;margin:0 auto 14px;border-radius:16px;background:rgba(244,63,94,0.16);border:1px solid rgba(244,63,94,0.4);display:flex;align-items:center;justify-content:center;font-size:26px;">🔒</div>
      <h2 style="margin:0 0 8px;font-size:20px;font-weight:800;">Daily 15-Minute Free Trial Complete</h2>
      <p style="margin:0 0 20px;font-size:13px;line-height:1.5;color:#94A3B8;">
        Your 15-minute daily free session has ended. Sign in on Gammit with your <strong style="color:#A5B4FC;">Mathipie Student Email</strong> or redeem a <strong style="color:#6EE7B7;">Subscription Code</strong> for unlimited play.
      </p>
      <a href="https://gammit.planetdigit.com/" style="display:block;width:100%;padding:12px 16px;border-radius:12px;background:linear-gradient(90deg,#2563EB,#4F46E5,#0EA5E9);color:#fff;font-size:13px;font-weight:700;text-decoration:none;">
        Sign In on Gammit
      </a>
    </div>
  `;
  document.body.appendChild(lock);

  function render() {
    if (unlimited) {
      pill.style.display = 'none';
      lock.style.display = 'none';
      locked = false;
      return;
    }
    pill.style.display = 'flex';
    pill.textContent = `⏱ Free Trial: ${fmt(remaining)}`;
    if (remaining <= 0) {
      locked = true;
      lock.style.display = 'flex';
    } else {
      locked = false;
      lock.style.display = 'none';
    }
  }

  async function syncMe() {
    try {
      const data = await api('/api/auth/me', 'GET');
      if (data && data.trial) {
        unlimited = Boolean(data.trial.unlimited);
        remaining = typeof data.trial.secondsRemaining === 'number' ? data.trial.secondsRemaining : DAILY_LIMIT;
        render();
      }
    } catch {}
  }

  async function heartbeat() {
    if (unlimited || document.hidden || locked) return;
    try {
      const data = await api('/api/trial/heartbeat', 'POST');
      if (data && typeof data.secondsRemaining === 'number') {
        unlimited = Boolean(data.unlimited);
        remaining = data.secondsRemaining;
        render();
      }
    } catch {}
  }

  syncMe();
  setInterval(() => {
    if (!unlimited && !document.hidden && remaining > 0) {
      remaining = Math.max(0, remaining - 1);
      render();
    }
  }, 1000);
  setInterval(heartbeat, 15000);

  try {
    const ch = new BroadcastChannel('gammit_trial_sync_v1');
    ch.onmessage = () => syncMe();
  } catch {}
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_TOKEN_KEY) syncMe();
  });
})();
