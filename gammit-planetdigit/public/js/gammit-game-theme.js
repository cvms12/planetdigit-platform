(() => {
  if (window.__gammitGameThemeLoaded) return;
  window.__gammitGameThemeLoaded = true;

  const THEMES = {
    white:   { light: true,  bgDeep: '#F8FAFC', bgMid: '#E2E8F0', accent1: '#2563EB', accent2: '#0EA5E9', accent3: '#4F46E5', glass: 'rgba(255,255,255,0.88)', border: 'rgba(15,23,42,0.14)', glow1: 'rgba(37,99,235,0.10)', glow2: 'rgba(14,165,233,0.10)', grid: 'rgba(15,23,42,0.05)' },
    sky:     { light: true,  bgDeep: '#EFF6FF', bgMid: '#DBEAFE', accent1: '#0284C7', accent2: '#38BDF8', accent3: '#3B82F6', glass: 'rgba(255,255,255,0.88)', border: 'rgba(2,132,199,0.20)', glow1: 'rgba(56,189,248,0.18)', glow2: 'rgba(59,130,246,0.14)', grid: 'rgba(2,132,199,0.06)' },
    mint:    { light: true,  bgDeep: '#ECFDF5', bgMid: '#D1FAE5', accent1: '#059669', accent2: '#10B981', accent3: '#0D9488', glass: 'rgba(255,255,255,0.88)', border: 'rgba(5,150,105,0.22)', glow1: 'rgba(16,185,129,0.16)', glow2: 'rgba(52,211,153,0.14)', grid: 'rgba(5,150,105,0.06)' },
    slate:   { light: false, bgDeep: '#0F172A', bgMid: '#1E293B', accent1: '#38BDF8', accent2: '#22D3EE', accent3: '#818CF8', glass: 'rgba(15,23,42,0.82)', border: 'rgba(148,163,184,0.25)', glow1: 'rgba(56,189,248,0.16)', glow2: 'rgba(129,140,248,0.14)', grid: 'rgba(255,255,255,0.05)' },
    emerald: { light: false, bgDeep: '#061412', bgMid: '#102B27', accent1: '#10B981', accent2: '#34D399', accent3: '#06B6D4', glass: 'rgba(10,32,29,0.82)', border: 'rgba(16,185,129,0.28)', glow1: 'rgba(16,185,129,0.18)', glow2: 'rgba(6,182,212,0.15)', grid: 'rgba(52,211,153,0.05)' },
    solar:   { light: false, bgDeep: '#160D13', bgMid: '#2B1824', accent1: '#F97316', accent2: '#FB923C', accent3: '#F43F5E', glass: 'rgba(32,18,27,0.82)', border: 'rgba(249,115,22,0.28)', glow1: 'rgba(249,115,22,0.18)', glow2: 'rgba(244,63,94,0.15)', grid: 'rgba(251,146,60,0.05)' },
    cobalt:  { light: false, bgDeep: '#080F20', bgMid: '#132142', accent1: '#38BDF8', accent2: '#60A5FA', accent3: '#6366F1', glass: 'rgba(13,23,48,0.82)', border: 'rgba(56,189,248,0.28)', glow1: 'rgba(56,189,248,0.18)', glow2: 'rgba(99,102,241,0.16)', grid: 'rgba(96,165,250,0.05)' },
    cyber:   { light: false, bgDeep: '#03050A', bgMid: '#0B1222', accent1: '#00F0FF', accent2: '#22D3EE', accent3: '#B829FF', glass: 'rgba(7,11,20,0.84)', border: 'rgba(0,240,255,0.30)', glow1: 'rgba(0,240,255,0.20)', glow2: 'rgba(184,41,255,0.18)', grid: 'rgba(0,240,255,0.06)' },
    sunset:  { light: false, bgDeep: '#1A0E16', bgMid: '#301A28', accent1: '#FB923C', accent2: '#FBBF24', accent3: '#F43F5E', glass: 'rgba(36,19,30,0.82)', border: 'rgba(251,146,60,0.28)', glow1: 'rgba(251,146,60,0.18)', glow2: 'rgba(244,63,94,0.16)', grid: 'rgba(251,146,60,0.05)' }
  };

  const style = document.createElement('style');
  style.id = 'gammit-shared-theme-style';
  style.textContent = `
    :root { --mx: 0; --my: 0; }
    body.ggt-active { background: radial-gradient(circle at 20% 15%, var(--ggt-bg-mid) 0%, var(--ggt-bg-deep) 72%) !important; transition: background 0.3s ease, color 0.3s ease; }
    body.ggt-light { color: #0F172A !important; }
    body.ggt-light .text-white, body.ggt-light h1, body.ggt-light h2, body.ggt-light h3 { color: #0F172A !important; }
    body.ggt-light .text-slate-200, body.ggt-light .text-slate-300, body.ggt-light .text-slate-400 { color: #334155 !important; }
    body.ggt-light #sky-backdrop { opacity: 0.35; }
    #ggt-backdrop-8d { position: fixed; inset: 0; pointer-events: none; z-index: 0; overflow: hidden; perspective: 1000px; transition: opacity 0.3s ease; }
    body.ggt-bd-off #ggt-backdrop-8d { opacity: 0; }
    .ggt-hidden { display: none !important; }
    .ggt-orb-1 { position: absolute; width: 520px; height: 520px; top: -130px; right: -100px; border-radius: 9999px; background: radial-gradient(circle, var(--ggt-glow1), transparent 70%); transform: translate3d(calc(var(--mx) * -26px), calc(var(--my) * -26px), 0); transition: transform 0.18s ease-out; }
    .ggt-orb-2 { position: absolute; width: 520px; height: 520px; bottom: -150px; left: 8%; border-radius: 9999px; background: radial-gradient(circle, var(--ggt-glow2), transparent 70%); transform: translate3d(calc(var(--mx) * 30px), calc(var(--my) * 30px), 0); transition: transform 0.18s ease-out; }
    .ggt-grid { position: absolute; inset: -10%; background-image: linear-gradient(to right, var(--ggt-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--ggt-grid) 1px, transparent 1px); background-size: 56px 56px; transform: perspective(900px) rotateX(48deg) translate3d(calc(var(--mx) * 18px), calc(var(--my) * 18px), 0); mask-image: radial-gradient(ellipse 80% 70% at 50% 60%, #000 20%, transparent 100%); -webkit-mask-image: radial-gradient(ellipse 80% 70% at 50% 60%, #000 20%, transparent 100%); }
    .ggt-prism { position: absolute; border-radius: 18px; border: 1px solid var(--ggt-border); background: linear-gradient(135deg, var(--ggt-glow1), var(--ggt-glow2)); backdrop-filter: blur(4px); }
    .ggt-stars-1 { position: absolute; inset: -5%; background-image: radial-gradient(2px 2px at 15% 25%, #38bdf8 50%, transparent), radial-gradient(2px 2px at 45% 65%, #818cf8 50%, transparent), radial-gradient(2px 2px at 78% 22%, #34d399 50%, transparent), radial-gradient(2px 2px at 28% 82%, #60a5fa 50%, transparent); background-size: 280px 280px; transform: translate3d(calc(var(--mx) * -20px), calc(var(--my) * -20px), 0); }
    .ggt-stars-2 { position: absolute; inset: -5%; background-image: radial-gradient(1.5px 1.5px at 22% 45%, #94a3b8 60%, transparent), radial-gradient(1.5px 1.5px at 65% 35%, #cbd5e1 60%, transparent); background-size: 190px 190px; transform: translate3d(calc(var(--mx) * 30px), calc(var(--my) * 30px), 0); }
    #ggt-dock { position: fixed; bottom: 14px; right: 14px; z-index: 9999; font-family: system-ui, -apple-system, sans-serif; }
    #ggt-toggle-btn { display: flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 9999px; border: 1px solid rgba(148,163,184,0.35); background: rgba(15,23,42,0.84); color: #F8FAFC; font-size: 11px; font-weight: 700; cursor: pointer; backdrop-filter: blur(12px); box-shadow: 0 8px 24px rgba(0,0,0,0.28); }
    #ggt-panel { position: absolute; bottom: 42px; right: 0; width: 236px; padding: 12px; border-radius: 16px; border: 1px solid rgba(148,163,184,0.3); background: rgba(15,23,42,0.94); color: #F8FAFC; backdrop-filter: blur(16px); box-shadow: 0 18px 40px rgba(0,0,0,0.45); }
    .ggt-tgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 8px 0 10px; }
    .ggt-tbtn { height: 26px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.2); font-size: 10px; font-weight: 700; cursor: pointer; }
    #ggt-bd-sel { width: 100%; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(148,163,184,0.35); background: #1E293B; color: #F8FAFC; font-size: 11px; font-weight: 600; }
  `;
  document.head.appendChild(style);

  const bd = document.createElement('div');
  bd.id = 'ggt-backdrop-8d';
  bd.innerHTML = `
    <div id="ggt-bd-grid" class="ggt-grid"></div>
    <div id="ggt-bd-orbs"><div class="ggt-orb-1"></div><div class="ggt-orb-2"></div></div>
    <div id="ggt-bd-cubes" class="ggt-hidden">
      <div class="ggt-prism" style="width:120px;height:120px;top:16%;left:18%;transform:rotateX(22deg) rotateY(calc(var(--mx)*35deg));"></div>
      <div class="ggt-prism" style="width:160px;height:160px;top:56%;right:12%;transform:rotateX(-18deg) rotateY(calc(var(--mx)*-40deg));"></div>
    </div>
    <div id="ggt-bd-stars" class="ggt-hidden"><div class="ggt-stars-1"></div><div class="ggt-stars-2"></div></div>
    <div id="ggt-bd-planetdigit" class="ggt-hidden" style="position:fixed;inset:0;">
      <div class="ggt-grid"></div>
      <svg viewBox="0 0 600 600" style="position:absolute;right:-60px;top:50%;width:480px;height:480px;opacity:0.32;transform:translate3d(calc(var(--mx)*22px),calc(var(--my)*22px - 50%),0);">
        <circle cx="300" cy="300" r="190" fill="none" stroke="#00f0ff" stroke-width="1.2" stroke-dasharray="8 6"/>
        <circle cx="300" cy="300" r="145" fill="none" stroke="#b829ff" stroke-width="1.2" stroke-dasharray="4 6"/>
      </svg>
    </div>
    <div id="ggt-bd-aurora" class="ggt-hidden" style="position:fixed;inset:0;">
      <div class="ggt-orb-1" style="width:680px;height:680px;filter:blur(24px);"></div>
      <div class="ggt-orb-2" style="width:680px;height:680px;filter:blur(24px);"></div>
    </div>
  `;
  document.body.prepend(bd);

  const dock = document.createElement('div');
  dock.id = 'ggt-dock';
  dock.innerHTML = `
    <div id="ggt-panel" class="ggt-hidden">
      <div style="font-size:10px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#94A3B8;">Themes (Light &amp; Dark)</div>
      <div class="ggt-tgrid">
        <button class="ggt-tbtn" data-t="white" style="background:#fff;color:#0f172a;">White</button>
        <button class="ggt-tbtn" data-t="sky" style="background:#e0f2fe;color:#0c4a6e;">Sky</button>
        <button class="ggt-tbtn" data-t="mint" style="background:#d1fae5;color:#064e3b;">Mint</button>
        <button class="ggt-tbtn" data-t="slate" style="background:#0f172a;color:#e2e8f0;">Slate</button>
        <button class="ggt-tbtn" data-t="emerald" style="background:#102b27;color:#a7f3d0;">Emerald</button>
        <button class="ggt-tbtn" data-t="solar" style="background:#2b1824;color:#fed7aa;">Solar</button>
        <button class="ggt-tbtn" data-t="cobalt" style="background:#132142;color:#bae6fd;">Cobalt</button>
        <button class="ggt-tbtn" data-t="cyber" style="background:#03050a;color:#67e8f9;">Cyber</button>
        <button class="ggt-tbtn" data-t="sunset" style="background:#24131e;color:#fde68a;">Sunset</button>
      </div>
      <div style="font-size:10px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#94A3B8;margin-bottom:4px;">3D / 8D Backdrop</div>
      <select id="ggt-bd-sel">
        <option value="grid">3D Perspective Grid</option>
        <option value="cubes">3D Floating Prisms</option>
        <option value="stars">8D Deep Starfield</option>
        <option value="planetdigit">PlanetDigit 8D Neural Core</option>
        <option value="aurora">8D Aurora Waves</option>
        <option value="none">Clean Minimal (Off)</option>
      </select>
    </div>
    <button id="ggt-toggle-btn" type="button" title="Themes &amp; 3D Backdrop">🎨 Theme &amp; Backdrop</button>
  `;
  document.body.appendChild(dock);

  function applyTheme(name, save = true) {
    const t = THEMES[name];
    if (!t) return;
    const r = document.documentElement.style;
    r.setProperty('--bg-deep', t.bgDeep);
    r.setProperty('--bg-mid', t.bgMid);
    r.setProperty('--sky', t.accent1);
    r.setProperty('--sky-glow', t.accent1);
    r.setProperty('--cyan', t.accent2);
    r.setProperty('--cyan-glow', t.accent2);
    r.setProperty('--indigo', t.accent3);
    r.setProperty('--indigo-glow', t.accent3);
    r.setProperty('--glass-bg', t.glass);
    r.setProperty('--glass-card', t.glass);
    r.setProperty('--glass-border', t.border);
    r.setProperty('--text-main', t.light ? '#0F172A' : '#F8FAFC');
    r.setProperty('--text-muted', t.light ? '#475569' : '#94A3B8');
    r.setProperty('--ggt-bg-deep', t.bgDeep);
    r.setProperty('--ggt-bg-mid', t.bgMid);
    r.setProperty('--ggt-glow1', t.glow1);
    r.setProperty('--ggt-glow2', t.glow2);
    r.setProperty('--ggt-grid', t.grid);
    r.setProperty('--ggt-border', t.border);
    document.body.classList.add('ggt-active');
    document.body.classList.toggle('ggt-light', Boolean(t.light));
    if (save) {
      try { localStorage.setItem('gammit_hub_theme_v1', name); } catch {}
    }
  }

  function applyBackdrop(mode, save = true) {
    document.body.classList.toggle('ggt-bd-off', mode === 'none');
    ['grid', 'cubes', 'stars', 'planetdigit', 'aurora'].forEach(k => {
      document.getElementById('ggt-bd-' + k)?.classList.toggle('ggt-hidden', mode !== k);
    });
    document.getElementById('ggt-bd-orbs')?.classList.toggle('ggt-hidden', mode === 'none');
    const sel = document.getElementById('ggt-bd-sel');
    if (sel && sel.value !== mode) sel.value = mode;
    if (save) {
      try { localStorage.setItem('gammit_hub_backdrop_v1', mode); } catch {}
    }
  }

  document.getElementById('ggt-toggle-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('ggt-panel').classList.toggle('ggt-hidden');
  });
  document.addEventListener('click', (e) => {
    if (!dock.contains(e.target)) document.getElementById('ggt-panel').classList.add('ggt-hidden');
  });
  dock.querySelectorAll('.ggt-tbtn').forEach(btn => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.t, true));
  });
  document.getElementById('ggt-bd-sel').addEventListener('change', (e) => applyBackdrop(e.target.value, true));

  window.addEventListener('mousemove', (e) => {
    document.documentElement.style.setProperty('--mx', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
    document.documentElement.style.setProperty('--my', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
  });

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'GAMMIT_THEME_SYNC') {
      if (e.data.theme) applyTheme(e.data.theme, false);
      if (e.data.backdrop) applyBackdrop(e.data.backdrop, false);
    }
  });

  try {
    const savedTheme = localStorage.getItem('gammit_hub_theme_v1') || localStorage.getItem('gammit_portal_theme');
    if (savedTheme && THEMES[savedTheme]) applyTheme(savedTheme, false);
    const savedBd = localStorage.getItem('gammit_hub_backdrop_v1') || localStorage.getItem('gammit_3d_backdrop') || 'grid';
    applyBackdrop(savedBd, false);
  } catch {}
})();
