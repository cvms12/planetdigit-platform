-- Refer & Earn tracking (Active Pro subscribers only, 10,000 GCs per signup, max 10/day)
CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    referrer_user_id TEXT NOT NULL,
    referrer_email TEXT NOT NULL,
    referred_user_id TEXT NOT NULL UNIQUE,
    referred_email TEXT NOT NULL,
    utc_date TEXT NOT NULL, -- 'YYYY-MM-DD'
    coins_awarded INTEGER NOT NULL DEFAULT 10000,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_referrals_daily ON referrals(referrer_user_id, utc_date);
