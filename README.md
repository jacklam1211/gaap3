# gaap3 [夾] 🎉

Zero-dollar ($0/month) group gathering planner & expense splitter built with **React + Vite + TypeScript + Tailwind CSS**, **Cloudflare Pages Functions**, and **Google Sheets / Google Drive** as the database.

See [docs/ARCHITECTURE_SPEC.md](./docs/ARCHITECTURE_SPEC.md) for the complete architecture, schema, and math specification.

## Key Features
- **Part 1 — Find a Suitable Date**:
  - Single-date heatmap with automatic best-date tie highlighting.
  - Continuous date-range heatmap ranking overlapping spans by **headcount** AND **consecutive day count** (optional target duration `K` or flexible ranges).
  - Skip directly to expenses if dates are already confirmed.
- **Part 2 — Log Expenses**:
  - Multi-currency expense logging with auto-fetched + manually editable FX rates converted into the party's base currency.
  - Equal split with per-expense participant toggles.
  - Optional receipt photos compressed client-side (`<= 130 KB`) and stored inside the Host's Party Spreadsheet (`Receipts` tab).
- **Part 3 — Settle Up**:
  - **Simplified debt (minimum transfers)** by default, with a toggle for **direct pairwise breakdown**.
  - Interactive `Pending -> Paid -> Confirmed` checklist + one-tap WhatsApp/Telegram summary in **English** or **Traditional Chinese (`繁體中文`)**.
- **Privacy & Ownership**:
  - Developer's Master Spreadsheet holds only party routing index rows; all detailed party data lives in the **Host's own Google Drive**.
  - Joiners need **no Google login** (name-only + optional party-wide passcode).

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

## Zero-Dollar Production Setup (Google Cloud + Cloudflare Pages)

### 1. Google Cloud Project (No Billing Required)
1. Create a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **Google Sheets API** and **Google Drive API**.
3. Configure **OAuth Consent Screen** (External) with scopes:
   - `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/drive.file`
4. Create an **OAuth 2.0 Client ID** (Web application) and add your Authorized JavaScript Origins (`http://localhost:5173`, `https://<your-site>.pages.dev`).
5. Create a **Service Account** and generate a JSON key (`client_email` and `private_key`).

### 2. Developer Master Spreadsheet
1. Create a blank Google Sheet in your Drive and rename the first tab to `Parties`.
2. Add the header row in `A1:N1` (`isDeleted` is used for race-free soft-delete):
   `partyCode | spreadsheetId | title | hostSub | hostName | hostEmail | status | dateMode | baseCurrency | passcodeHash | memberCount | createdAt | updatedAt | isDeleted`
3. Share the spreadsheet as **Editor** with your Service Account email.

### 3. Cloudflare Pages Deployment
1. Connect this repo to **Cloudflare Pages**:
   - Build command: `npm run build`
   - Build output directory: `dist`
2. Add Secrets / Environment Variables in Cloudflare Pages:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_SA_EMAIL`
   - `GOOGLE_SA_PRIVATE_KEY`
   - `MASTER_SPREADSHEET_ID`

For local full-stack testing with Wrangler:
```bash
cp .dev.vars.example .dev.vars
# Fill in your values in .dev.vars
npm run build
npx wrangler pages dev dist
```
