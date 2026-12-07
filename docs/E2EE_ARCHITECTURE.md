# gaap3 — Zero-Knowledge E2EE Architecture & Security Design

> **Architecture Goal:** Zero-knowledge end-to-end encryption (`encryption_version = 1`) on **Cloudflare Pages Functions + Cloudflare D1**, keeping all human-readable gathering data unreadable to the server and database administrator.  
> **Reference Implementation:** [shared/e2ee.ts](../shared/e2ee.ts) · [src/services/keyStore.ts](../src/services/keyStore.ts) · [src/services/apiClient.ts](../src/services/apiClient.ts) · [functions/api/_lib/db.ts](../functions/api/_lib/db.ts)

---

## 1. Architecture Overview & Trust Boundary

All plaintext data (titles, descriptions, member names, dates, expenses, receipt images, settlement transfers) is encrypted inside the user's browser using native **Web Crypto (`AES-256-GCM`)** before leaving the device. The 256-bit `SquadKey` lives in the URL fragment (`#k=...`) and browser `localStorage` — browsers never transmit `#fragment` over HTTP.

```mermaid
flowchart TD
    subgraph BrowserZone["Browser Trust Zone (Plaintext + Keys Stay Here)"]
        UI["React SPA (Dates, Expenses, Settle UI)"]
        Crypto["Web Crypto (AES-256-GCM + PBKDF2 + HKDF)"]
        KeyStore["localStorage Key Cache (gaap3_key_CODE, gaap3_verifier_CODE)"]
        InviteLink["Invite URL Fragment (#k=256-bit SquadKey, never sent to server)"]
    end

    subgraph ServerZone["Zero-Knowledge Server Zone (Opaque Ciphertext Only)"]
        CF["Cloudflare Pages Functions (/api/*)"]
        D1["Cloudflare D1 (SQLite: metadata + ciphertext + wrapped_squad_key)"]
    end

    UI -->|"Plaintext JSON / Receipt Bytes"| Crypto
    KeyStore <-->|"SquadKey + AuthVerifier"| Crypto
    InviteLink -->|"Read on open + scrubbed via history.replaceState"| KeyStore
    Crypto -->|"HTTPS: Ciphertext + IV + AAD-bound IDs"| CF
    CF -->|"Batch SQL Read/Write (No SquadKey)"| D1
```

---

## 2. End-to-End Encryption Sequence Flows

### Flow A: Squad Creation & `#k=` Invite Sharing

```mermaid
sequenceDiagram
    actor Host
    participant SPA as Host Browser (SPA + Web Crypto)
    participant API as Cloudflare Pages Functions
    participant D1 as Cloudflare D1
    actor Joiner

    Host->>SPA: Fill Create Squad wizard
    SPA->>SPA: Generate 256-bit SquadKey, squadCode, hostMemberId
    SPA->>SPA: Encrypt config + Host profile (AES-256-GCM + AAD)
    SPA->>API: POST /api/squads (ciphertext + IVs, no SquadKey)
    API->>D1: INSERT squads (encryption_version=1) + members
    API-->>SPA: 201 Created (encrypted envelope)
    SPA->>SPA: Cache SquadKey in localStorage
    Host-->>Joiner: Share /s/SQUADCODE#k=SquadKey (WhatsApp / QR)
    Note over Joiner,API: Browser never transmits #k= fragment over HTTP
    Joiner->>SPA: Open /s/SQUADCODE#k=SquadKey
    SPA->>SPA: Save SquadKey to localStorage & scrub URL via history.replaceState
    SPA->>API: GET /api/squads/SQUADCODE
    API->>D1: Batch SELECT encrypted rows
    D1-->>API: Ciphertext rows
    API-->>SPA: EncryptedSquadEnvelope
    SPA->>SPA: Decrypt all rows locally with SquadKey
```

### Flow B: Passcode Key-Wrapping & Cross-Device Recovery

When the Host sets a squad passcode, the browser derives **two independent keys** locally via `PBKDF2-SHA256` (`310,000` iterations) + `HKDF-SHA256` domain separation so the server can gate API requests without ever seeing the raw passcode or the wrapping key:

```mermaid
sequenceDiagram
    actor User
    participant Browser as Browser (PBKDF2 + HKDF)
    participant API as Pages Functions API
    participant D1 as Cloudflare D1

    Note over Browser: On Passcode Creation / Update
    User->>Browser: Enter Passcode
    Browser->>Browser: Generate 16-byte random Salt
    Browser->>Browser: PBKDF2-SHA256 (310,000 iter) -> MasterBits
    Browser->>Browser: HKDF("gaap3:v1:auth:CODE") -> AuthVerifier
    Browser->>Browser: HKDF("gaap3:v1:wrap:CODE") -> WrapKey (stays in browser)
    Browser->>Browser: AES-GCM(WrapKey, SquadKey) -> wrapped_squad_key
    Browser->>API: Send AuthVerifier + Salt + wrapped_squad_key
    API->>D1: Store salted SHA-256(AuthVerifier), Salt, wrapped_squad_key

    Note over Browser,D1: On New Device Recovery (Code + Passcode Only)
    User->>Browser: Open /s/CODE (no #k= in URL)
    Browser->>API: GET /api/squads/CODE
    API-->>Browser: 401 { requiresPasscode: true, encryptionVersion: 1, passcodeSalt }
    User->>Browser: Enter Passcode
    Browser->>Browser: Re-derive AuthVerifier + WrapKey from Passcode + passcodeSalt
    Browser->>API: GET /api/squads/CODE (X-Squad-Passcode: AuthVerifier)
    API->>D1: Verify SHA-256(AuthVerifier) == passcode_hash
    API-->>Browser: 200 EncryptedSquadEnvelope (includes wrappedSquadKey)
    Browser->>Browser: Unwrap wrappedSquadKey with WrapKey -> recover SquadKey
    Browser->>Browser: Cache SquadKey & decrypt squad locally
```

