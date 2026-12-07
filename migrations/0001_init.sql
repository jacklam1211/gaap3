CREATE TABLE IF NOT EXISTS parties (
  party_code TEXT PRIMARY KEY,
  host_sub TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning',
  passcode_hash TEXT NOT NULL DEFAULT '',
  passcode_salt TEXT NOT NULL DEFAULT '',
  wrapped_party_key TEXT NOT NULL DEFAULT '',
  encryption_version INTEGER NOT NULL DEFAULT 0,
  member_count INTEGER NOT NULL DEFAULT 1,
  config_payload TEXT NOT NULL,
  config_iv TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_parties_host_sub
  ON parties (host_sub, is_deleted, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_parties_expires_at
  ON parties (expires_at);

CREATE TABLE IF NOT EXISTS members (
  party_code TEXT NOT NULL,
  member_id TEXT NOT NULL,
  is_host INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  auth_mode TEXT NOT NULL DEFAULT 'guest',
  auth_key TEXT NOT NULL DEFAULT '',
  profile_payload TEXT NOT NULL,
  profile_iv TEXT NOT NULL DEFAULT '',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (party_code, member_id),
  FOREIGN KEY (party_code) REFERENCES parties(party_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_members_party_auth
  ON members (party_code, auth_key);

CREATE TABLE IF NOT EXISTS availability (
  party_code TEXT NOT NULL,
  member_id TEXT NOT NULL,
  dates_payload TEXT NOT NULL,
  dates_iv TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (party_code, member_id),
  FOREIGN KEY (party_code) REFERENCES parties(party_code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS expenses (
  party_code TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL DEFAULT '',
  expense_payload TEXT NOT NULL,
  expense_iv TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (party_code, expense_id),
  FOREIGN KEY (party_code) REFERENCES parties(party_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_expenses_party_created
  ON expenses (party_code, created_at ASC);

CREATE TABLE IF NOT EXISTS receipts (
  party_code TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  data_iv TEXT NOT NULL DEFAULT '',
  uploaded_by_member_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (party_code, receipt_id),
  FOREIGN KEY (party_code) REFERENCES parties(party_code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settlements (
  party_code TEXT NOT NULL,
  settlement_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  settlement_payload TEXT NOT NULL,
  settlement_iv TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (party_code, settlement_id),
  FOREIGN KEY (party_code) REFERENCES parties(party_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_settlements_party_order
  ON settlements (party_code, sort_order ASC);
