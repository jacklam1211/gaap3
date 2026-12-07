CREATE TABLE IF NOT EXISTS squads (
  squad_code TEXT PRIMARY KEY,
  host_sub TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning',
  passcode_hash TEXT NOT NULL DEFAULT '',
  passcode_salt TEXT NOT NULL DEFAULT '',
  wrapped_squad_key TEXT NOT NULL DEFAULT '',
  encryption_version INTEGER NOT NULL DEFAULT 0,
  member_count INTEGER NOT NULL DEFAULT 1,
  config_payload TEXT NOT NULL,
  config_iv TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_squads_host_sub
  ON squads (host_sub, is_deleted, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_squads_expires_at
  ON squads (expires_at);

CREATE TABLE IF NOT EXISTS members (
  squad_code TEXT NOT NULL,
  member_id TEXT NOT NULL,
  is_host INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  auth_mode TEXT NOT NULL DEFAULT 'guest',
  auth_key TEXT NOT NULL DEFAULT '',
  profile_payload TEXT NOT NULL,
  profile_iv TEXT NOT NULL DEFAULT '',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, member_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_members_squad_auth
  ON members (squad_code, auth_key);

CREATE TABLE IF NOT EXISTS availability (
  squad_code TEXT NOT NULL,
  member_id TEXT NOT NULL,
  dates_payload TEXT NOT NULL,
  dates_iv TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, member_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS expenses (
  squad_code TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL DEFAULT '',
  expense_payload TEXT NOT NULL,
  expense_iv TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, expense_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_expenses_squad_created
  ON expenses (squad_code, created_at ASC);

CREATE TABLE IF NOT EXISTS receipts (
  squad_code TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  data_iv TEXT NOT NULL DEFAULT '',
  uploaded_by_member_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, receipt_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settlements (
  squad_code TEXT NOT NULL,
  settlement_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  settlement_payload TEXT NOT NULL,
  settlement_iv TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, settlement_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_settlements_squad_order
  ON settlements (squad_code, sort_order ASC);

CREATE TABLE IF NOT EXISTS bring_items (
  squad_code TEXT NOT NULL,
  item_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unclaimed',
  item_payload TEXT NOT NULL,
  item_iv TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, item_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_bring_items_squad_created
  ON bring_items (squad_code, created_at ASC);

CREATE TABLE IF NOT EXISTS pool_deposits (
  squad_code TEXT NOT NULL,
  deposit_id TEXT NOT NULL,
  deposit_payload TEXT NOT NULL,
  deposit_iv TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (squad_code, deposit_id),
  FOREIGN KEY (squad_code) REFERENCES squads(squad_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pool_deposits_squad_created
  ON pool_deposits (squad_code, created_at ASC);
