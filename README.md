# gaap3 [夾] 🎉

Zero-dollar ($0/month) group gathering planner & expense splitter built with **React + Vite + TypeScript + Tailwind CSS**, **Cloudflare Pages Functions**, and **Cloudflare D1 (SQLite)**.

See [docs/ARCHITECTURE_SPEC.md](./docs/ARCHITECTURE_SPEC.md) for the domain math and UX specification, and [docs/E2EE_ARCHITECTURE.md](./docs/E2EE_ARCHITECTURE.md) for the Zero-Knowledge E2EE architecture, diagrams, and cryptographic spec.

## Key Features
- **Part 1 — Find a Suitable Date**:
  - Single-date heatmap with automatic best-date tie highlighting.
  - Continuous date-range heatmap ranking overlapping spans by **headcount** AND **consecutive day count** (optional target duration `K` or flexible ranges).
  - Skip directly to expenses if dates are already confirmed.
- **Part 2 — Log Expenses**:
  - Multi-currency expense logging with auto-fetched + manually editable FX rates converted into the squad's base currency.
  - Equal split with per-expense participant toggles.
  - Optional receipt photos compressed client-side (`<= 130 KB`) and stored in Cloudflare D1 (`receipts` table).
- **Part 3 — Settle Up**:
  - **Simplified debt (minimum transfers)** by default, with a toggle for **direct pairwise breakdown**.
  - Interactive `Pending -> Paid -> Confirmed` checklist + one-tap WhatsApp/Telegram summary in **English** or **Traditional Chinese (`繁體中文`)**.
- **Zero-Knowledge E2EE & Frictionless Joining**:
  - All human-readable squad data (titles, names, dates, expenses, receipts, settlements) is encrypted client-side with **AES-256-GCM + AAD**; the encryption key stays in the invite link fragment (`#k=...`) and browser `localStorage`, never sent to the server.
  - When a squad passcode is set, **PBKDF2-SHA256 + HKDF** derives an auth verifier and wraps the squad key so members can recover access from any device using just the squad code and passcode.
  - Host signs in with Google (`openid`, `email`, `profile`) to manage squad settings, lock expenses, or delete the squad; joiners need **no Google login**.

---

## Quick Start (Local Mock Mode — Zero Cloud Setup)

Test the full UI, heatmaps, receipt compression, and settlement flows immediately using browser `localStorage` (pre-seeded with `TOKYO26` and `BBQ999`):

```bash
npm install
npm run dev:mock
```

Run unit tests and full production build verification:

```bash
npm test
npm run build
```

---

## Zero-Dollar Production Setup (Google Sign-In + Cloudflare Pages + D1)

### 1. Google Cloud Project (No Billing Required)
1. Create a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Configure **OAuth Consent Screen** (External) with non-sensitive scopes:
   - `openid`, `email`, `profile`
3. Create an **OAuth 2.0 Client ID** (Web application) and add your Authorized JavaScript Origins (`http://localhost:5173`, `https://<your-site>.pages.dev`).

### 2. Cloudflare D1 Database
1. Create the D1 database and apply migrations:
   ```bash
   npx wrangler d1 create gaap3-db
   # Update database_id in wrangler.toml with the ID returned above
   npx wrangler d1 migrations apply gaap3-db --remote
   ```

### 3. Cloudflare Pages Deployment
1. Connect this repo to **Cloudflare Pages**:
   - Build command: `npm run build`
   - Build output directory: `dist`
2. Bind the D1 database (`DB` -> `gaap3-db`) in Cloudflare Pages Settings -> Functions -> D1 database bindings.
3. Add Environment Variable / Secret in Cloudflare Pages:
   - `GOOGLE_CLIENT_ID`

For local full-stack testing with Wrangler:
```bash
cp .dev.vars.example .dev.vars
# Fill in GOOGLE_CLIENT_ID in .dev.vars
npx wrangler d1 migrations apply gaap3-db --local
npm run build
npx wrangler pages dev dist
```