---

## 3. D1 Data Boundary Table

Schema defined in [migrations/0001_init.sql](../migrations/0001_init.sql).

| D1 Table | Plaintext Control Columns *(Server Sees)* | Encrypted Columns *(AES-256-GCM Ciphertext)* |
| --- | --- | --- |
| `squads` | `squad_code`, `host_sub`, `status`, `passcode_hash` *(salted SHA-256 of AuthVerifier)*, `passcode_salt`, `member_count`, `encryption_version`, `created_at`, `updated_at`, `is_deleted` | `config_payload` + `config_iv` *(title, description, hostName, hostEmail, dateMode, candidate/confirmed dates, baseCurrency, settlementMode)*, `wrapped_squad_key` *(key wrapped with browser-only WrapKey)* |
| `members` | `squad_code`, `member_id`, `is_host`, `is_active`, `auth_mode`, `auth_key`, `joined_at` | `profile_payload` + `profile_iv` *(displayName, avatarColor)* |
| `availability` | `squad_code`, `member_id`, `updated_at` | `dates_payload` + `dates_iv` *(available `YYYY-MM-DD[]`)* |
| `expenses` | `squad_code`, `expense_id`, `receipt_id`, `is_deleted`, `created_at`, `updated_at` | `expense_payload` + `expense_iv` *(item, paidByMemberId, originalAmount, currency, fxRate, baseAmountMinor, splitMemberIds, note, createdByMemberId)* |
| `receipts` | `squad_code`, `receipt_id`, `expense_id`, `mime_type`, `byte_size`, `created_at` | `data_base64` + `data_iv` *(encrypted compressed WebP/JPEG binary)* |
| `settlements` | `squad_code`, `settlement_id`, `sort_order`, `status`, `updated_at` | `settlement_payload` + `settlement_iv` *(fromMemberId, toMemberId, amountMinor, mode, markedByMemberId, markedAt, note)* |

---

## 4. Cryptographic Specification

| Primitive | Exact Configuration |
| --- | --- |
| **Content Cipher** | `AES-256-GCM` with 256-bit random `SquadKey` (`SQUAD_KEY_BYTES = 32`) |
| **Initialization Vector** | Fresh 96-bit (`12`-byte) CSPRNG IV generated per encryption call |
| **AAD Binding** | `gaap3:v1:<SQUAD_CODE>:<scope>:<recordId>` (e.g., `gaap3:v1:TOKYO26:expense:exp_...`, `gaap3:v1:TOKYO26:config:`) |
| **Passcode KDF** | `PBKDF2-SHA256` (`310,000` iterations, 128-bit random `passcode_salt`) |
| **Key Separation** | `HKDF-SHA256` with domain-separated `info`: `gaap3:v1:auth:<SQUAD_CODE>` (`AuthVerifier`) and `gaap3:v1:wrap:<SQUAD_CODE>` (`WrapKey`) |
| **Wrapped Key Format** | `<ivBase64Url>.<cipherBase64Url>` encrypted with `WrapKey` + AAD `gaap3:v1:<SQUAD_CODE>:wrap:squad_key` |
| **Server Verifier Storage** | `saltHex:sha256Hex` (random 16-byte server salt + constant-time compare in [crypto.ts](../functions/api/_lib/crypto.ts)) |

---

## 5. Threat Model & Honest Limitations

### Protected Against
- **Database Dump / Curious Admin:** Reading D1 directly or exporting snapshots yields only random IDs, status flags, and authenticated AES-GCM ciphertexts.
- **Unauthenticated Passcode Probing:** When `passcode_hash` is set, `requireSquadAccess` returns `401` with empty `title` and `hostName` (`encryptionVersion: 1`), leaking no squad title or host identity before unlock.
- **Cross-Record Ciphertext Swapping / Replay:** Every record's AES-GCM authentication tag binds to its exact `squadCode`, `scope`, and `recordId` via AAD, preventing moving ciphertext from one squad or record type to another.

### Known Boundaries
- **Key Loss Without Passcode:** Because the server never holds `SquadKey`, if a non-passcode squad's `#k=` URL is lost and every member's browser storage is cleared, the data cannot be decrypted.
- **Short Human Passcodes:** If a Host enables a weak passcode (e.g. `1234`), `wrapped_squad_key` in D1 could be brute-forced offline if the database were ever leaked; using a longer passphrase or relying solely on the 256-bit `#k=` link provides full entropy.
- **Structural Metadata:** D1 still stores `squad_code`, `host_sub`, `status`, `member_count`, and timestamps in plaintext to enforce squad locking (`409`), Host-only actions (`403`), and member counts.
- **Browser Trust Assumptions:** Like all browser-based E2EE apps, security depends on an untampered frontend bundle and absence of client-side XSS.
