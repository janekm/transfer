CREATE TABLE IF NOT EXISTS owners (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_codes (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  session_token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS packages (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  closed_at INTEGER,
  recipient_link_salt TEXT NOT NULL,
  recipient_token_hash TEXT NOT NULL,
  recipient_link_version INTEGER NOT NULL DEFAULT 1,
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  top_level_file_count INTEGER NOT NULL DEFAULT 0,
  created_by_owner_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  display_name TEXT NOT NULL,
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  extension TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  file_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  preview_status TEXT NOT NULL,
  preview_kind TEXT NOT NULL DEFAULT 'none',
  preview_key TEXT,
  preview_meta_json TEXT,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  file_id TEXT NOT NULL,
  package_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  object_key TEXT NOT NULL,
  r2_upload_id TEXT,
  part_size_bytes INTEGER NOT NULL,
  total_parts INTEGER NOT NULL,
  uploaded_parts_json TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS archive_entries (
  id TEXT PRIMARY KEY NOT NULL,
  parent_file_id TEXT NOT NULL,
  entry_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  extension TEXT NOT NULL,
  compressed_size INTEGER NOT NULL,
  uncompressed_size INTEGER NOT NULL,
  is_dir INTEGER NOT NULL,
  is_encrypted INTEGER NOT NULL,
  preview_status TEXT NOT NULL,
  preview_kind TEXT NOT NULL DEFAULT 'none',
  preview_key TEXT,
  preview_meta_json TEXT,
  sort_index INTEGER NOT NULL,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS package_events (
  id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL,
  actor_role TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
