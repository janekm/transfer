CREATE TABLE IF NOT EXISTS url_import_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  file_id TEXT NOT NULL,
  package_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_host TEXT NOT NULL,
  display_name TEXT NOT NULL,
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  r2_upload_id TEXT,
  part_size_bytes INTEGER NOT NULL,
  total_parts INTEGER NOT NULL,
  completed_parts_json TEXT NOT NULL,
  completed_parts INTEGER NOT NULL DEFAULT 0,
  imported_bytes INTEGER NOT NULL DEFAULT 0,
  next_part_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_url_import_sessions_package_created
  ON url_import_sessions(package_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_url_import_sessions_status_updated
  ON url_import_sessions(status, updated_at DESC);
