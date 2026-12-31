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
CREATE INDEX IF NOT EXISTS idx_admin_notifications_created ON admin_notifications(created_at DESC);
