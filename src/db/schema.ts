import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const owners = sqliteTable("owners", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const authCodes = sqliteTable("auth_codes", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at").notNull(),
  consumedAt: integer("consumed_at"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: integer("created_at").notNull(),
});

export const ownerSessions = sqliteTable("owner_sessions", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  sessionTokenHash: text("session_token_hash").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
  userAgent: text("user_agent"),
});

export const packages = sqliteTable("packages", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  status: text("status").notNull(),
  expiresAt: integer("expires_at").notNull(),
  closedAt: integer("closed_at"),
  recipientLinkSalt: text("recipient_link_salt").notNull(),
  recipientTokenHash: text("recipient_token_hash").notNull(),
  recipientLinkVersion: integer("recipient_link_version").notNull().default(1),
  storageBytes: integer("storage_bytes").notNull().default(0),
  topLevelFileCount: integer("top_level_file_count").notNull().default(0),
  createdByOwnerId: text("created_by_owner_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const files = sqliteTable("files", {
  id: text("id").primaryKey(),
  packageId: text("package_id").notNull(),
  actorRole: text("actor_role").notNull(),
  displayName: text("display_name").notNull(),
  objectKey: text("object_key").notNull(),
  mimeType: text("mime_type").notNull(),
  extension: text("extension").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  fileKind: text("file_kind").notNull(),
  status: text("status").notNull(),
  previewStatus: text("preview_status").notNull(),
  previewKind: text("preview_kind").notNull().default("none"),
  previewKey: text("preview_key"),
  previewMetaJson: text("preview_meta_json"),
  deletedAt: integer("deleted_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const uploadSessions = sqliteTable("upload_sessions", {
  id: text("id").primaryKey(),
  fileId: text("file_id").notNull(),
  packageId: text("package_id").notNull(),
  actorRole: text("actor_role").notNull(),
  objectKey: text("object_key").notNull(),
  r2UploadId: text("r2_upload_id"),
  partSizeBytes: integer("part_size_bytes").notNull(),
  totalParts: integer("total_parts").notNull(),
  uploadedPartsJson: text("uploaded_parts_json").notNull(),
  uploadMethod: text("upload_method").notNull().default("worker"),
  uploadUrlExpiresAt: integer("upload_url_expires_at"),
  status: text("status").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const urlImportSessions = sqliteTable("url_import_sessions", {
  id: text("id").primaryKey(),
  fileId: text("file_id").notNull(),
  packageId: text("package_id").notNull(),
  actorRole: text("actor_role").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceHost: text("source_host").notNull(),
  displayName: text("display_name").notNull(),
  objectKey: text("object_key").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  r2UploadId: text("r2_upload_id"),
  partSizeBytes: integer("part_size_bytes").notNull(),
  totalParts: integer("total_parts").notNull(),
  completedPartsJson: text("completed_parts_json").notNull(),
  completedParts: integer("completed_parts").notNull().default(0),
  importedBytes: integer("imported_bytes").notNull().default(0),
  nextPartNumber: integer("next_part_number").notNull().default(1),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const archiveEntries = sqliteTable("archive_entries", {
  id: text("id").primaryKey(),
  parentFileId: text("parent_file_id").notNull(),
  entryPath: text("entry_path").notNull(),
  mimeType: text("mime_type").notNull(),
  extension: text("extension").notNull(),
  compressedSize: integer("compressed_size").notNull(),
  uncompressedSize: integer("uncompressed_size").notNull(),
  isDir: integer("is_dir", { mode: "boolean" }).notNull(),
  isEncrypted: integer("is_encrypted", { mode: "boolean" }).notNull(),
  previewStatus: text("preview_status").notNull(),
  previewKind: text("preview_kind").notNull().default("none"),
  previewKey: text("preview_key"),
  previewMetaJson: text("preview_meta_json"),
  sortIndex: integer("sort_index").notNull(),
  errorCode: text("error_code"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const packageEvents = sqliteTable("package_events", {
  id: text("id").primaryKey(),
  packageId: text("package_id").notNull(),
  actorRole: text("actor_role"),
  eventType: text("event_type").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: integer("created_at").notNull(),
});
