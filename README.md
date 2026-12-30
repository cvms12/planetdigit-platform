# Planet Digit Platform (`IT.planetdigit.com` & `Gammit.planetdigit.com`)

## Structure
- `ai-planetdigit/` — Static 8D Neural Ecosystem hub (`IT.planetdigit.com`), linking to `https://gammit.planetdigit.com`.
- `gammit-planetdigit/` — Cloudflare Worker + Static Assets + D1 Database (`gammit_db`) for `Gammit.planetdigit.com`.

## Features (Gammit)
- **34+ Games** served smoothly from Cloudflare edge static assets (`/index.html` portal + `/arcade.html` puzzles).
- **Separate Auth & Database** (`gammit_db` in Cloudflare D1, PBKDF2-SHA256 passwords, HMAC-signed HTTP-only cookies).
- **Mathipie Student SSO** via read-only verification API (`MATHIPIE_VERIFY_URL` + `MATHIPIE_API_KEY`).
- **15-Minute Daily Free Trial** enforced server-side via `/api/trial/heartbeat` across user ID, signed device cookie, and hashed IP + fingerprint.
- **Subscription Codes** (`/api/subscription/redeem` and `/api/admin/codes`).

## GitHub Actions Deployment Secrets
Add these secrets to your GitHub repository:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
