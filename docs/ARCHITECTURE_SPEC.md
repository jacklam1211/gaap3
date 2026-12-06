# Let's Party — Architecture & Design Specification

> **Status:** Design Specification (Pre-Implementation)  
> **Architecture Goal:** Zero-dollar ($0/month) serverless web app using React + Cloudflare Pages + Google Drive & Google Sheets as the database.  
> **Languages:** Bilingual UI — English (`en`) & Traditional Chinese (`zh-TW`).

---

## 1. Product Overview & Agreed Decisions

**Let's Party** helps a group of friends coordinate a gathering from start to finish in three connected stages:
1. **Find a Suitable Date** — Host defines a candidate date window (or skips directly if dates are already confirmed); Joiners mark their available dates and the app auto-highlights the best single dates or continuous date ranges.
2. **Start the Party (Log Expenses)** — Members log shared expenses in any currency, select who splits each item, and optionally attach compressed receipt photos.
3. **End the Party (Settle Up)** — The app calculates exact balances, defaults to **simplified debt (minimum transfers)** with a toggle for **direct pairwise breakdown**, tracks Paid/Confirmed status, and generates a one-tap summary for WhatsApp/Telegram.

### Summary of Finalized Decisions

| Area | Finalized Decision |
| --- | --- |
| **Authentication & Identity** | **Host** signs in with Google (OAuth `openid email profile` + `drive.file`). **Joiners** are strictly name-only (no Google login), remembered in `localStorage`, and identify via a casual **"Who are you?"** picker/name entry inside the party. Host can optionally set a **party-wide passcode**. Host-only actions (confirm date, end/reopen party, remove members, change settings) require the Host's verified Google ID Token. |
| **Zero-Dollar Hosting & Backend** | Single repository deployed on **Cloudflare Pages + Cloudflare Pages Functions** (`/functions/api/*`). Frontend: **React + Vite + TypeScript + Tailwind CSS**. Backend uses a **Google Cloud Service Account** signed via native Web Crypto (`crypto.subtle` `RSASSA-PKCS1-v1_5` JWT — no Node `googleapis` SDK). |
| **Database Split (Master vs. Host Drive)** | **Developer's Master Spreadsheet** stores only the minimal routing/index directory (`partyCode`, `spreadsheetId`, Host identity, status, passcode hash, metadata). **Each Party's detailed data** (config, members, availability, expenses, receipts, settlements) lives inside a dedicated Google Spreadsheet created in the **Host's own Google Drive**. |
| **Receipt Storage** | Client-side `<canvas>` compression (WebP/JPEG, target `<= 130 KB`), encoded as Base64 and chunked across up to **4 cells** (`<= 45,000` chars/cell, safely under Google Sheets' 50,000-char limit) in a `Receipts` tab inside the Host's Party Sheet. This keeps 100% of party data in the Host's Drive while avoiding Google's 0 GB Service Account personal Drive quota error. |
| **Part 1 — Date Finding** | Whole calendar days. Supports 3 modes at creation: (1) `single` — single-date attendance heatmap; (2) `range` — continuous date-range heatmap ranking overlapping spans by headcount and consecutive day count (with optional target duration `K`); (3) `confirmed` — skip Part 1 when dates are already decided. Members can join/be added dynamically in any phase. |
| **Part 2 — Expenses** | Item name, payer (defaults to current member; can log on behalf of someone else), original amount + **multi-currency per expense** (auto-fetched & user-editable FX rate converted and snapshotted into the party's `baseCurrency` in integer minor units), equal split across selected participants (`splitMemberIdsJson` snapshotted per expense so latecomers do not mutate past splits), and optional receipt photo. |
| **Part 3 — Settlement & Phases** | Guided phases (`planning` -> `active` -> `settling` -> `settled`) with flexible tabs: Expenses tab is accessible early for deposits/pre-buys and Settlement live-previews anytime. Entering `settling` locks expenses (Host can reopen if needed). **Simplified debt (minimum transfers)** is the default, with a toggle to view **direct pairwise breakdown**. Interactive Paid/Confirmed checklist + one-tap Copy Summary. |
| **UI & Localization** | Mobile-first, vibrant/playful party aesthetic, bilingual **English (`en`) + Traditional Chinese (`zh-TW`)**. |

---

## 2. System Architecture & Data Flow

### 2.1 High-Level Component Diagram

```mermaid
flowchart TD
    Host["Host Browser (Google OAuth + GIS)"]
    Joiner["Joiner Browser (Name-Only + localStorage)"]
    CFPages["Cloudflare Pages Static Frontend (React + Vite + Tailwind)"]
    CFFunc["Cloudflare Pages Functions (/functions/api/*)"]
    GoogleAuth["Google OAuth & JWKS (ID Token + drive.file)"]
    SA["Google Service Account (Web Crypto JWT)"]
    MasterSheet["Developer Master Spreadsheet (Parties Index)"]
    HostSheet["Host Google Drive Party Spreadsheet (6 Tabs)"]
    FX["Free FX API (open.er-api.com + frankfurter.app, Edge Cached 6h)"]

    Host -->|"Loads SPA & Signs in"| CFPages
    Joiner -->|"Opens /p/:code"| CFPages
    Host -->|"1. Creates Sheet + Grants Writer to SA"| GoogleAuth
    GoogleAuth -->|"drive.file scope creates sheet"| HostSheet
    CFPages -->|"REST API calls"| CFFunc
    CFFunc -->|"Verifies Host ID Token"| GoogleAuth
    CFFunc -->|"Signs JWT via crypto.subtle"| SA
    SA -->|"Reads/Writes Party Index"| MasterSheet
    SA -->|"batchGet / Update / Append"| HostSheet
    CFFunc -->|"Fetches & caches FX rates"| FX
```

### 2.2 Why `drive.file` Scope?

When creating a party, the Host's browser requests `openid email profile` plus the **`https://www.googleapis.com/auth/drive.file`** scope via Google Identity Services (GIS):
- `drive.file` is a **non-sensitive** per-file scope: the app can only access files it explicitly created on the user's behalf, and **cannot** read, list, or modify any other files in the Host's Google Drive.
- This avoids Google's strict restricted-scope OAuth verification audit while still letting the Host truly own their Party Spreadsheet in their own Drive.

### 2.3 Key Sequence Flows

#### Sequence 1: Host Creates a Party

```mermaid
sequenceDiagram
    actor Host
    participant SPA as React Frontend
    participant GIS as Google Identity Services
    participant Drive as Google Drive API
    participant API as Pages Functions API
    participant Master as Master Spreadsheet
    participant Party as Host Party Spreadsheet

    Host->>SPA: Click "Create Party" and fill wizard
    SPA->>GIS: Sign in + request drive.file access token
    GIS-->>SPA: ID Token + OAuth Access Token
    SPA->>API: GET /api/config
    API-->>SPA: serviceAccountEmail + googleClientId
    SPA->>Drive: Create spreadsheet in Host Drive (Bearer OAuth Token)
    Drive-->>SPA: New spreadsheetId
    SPA->>Drive: Grant writer permission to serviceAccountEmail
    Drive-->>SPA: Permission created
    SPA->>API: POST /api/parties (Authorization: Host ID Token, spreadsheetId, config)
    API->>API: Verify Host ID Token against Google JWKS
    API->>Party: Initialize 6 tabs + header rows + Config + Host member
    API->>Master: Append party index row (partyCode -> spreadsheetId)
    API-->>SPA: 201 Created (partyCode, inviteUrl, partyState)
```

#### Sequence 2: Joiner Joins, Submits Availability & Logs Expense with Receipt

```mermaid
sequenceDiagram
    actor Joiner
    participant SPA as React Frontend
    participant API as Pages Functions API
    participant Party as Host Party Spreadsheet

    Joiner->>SPA: Open invite link /p/:code
    SPA->>API: GET /api/parties/:code (optional X-Party-Passcode)
    API->>Party: Single spreadsheets.values.batchGet (excludes Receipts)
    Party-->>API: Config, Members, Availability, Expenses, Settlements
    API-->>SPA: Hydrated PartyState + passcode gate status
    Joiner->>SPA: Enter name or pick existing name ("Who are you?")
    SPA->>API: POST /api/parties/:code/members
    API->>Party: Append row to Members tab
    API-->>SPA: Assigned memberId (saved in localStorage)
    Joiner->>SPA: Toggle available dates & save
    SPA->>API: PUT /api/parties/:code/availability/:memberId
    API->>Party: Upsert member row in Availability tab
    Joiner->>SPA: Log expense + select receipt image
    SPA->>SPA: Compress image on canvas (<= 130 KB) & split into Base64 chunks
    SPA->>API: POST /api/parties/:code/expenses (with receiptChunks)
    API->>Party: Append row to Receipts tab + Append row to Expenses tab
    API-->>SPA: Updated expense + receiptId
```

---

## 3. Spreadsheet Database Schemas

All writes use Google Sheets API v4 with **`valueInputOption=RAW`** so user-supplied text (e.g., `=IMPORTXML(...)`, `+123`) is never evaluated as a spreadsheet formula.

### 3.1 Developer's Master Spreadsheet (`Parties` tab)

The Master Spreadsheet lives in the developer's Google account and is shared (`Editor`) with the Service Account. It acts strictly as an index and routing registry—**Joiner details, availability, expenses, and receipts are never duplicated here**.

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `partyCode` | `string` | Unique short code (e.g., `8`-char unambiguous Crockford/base32 code like `K7M9P2XQ`) |
| `B` | `spreadsheetId` | `string` | Google Spreadsheet ID in the Host's Drive |
| `C` | `title` | `string` | Party title (displayed in Host's "My Parties" list) |
| `D` | `hostSub` | `string` | Verified Google `sub` ID of the Host |
| `E` | `hostName` | `string` | Host's Google display name |
| `F` | `hostEmail` | `string` | Host's Google email |
| `G` | `status` | `string` | `planning` \| `active` \| `settling` \| `settled` |
| `H` | `dateMode` | `string` | `single` \| `range` \| `confirmed` |
| `I` | `baseCurrency` | `string` | ISO 4217 currency code (e.g., `HKD`, `USD`, `JPY`) |
| `J` | `passcodeHash` | `string` | Empty if public link; otherwise `saltHex:sha256Hex` |
| `K` | `memberCount` | `number` | Cached active member count for Host dashboard |
| `L` | `createdAt` | `string` | ISO 8601 UTC timestamp |
| `M` | `updatedAt` | `string` | ISO 8601 UTC timestamp |

---

### 3.2 Host's Party Spreadsheet (6 Tabs)

Created in the Host's Google Drive and initialized by `POST /api/parties` with 6 tabs:

#### Tab 1: `Config` (Key-Value Table: Columns `A:B`)
Row 1 header: `key | value`.

| Key | Type | Description |
| --- | --- | --- |
| `partyCode` | `string` | Matches Master Spreadsheet `partyCode` |
| `title` | `string` | Party title |
| `description` | `string` | Optional notes/location/details |
| `hostSub` | `string` | Host's verified Google `sub` |
| `hostMemberId` | `string` | Member ID representing the Host inside `Members` |
| `status` | `string` | `planning` \| `active` \| `settling` \| `settled` |
| `dateMode` | `string` | `single` \| `range` \| `confirmed` |
| `candidateStartDate` | `string` | `YYYY-MM-DD` (blank if `confirmed`) |
| `candidateEndDate` | `string` | `YYYY-MM-DD` (blank if `confirmed`) |
| `targetDurationDays` | `number` | Optional integer `K >= 1` for `range` mode (`0` or blank = flexible range) |
| `confirmedStartDate` | `string` | `YYYY-MM-DD` (filled when date confirmed or `confirmed` mode) |
| `confirmedEndDate` | `string` | `YYYY-MM-DD` (equals `confirmedStartDate` for single-day events) |
| `baseCurrency` | `string` | Base settlement currency (e.g. `HKD`) |
| `settlementMode` | `string` | `simplified` (default) \| `pairwise` |
| `createdAt` | `string` | ISO 8601 UTC timestamp |
| `updatedAt` | `string` | ISO 8601 UTC timestamp |

#### Tab 2: `Members` (Columns `A:F`)

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `memberId` | `string` | Immutable UUID / short ID (e.g., `mem_01J...`) |
| `B` | `displayName` | `string` | Member's chosen display name |
| `C` | `isHost` | `boolean` | `"true"` \| `"false"` |
| `D` | `avatarColor` | `string` | Assigned palette color token for consistent badges |
| `E` | `joinedAt` | `string` | ISO 8601 UTC timestamp |
| `F` | `isActive` | `boolean` | `"true"` \| `"false"` (soft-delete preserves historical expense splits) |

#### Tab 3: `Availability` (Columns `A:C`) — 1 Row per Member

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `memberId` | `string` | Foreign key to `Members.memberId` |
| `B` | `datesJson` | `string` | JSON array of sorted `YYYY-MM-DD` strings (e.g. `["2026-12-20","2026-12-21"]`) |
| `C` | `updatedAt` | `string` | ISO 8601 UTC timestamp |

#### Tab 4: `Expenses` (Columns `A:N`)

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `expenseId` | `string` | Immutable ID (e.g., `exp_01J...`) |
| `B` | `item` | `string` | Expense title/description |
| `C` | `paidByMemberId` | `string` | `memberId` of the person who paid |
| `D` | `originalAmount` | `string` | Exact user-entered amount string (e.g., `"4500"` or `"128.50"`) |
| `E` | `currency` | `string` | ISO 4217 code of this expense (e.g., `"JPY"`, `"HKD"`) |
| `F` | `fxRate` | `string` | Snapshotted conversion rate `1 currency = fxRate baseCurrency` (e.g., `"0.0512"`) |
| `G` | `baseAmountMinor` | `number` | Integer minor units in `baseCurrency` (e.g., cents; `12850` for `$128.50`) |
| `H` | `splitMemberIdsJson` | `string` | JSON array of `memberId`s participating in this expense |
| `I` | `receiptId` | `string` | Optional `receiptId` referencing `Receipts` tab (blank if none) |
| `J` | `note` | `string` | Optional memo |
| `K` | `createdByMemberId` | `string` | `memberId` who logged the record |
| `L` | `createdAt` | `string` | ISO 8601 UTC timestamp |
| `M` | `updatedAt` | `string` | ISO 8601 UTC timestamp |
| `N` | `isDeleted` | `boolean` | `"false"` \| `"true"` (soft-delete) |

#### Tab 5: `Receipts` (Columns `A:K`) — Lazy-Loaded Only When Viewed

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `receiptId` | `string` | Immutable ID (e.g., `rcp_01J...`) |
| `B` | `expenseId` | `string` | Foreign key to `Expenses.expenseId` |
| `C` | `mimeType` | `string` | `image/webp` or `image/jpeg` |
| `D` | `byteSize` | `number` | Compressed payload size in bytes |
| `E` | `chunkCount` | `number` | `1` to `4` |
| `F` | `chunk1` | `string` | Base64 slice 1 (`<= 45,000` chars) |
| `G` | `chunk2` | `string` | Base64 slice 2 (`<= 45,000` chars) |
| `H` | `chunk3` | `string` | Base64 slice 3 (`<= 45,000` chars) |
| `I` | `chunk4` | `string` | Base64 slice 4 (`<= 45,000` chars) |
| `J` | `uploadedByMemberId` | `string` | `memberId` of uploader |
| `K` | `createdAt` | `string` | ISO 8601 UTC timestamp |

#### Tab 6: `Settlements` (Columns `A:I`)

| Col | Field | Type | Description |
| --- | --- | --- | --- |
| `A` | `settlementId` | `string` | Immutable ID (e.g., `stl_01J...`) |
| `B` | `fromMemberId` | `string` | Debtor `memberId` |
| `C` | `toMemberId` | `string` | Creditor `memberId` |
| `D` | `amountMinor` | `number` | Transfer amount in `baseCurrency` integer minor units |
| `E` | `mode` | `string` | `simplified` \| `pairwise` |
| `F` | `status` | `string` | `pending` \| `paid` \| `confirmed` |
| `G` | `markedByMemberId` | `string` | `memberId` who last toggled status |
| `H` | `markedAt` | `string` | ISO 8601 UTC timestamp |
| `I` | `note` | `string` | Optional payment reference/note |

---

## 4. Backend API Contract (Cloudflare Pages Functions)

All backend endpoints live under `/functions/api/` and run on Cloudflare Workers runtime.

### 4.1 Service Account & Host Authentication Internals

1. **Google Service Account Auth (Web Crypto)**:
   - Backend loads `GOOGLE_SA_EMAIL` and `GOOGLE_SA_PRIVATE_KEY` (PKCS#8 PEM) from Cloudflare Pages Secrets.
   - Imports the private key via `crypto.subtle.importKey('pkcs8', ..., { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])`.
   - Signs a JWT (`iss = GOOGLE_SA_EMAIL`, `scope = https://www.googleapis.com/auth/spreadsheets`, `aud = https://oauth2.googleapis.com/token`, `exp = iat + 3600`) and exchanges it for an OAuth2 access token.
   - Token is cached in-memory/edge cache for ~50 minutes to minimize token endpoint roundtrips.
2. **Host Google ID Token Verification**:
   - Host requests send `Authorization: Bearer <google_id_token>`.
   - Backend fetches Google's public JWKS (`https://www.googleapis.com/oauth2/v3/certs`, edge-cached per `Cache-Control`), verifies the RS256 signature via `crypto.subtle.verify`, validates `iss` (`accounts.google.com` or `https://accounts.google.com`), `aud === GOOGLE_CLIENT_ID`, and `exp > now`.
   - Extracts `sub`, `email`, `name`, and verifies `sub === party.config.hostSub` on Host-only mutations.

### 4.2 Endpoints Reference

| Endpoint | Auth | Purpose & Key Behavior |
| --- | --- | --- |
| `GET /api/config` | Public | Returns `{ googleClientId, serviceAccountEmail, supportedCurrencies }`. |
| `GET /api/fx?from=JPY&to=HKD` | Public | Returns `{ from, to, rate, source, fetchedAt }`. Fetches `https://open.er-api.com/v6/latest/{from}` with fallback to `https://api.frankfurter.app/latest?from={from}&to={to}`; edge-cached for **6 hours**. |
| `GET /api/my-parties` | Host ID Token | Queries Master Spreadsheet `Parties` tab filtered by verified `hostSub`. Returns Host's created parties sorted by `updatedAt DESC`. |
| `POST /api/parties` | Host ID Token | Body: `{ spreadsheetId, title, description, dateMode, candidateStartDate, candidateEndDate, targetDurationDays, confirmedStartDate, confirmedEndDate, baseCurrency, passcode? }`. Verifies SA can access `spreadsheetId`, creates/initializes the 6 tabs, inserts `Config` + Host row in `Members`, generates unique `partyCode`, appends to Master Sheet, returns `201 { partyCode, state }`. |
| `GET /api/parties/:code` | Optional `X-Party-Passcode` | Looks up `partyCode` in Master Sheet (edge-cached 5 min). If `passcodeHash` is set and header is missing/invalid, returns `401 { requiresPasscode: true, title, hostName }` without leaking party details. Otherwise runs a **single `spreadsheets.values.batchGet`** across `Config!A:B`, `Members!A:F`, `Availability!A:C`, `Expenses!A:N`, `Settlements!A:I` (explicitly **excluding `Receipts`**) and returns hydrated `PartyState`. |
| `PATCH /api/parties/:code` | Host ID Token | Updates party settings/phase: `status` (`planning` -> `active` -> `settling` -> `settled`, or reopen), `confirmedStartDate`/`confirmedEndDate`, `title`, `description`, `settlementMode`, or `passcode`. Syncs `status`/`title`/`passcodeHash`/`updatedAt` to Master Sheet. |
| `POST /api/parties/:code/members` | Passcode (if set) | Body: `{ displayName }`. Appends new active member to `Members` tab and updates `memberCount` in Master Sheet. Returns `{ member }`. (Supports joining dynamically in any phase.) |
| `DELETE /api/parties/:code/members/:memberId` | Host ID Token | Soft-deletes member (`isActive = false` in `Members` tab) resolved server-side by `memberId`, and decrements `memberCount` in Master Sheet. |
| `PUT /api/parties/:code/availability/:memberId` | Passcode (if set) | Body: `{ dates: string[] }`. Validates `YYYY-MM-DD` dates within candidate range and upserts `memberId` row in `Availability` tab. |
| `POST /api/parties/:code/expenses` | Passcode (if set) | Rejects with `409` if `status` is `settling` or `settled`. Body: `{ item, paidByMemberId, originalAmount, currency, fxRate, baseAmountMinor, splitMemberIds, note, createdByMemberId, receipt? }`. If `receipt` is provided (`mimeType`, `chunks[1..4]`), validates chunk limits and appends to `Receipts` first, then appends to `Expenses`. |
| `PATCH /api/parties/:code/expenses/:expenseId` | Passcode (if set) | Rejects with `409` if locked. Resolves row by `expenseId` server-side; updates editable fields and `updatedAt`. |
| `DELETE /api/parties/:code/expenses/:expenseId` | Passcode (if set) | Rejects with `409` if locked. Soft-deletes (`isDeleted = true`) by `expenseId`. |
| `GET /api/parties/:code/receipts/:receiptId` | Passcode (if set) | Lazy-loads the matching row from `Receipts`, reassembles Base64 chunks, and returns `image/webp` or `image/jpeg` binary with `Cache-Control: public, max-age=86400`. |
| `POST /api/parties/:code/settlements` | Host ID Token | Locks party into `settling` (if not already), clears/replaces or generates persisted `Settlements` rows from the active settlement plan (`simplified` or `pairwise`), and updates Master Sheet status. |
| `PATCH /api/parties/:code/settlements/:settlementId` | Passcode (if set) | Updates `status` (`pending` \| `paid` \| `confirmed`), `markedByMemberId`, `markedAt`, and optional `note` on a persisted `Settlements` row. Also auto-transitions party to `settled` (or lets Host mark settled) when all rows are `confirmed`. |

---

## 5. Core Algorithms & Edge Cases

All domain math lives in `/shared/` as pure, deterministic TypeScript functions shared between the React UI (instant optimistic previews) and unit tests.

### 5.1 Part 1 — Single-Date Heatmap (`dateMode === 'single'`)

Given candidate dates `D[0..N-1]` and active members `M`:
- Count `c[i]` = number of active members available on `D[i]`.
- `maxCount = max(c[i])`.
- Assign a 5-step intensity level `0..4` per date:
  - `c[i] === 0` -> Level `0`
  - `c[i] === maxCount && maxCount > 0` -> Level `4` (**Best Date** highlight badge/ring, handles ties automatically by highlighting all tied top dates)
  - Intermediate counts scaled linearly into levels `1..3`.

### 5.2 Part 1 — Continuous Date-Range Heatmap (`dateMode === 'range'`)

Users expect both a **heatmap of continuous date ranges** and the **count of consecutive days** alongside headcount.

Let candidate range have `N` days (`D[0..N-1]`). Represent each day's attendee set as a `BigInt` bitmask (bit `m` = `1n` if active member `m` is available on day `i`):
- For any contiguous interval `[L, R]` (`0 <= L <= R < N`):
  - Maintain rolling intersection `mask = mask & dayMask[R]` as `R` advances from `L` to `N-1`.
  - `attendeeCount = popcount(mask)` (exact count of members available for **every single day** from `L` to `R`).
  - `dayCount = R - L + 1`.
  - Complexity: `O(N^2)` bitwise ops — even for a 90-day range, `4,095` iterations take `< 1 ms`.

**Two Ranking Modes:**
1. **If `targetDurationDays = K` is specified (`K >= 1`)**:
   - Evaluate all fixed-length continuous windows `[L, L + K - 1]`.
   - Rank by `(attendeeCount DESC, startDate ASC)`.
   - Top-ranked window(s) are highlighted on the calendar ribbon and listed with `X / M people · K days`.
2. **If `targetDurationDays` is blank/flexible (`0`)**:
   - Filter to **non-dominated continuous intervals**: discard `[L, R]` if an enclosing super-interval `[L', R']` (`L' <= L` and `R <= R'`, strictly longer) has the **same or higher** `attendeeCount`.
   - Rank by `(attendeeCount DESC, dayCount DESC, startDate ASC)` so the UI shows the longest continuous stretch for the top headcounts (e.g., `5/5 people · 4 consecutive days: Dec 24–Dec 27`), while also allowing the Host to filter by minimum days (e.g. `>= 2 days`, `>= 3 days`) and visually rendering the continuous range bar on the calendar.

**Edge Cases:**
- Availability dates stored outside a shortened candidate range are ignored in calculation without data loss.
- Single-day availability in `range` mode still shows up (`1 day`) if no longer multi-day overlap exists.

### 5.3 Part 2 — Multi-Currency & Penny-Exact Integer Splitting

Every currency has defined minor-unit decimals (`CURRENCY_META`):
- `0` decimals: `JPY`, `KRW`, `TWD` (rounded to integer yen/won/NT$)
- `2` decimals: `HKD`, `USD`, `EUR`, `GBP`, `SGD`, `AUD`, `CAD`, `THB`, `CNY`, `MYR`

Conversion to `baseCurrency` integer minor units:
```ts
baseAmountMinor = Math.round(Number(originalAmount) * Number(fxRate) * 10 ** baseDecimals)
```
When splitting `baseAmountMinor` equally among `P = splitMemberIds.length` participants:
- `baseShare = Math.floor(baseAmountMinor / P)`
- `remainder = baseAmountMinor % P`
- Deterministic allocation: sort `splitMemberIds` canonically (putting `paidByMemberId` last if included, or stable ID order) and add `+1` minor unit to the first `remainder` participants.
- **Invariant:** `sum(shares) === baseAmountMinor` for every expense — zero floating-point drift.

### 5.4 Part 3 — Settlement Math (Worked Example & Modes)

Using the scenario where total = `$39` across 3 members (`$13` each):
- **A** paid `$30` -> net balance `+$17` (owed `$17`)
- **B** paid `$9` -> net balance `-$4` (owes `$4`)
- **C** paid `$0` -> net balance `-$13` (owes `$13`)

#### Mode A: Simplified Debt (`simplified`, Default)
1. Compute `net[m] = totalPaid[m] - totalShare[m]` for every member (`sum(net) === 0`).
2. Partition into `creditors` (`net > 0`) and `debtors` (`net < 0`, stored as positive `owes`).
3. **Exact-match optimization pass**: if any debtor's `owes` exactly equals a creditor's `owed`, match them directly first.
4. **Greedy two-pointer pass**: sort remaining creditors descending and debtors descending; settle `transfer = min(debtor.owes, creditor.owed)` until all balances are zero.
- **Result on example:**
  - `C → A: $13`
  - `B → A: $4`
  - *(2 transfers instead of 3)*

#### Mode B: Direct Pairwise Breakdown (`pairwise`, Toggle View)
For each expense `e` paid by `P` and split among `S` participants (where `m ∈ S`, `m ≠ P`), accumulate `directOwed[m][P] += share(e, m)`. Then net opposite pairs `(X, Y)`:
`netPair = directOwed[X][Y] - directOwed[Y][X]`.
- **Result on example** (A paid $30 -> B owes A $10, C owes A $10; B paid $9 -> A owes B $3, C owes B $3; net A↔B gives B owes A $7):
  - `B → A: $7`
  - `C → A: $10`
  - `C → B: $3`
  - *(3 transfers directly reflecting individual expenses)*

#### Persisted Checklist Behavior
- Before clicking **"End Party & Lock Expenses"**, the Settlement tab shows a live preview (with the `Simplified` / `Pairwise` toggle).
- When the Host clicks **"End Party"**, the Host chooses/confirms the active mode (`simplified` by default) and writes the transfer rows into the `Settlements` tab so members can mark `Pending -> Paid -> Confirmed`.
- The alternative breakdown remains viewable as a **read-only "Breakdown View"** toggle so the group never has conflicting Paid checkboxes across two different transfer graphs.
- If the Host clicks **"Reopen Party"** to add/edit forgotten expenses, existing settlement rows are marked superseded/reset until the Host locks and finalizes again.

#### WhatsApp / Telegram Copy Summary Templates

**English (`en`):**
```text
🎉 Let's Party — Tokyo BBQ
📅 Confirmed: Dec 24 – Dec 25, 2026
💰 Total Spent: HK$39.00 (3 people)

💸 Settlement Plan (Simplified):
• C → A: HK$13.00 [Pending]
• B → A: HK$4.00 [Paid ✅]

🔗 View receipts & details: https://letsparty.pages.dev/p/K7M9P2XQ
```

**Traditional Chinese (`zh-TW`):**
```text
🎉 Let's Party — 東京燒肉派對
📅 已確定日期：2026年12月24日 – 12月25日
💰 總開支：HK$39.00（3 人）

💸 結算方案（簡化轉帳）：
• C → A：HK$13.00 [未付款]
• B → A：HK$4.00 [已付款 ✅]

🔗 查看收據及明細：https://letsparty.pages.dev/p/K7M9P2XQ
```

---

## 6. Frontend Architecture, UX & Bilingual Design (`en` / `zh-TW`)

### 6.1 Proposed Project Structure

```text
lets-party/
├── docs/
│   └── ARCHITECTURE_SPEC.md
├── shared/                     # Pure TS types, currency meta, date & settlement algorithms
│   ├── types.ts
│   ├── currencies.ts
│   ├── dateFinder.ts
│   ├── settlement.ts
│   └── summaryFormatter.ts
├── functions/                  # Cloudflare Pages Functions (/api/*)
│   └── api/
│       ├── _lib/
│       │   ├── googleAuth.ts   # Service Account Web Crypto JWT + ID token JWKS verifier
│       │   ├── sheets.ts       # Sheets API v4 wrapper (RAW mode, batchGet, ID lookup)
│       │   ├── crypto.ts       # Passcode salted SHA-256 + timing-safe compare
│       │   └── cache.ts        # Edge cache helpers (partyCode -> spreadsheetId, FX)
│       ├── config.ts
│       ├── fx.ts
│       ├── my-parties.ts
│       └── parties/
│           ├── index.ts        # POST /api/parties
│           └── [code]/
│               ├── index.ts    # GET, PATCH /api/parties/:code
│               ├── members.ts
│               ├── availability/[memberId].ts
│               ├── expenses/
│               │   ├── index.ts
│               │   └── [expenseId].ts
│               ├── receipts/[receiptId].ts
│               └── settlements/
│                   ├── index.ts
│                   └── [settlementId].ts
├── src/                        # React + Vite + TypeScript + Tailwind CSS
│   ├── i18n/
│   │   ├── en.ts
│   │   ├── zh-TW.ts
│   │   └── index.ts
│   ├── services/
│   │   ├── apiClient.ts        # Real HTTP client
│   │   ├── mockStore.ts        # Built-in Local Mock Mode (VITE_MOCK_MODE=true)
│   │   ├── googleDrive.ts      # Host GIS OAuth + Sheet creation + SA sharing
│   │   └── receiptCompressor.ts# Client-side canvas compression & Base64 chunking
│   ├── components/
│   │   ├── layout/             # Mobile shell, bottom nav, language toggle (EN / 繁中)
│   │   ├── party/              # PasscodeGate, WhoAreYouModal, PhaseBanner
│   │   ├── dates/              # CalendarHeatmap, RangeLeaderboard, ConfirmDateDrawer
│   │   ├── expenses/           # ExpenseForm, CurrencyFxPicker, SplitChips, ReceiptLightbox
│   │   └── settlement/         # TransferChecklist, PairwiseToggle, CopySummaryButton
│   └── pages/
│       ├── HomePage.tsx        # Hero + Recent Parties + Host "My Parties"
│       ├── CreatePartyPage.tsx # Step-by-step Create Wizard
│       └── PartyPage.tsx       # /p/:code main workspace
├── package.json
└── wrangler.toml
```

### 6.2 Key UX Flows (Mobile-First, Vibrant & Playful)

1. **Home (`/`)**:
   - Top bar with **"Let's Party"**, language toggle (`EN / 繁中`), and **"Host Sign In"** (Google button).
   - Quick **"Join by Code"** input + **"Create a Party"** primary CTA.
   - **Recent Parties** (from `localStorage`) for Joiners returning without login.
   - **My Hosted Parties** (from `GET /api/my-parties`) when Host is signed in.
2. **Create Party Wizard (`/create`)**:
   - Step 1: Party Name, Base Currency (`HKD`, `USD`, `JPY`, `TWD`, etc.), Optional Passcode.
   - Step 2: Date Mode (`Find Single Date` / `Find Continuous Date Range` with optional target `K` days / `Already Confirmed — Skip`).
   - Step 3: One-tap **"Sign in with Google & Create Party Sheet in My Drive"** -> shows shareable invite link + QR/Copy Invite button.
3. **Party Workspace (`/p/:code`)**:
   - **Passcode Gate** (only if Host enabled a passcode).
   - **"Who Are You?" Picker** (pick an existing member chip or type a new name to join dynamically).
   - **Phase Banner** (`Planning` -> `Active` -> `Settling` -> `Settled`) with Host quick actions (`Confirm Date`, `End Party`, `Reopen`, `Settings`).
   - **3 Bottom Tabs** (on mobile):
     - **Dates**: Interactive tap/drag calendar heatmap + top single dates or top continuous date ranges (showing both headcount and consecutive day count) + member availability matrix.
     - **Expenses**: Running party total, quick `+ Add Expense` FAB, multi-currency input with auto-fetched + editable FX rate, participant split toggle chips, optional receipt thumbnail -> lazy-loaded lightbox.
     - **Settle**: Per-member paid/share summary cards, Simplified Transfer checklist (with `Simplified` / `Pairwise` toggle), Paid/Confirmed toggles, and **Copy Summary**.

### 6.3 Client-Side Receipt Compression Pipeline

1. User picks a photo (`<input type="file" accept="image/*" capture="environment">`).
2. Browser draws image onto an offscreen `<canvas>` scaled proportionally so `max(width, height) <= 1000px`.
3. Iterative encoding starting at `image/webp` (fallback `image/jpeg` on older iOS/Safari if WebP unavailable) with quality stepping `0.78 -> 0.65 -> 0.52 -> 0.40` (and downscaling to `800px` if still oversized) until binary size `<= 130 KB` (`<= 174,000` Base64 characters, fitting cleanly inside `4 × 45,000`-char cells).
4. Split Base64 string into up to 4 chunks (`chunk1..chunk4`) and send with `POST /api/parties/:code/expenses`.

### 6.4 Built-In Local Mock Mode

Setting `VITE_MOCK_MODE=true` routes `apiClient` to `mockStore.ts` backed by `localStorage` with seeded sample parties (multi-day range & multi-currency expenses). This lets developers and reviewers test the entire UI, heatmap math, receipt compression, and settlement flows locally with zero GCP or Cloudflare setup.

---

## 7. Security, Quotas & Reliability Guardrails

| Risk | Mitigation |
| --- | --- |
| **Spreadsheet Formula Injection** (`=IMPORTXML`, `+cmd`, `@SUM`) | Every Google Sheets write (`append`, `update`, `batchUpdate`) strictly sets `valueInputOption=RAW`. |
| **Stale Row Index Corruption** (concurrent edits shifting row numbers) | Clients never pass sheet row numbers. Every `PATCH`/`PUT`/`DELETE` resolves the target row by immutable ID (`memberId`, `expenseId`, `settlementId`) server-side before updating. |
| **Google Sheets API Rate Limits** (60 reads + 60 writes / min / Service Account) | (1) Cache `partyCode -> spreadsheetId` in edge cache for 5 min; (2) Fetch entire party state in **1 `batchGet`** call; (3) Exclude `Receipts` from initial load and lazy-load per receipt with 24h `Cache-Control`; (4) Refresh via manual pull/button + focus-refresh cooldown (`>= 15s`), no aggressive polling. |
| **Passcode Brute Force & Leakage** | Passcodes are hashed with random 16-byte salt + SHA-256 (`crypto.subtle`) and verified via constant-time comparison. `GET /api/parties/:code` withholds all party rows until passcode matches. |
| **Host Impersonation** | Host-only endpoints verify Google ID Token signature via Google's JWKS and require `token.sub === party.config.hostSub`. |
| **FX API Outages** | Primary (`open.er-api.com`) + fallback (`api.frankfurter.app`) edge-cached 6h; user can always type or override the FX rate manually in the UI. |

---

## 8. Zero-Dollar Setup & Deployment Checklist

1. **Google Cloud Console (No Billing Account Required)**:
   - Create a GCP project (e.g., `lets-party-prod`).
   - Enable **Google Sheets API** and **Google Drive API**.
   - Configure **OAuth Consent Screen** (External, Testing/Production): add scopes `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/drive.file`.
   - Create **OAuth 2.0 Client ID** (Web application): add Authorized JavaScript Origins (`http://localhost:5173`, `https://<your-project>.pages.dev`).
   - Create a **Service Account** (e.g., `lets-party-bot@<project>.iam.gserviceaccount.com`) and download its JSON key (`client_email` and `private_key`).
2. **Developer's Master Spreadsheet**:
   - Create a blank Google Sheet in your own Drive, rename Sheet1 to `Parties`, add header row `A1:M1` (`partyCode`, `spreadsheetId`, `title`, `hostSub`, `hostName`, `hostEmail`, `status`, `dateMode`, `baseCurrency`, `passcodeHash`, `memberCount`, `createdAt`, `updatedAt`).
   - Share the Master Spreadsheet with the Service Account email as **Editor**.
   - Copy its `spreadsheetId` from the URL.
3. **Cloudflare Pages Deployment ($0 Free Tier)**:
   - Connect the Git repository to **Cloudflare Pages** (Build command: `npm run build`, Output directory: `dist`).
   - Configure Environment Variables / Secrets in Cloudflare Pages dashboard:
     - `GOOGLE_CLIENT_ID`
     - `GOOGLE_SA_EMAIL`
     - `GOOGLE_SA_PRIVATE_KEY`
     - `MASTER_SPREADSHEET_ID`

---

## 9. Implementation Roadmap (Phased Build Plan)

| Phase | Deliverables | Verification |
| --- | --- | --- |
| **Phase 1: Core Engine & Scaffolding** | Initialize Vite + React + TS + Tailwind + Vitest; implement `/shared/` (`currencies.ts`, `dateFinder.ts`, `settlement.ts`, `summaryFormatter.ts`) and `mockStore.ts`. | Unit tests covering single-date ties, continuous range `BigInt` ranking, multi-currency integer splitting, simplified vs. pairwise settlement (`A=30, B=9, C=0` test case), and `en`/`zh-TW` summaries. |
| **Phase 2: Mobile-First UI & i18n** | Build Home, Create Wizard, Passcode Gate, Who-Are-You Picker, Dates Heatmap (single + continuous range bars), Expenses tab + `<canvas>` receipt compressor, Settlement checklist + Copy Summary, and `EN / 繁中` dictionary. | Interactive end-to-end walkthrough in `VITE_MOCK_MODE=true` across mobile (`390px`) and desktop viewports. |
| **Phase 3: Cloudflare Functions + Google Integration** | Implement Web Crypto Service Account JWT & JWKS verification, Master & Party Sheets CRUD (`RAW` mode, `batchGet`), lazy receipt chunking, FX endpoint, and GIS `drive.file` Host flow. | Local `wrangler pages dev` integration test against a test Master Spreadsheet and Host Google account. |
| **Phase 4: Polish & Deployment** | Error states, offline/rate-limit retry UX, PWA icons/meta, README + setup guide, deploy to Cloudflare Pages. | Production smoke test: Host creates party -> Joiner joins on phone -> logs JPY expense + receipt -> Host ends party -> Copy Summary verified. |
