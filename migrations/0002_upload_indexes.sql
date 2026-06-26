ALTER TABLE upload_sessions ADD COLUMN upload_method TEXT NOT NULL DEFAULT 'worker';
ALTER TABLE upload_sessions ADD COLUMN upload_url_expires_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_owner_sessions_token_hash
  ON owner_sessions(session_token_hash);

CREATE INDEX IF NOT EXISTS idx_auth_codes_email_created_at
  ON auth_codes(email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_packages_status_expires_at
  ON packages(status, expires_at);

CREATE INDEX IF NOT EXISTS idx_files_package_deleted_created
  ON files(package_id, deleted_at, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_status_expires
  ON upload_sessions(status, expires_at);

CREATE INDEX IF NOT EXISTS idx_archive_entries_parent_sort
  ON archive_entries(parent_file_id, sort_index);

CREATE INDEX IF NOT EXISTS idx_package_events_package_created
  ON package_events(package_id, created_at DESC);
