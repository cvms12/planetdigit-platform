-- Gammit Independent Database Schema (gammit_db)
-- Completely separate from Mathipie's database.

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    password_salt TEXT,
    display_name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'standard', -- 'standard' | 'mathipie_student'
    mathipie_verified_at INTEGER,
    subscription_expires_at INTEGER,
    gc_balance INTEGER NOT NULL DEFAULT 0,
    gc_total_earned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    device_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Strong server-side daily 15-minute (900s) free trial tracking.
-- Keyed by both user_id (if logged in) AND anonymous device+IP hash so clearing cookies/incognito cannot reset the clock.
CREATE TABLE IF NOT EXISTS daily_trials (
    subject_key TEXT NOT NULL,
    usage_date_utc TEXT NOT NULL,
    seconds_used INTEGER NOT NULL DEFAULT 0,
    last_heartbeat_at INTEGER NOT NULL,
    locked_at INTEGER,
    PRIMARY KEY (subject_key, usage_date_utc)
);

-- Redeemable subscription codes
CREATE TABLE IF NOT EXISTS subscription_codes (
    code TEXT PRIMARY KEY,
    plan_name TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 1,
    uses_count INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS code_redemptions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    redeemed_at INTEGER NOT NULL,
    UNIQUE(code, user_id),
    FOREIGN KEY (code) REFERENCES subscription_codes(code) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Rate limiting for login, code redemption, and trial heartbeats
CREATE TABLE IF NOT EXISTS rate_limits (
    rate_key TEXT PRIMARY KEY,
    attempt_count INTEGER NOT NULL,
    window_start INTEGER NOT NULL
);

-- Seed a few sample subscription codes for testing (deactivate or replace in production)
INSERT OR IGNORE INTO subscription_codes (code, plan_name, duration_days, max_uses, uses_count, expires_at, is_active, created_at)
VALUES
    ('GAMMIT-PRO-30D', 'Gammit Pro 30 Days', 30, 100, 0, NULL, 1, 1767052800),
    ('PLANET-VIP-365D', 'Planet Digit Annual VIP', 365, 50, 0, NULL, 1, 1767052800);

-- Gammit Coins (GCs) hourly cap tracking (Max 10,000 GCs per hour)
CREATE TABLE IF NOT EXISTS gc_hourly_caps (
    user_id TEXT NOT NULL,
    hour_bucket INTEGER NOT NULL, -- Math.floor(unixSeconds / 3600)
    coins_earned INTEGER NOT NULL DEFAULT 0,
    last_coin_heartbeat_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, hour_bucket),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Gammit Coins (GCs) ledger & gift card withdrawals (1st of every month)
CREATE TABLE IF NOT EXISTS gc_withdrawals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    coins_amount INTEGER NOT NULL,
    currency TEXT NOT NULL, -- 'INR' | 'USD'
    fiat_value INTEGER NOT NULL, -- 1000 INR or 10 USD
    gift_card_type TEXT NOT NULL, -- 'Amazon India' | 'Amazon Global' | 'Google Play'
    status TEXT NOT NULL DEFAULT 'scheduled_1st', -- 'scheduled_1st' | 'sent'
    payout_month TEXT NOT NULL, -- 'YYYY-MM'
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Monthly GC cap tracking (Max 3,000,000 GCs per month = Rs 300)
CREATE TABLE IF NOT EXISTS gc_monthly_caps (
    user_id TEXT NOT NULL,
    month_key TEXT NOT NULL,
    coins_earned INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Admin notifications for auto-redeemed 25-char Gammit Monthly Passes
CREATE TABLE IF NOT EXISTS admin_notifications (
    id TEXT PRIMARY KEY,
    notif_type TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    coupon_code TEXT DEFAULT '',
    coins_spent INTEGER NOT NULL DEFAULT 0,
    rupees_value INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Gammit email OTP verification for first-time signup & password reset (1/day/account)
CREATE TABLE IF NOT EXISTS email_otps (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    purpose TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_otps_lookup ON email_otps(email, purpose, created_at DESC);

-- Refer & Earn tracking (Active Pro subscribers only, 10,000 GCs per signup, max 10/day)
CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    referrer_user_id TEXT NOT NULL,
    referrer_email TEXT NOT NULL,
    referred_user_id TEXT NOT NULL UNIQUE,
    referred_email TEXT NOT NULL,
    utc_date TEXT NOT NULL,
    coins_awarded INTEGER NOT NULL DEFAULT 10000,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_referrals_daily ON referrals(referrer_user_id, utc_date);
