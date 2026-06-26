export type ActorRole = "owner" | "recipient";
export type PackageStatus = "open" | "closed" | "expired" | "deleted";
export type FileStatus =
  | "uploading"
  | "uploaded"
  | "processing"
  | "ready"
  | "failed"
  | "deleted";
export type PreviewStatus = "none" | "queued" | "processing" | "ready" | "failed";
export type FileKind = "file" | "archive";
export type PreviewKind = "image" | "text" | "archive_listing" | "none";

export interface PreviewPlugin {
  id: string;
  canHandle(input: { mimeType: string; extension: string }): boolean;
}

export interface SessionPayload {
  authenticated: boolean;
  email?: string;
}

export interface PackageSummaryDto {
  id: string;
  title: string;
  status: PackageStatus;
  expiresAt: number;
  closedAt: number | null;
  createdAt: number;
  storageBytes: number;
  topLevelFileCount: number;
  recipientLink: string;
}

export interface TextPreviewDto {
  snippet: string;
  truncated: boolean;
}

export interface ImagePreviewDto {
  width?: number;
  height?: number;
  contentType: string;
  errorCode?: string;
}

export interface ArchiveEntryDto {
  id: string;
  entryPath: string;
  mimeType: string;
  extension: string;
  compressedSize: number;
  uncompressedSize: number;
  isDir: boolean;
  isEncrypted: boolean;
  previewStatus: PreviewStatus;
  previewKind: PreviewKind;
  previewUrl: string | null;
  textPreview: TextPreviewDto | null;
  errorCode: string | null;
}

export interface FileDto {
  id: string;
  actorRole: ActorRole;
  displayName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  fileKind: FileKind;
  status: FileStatus;
  previewStatus: PreviewStatus;
  previewKind: PreviewKind;
  downloadUrl: string;
  shareUrl: string | null;
  previewUrl: string | null;
  textPreview: TextPreviewDto | null;
  archiveEntries: ArchiveEntryDto[];
  createdAt: number;
}

export interface PackageDetailDto {
  id: string;
  title: string;
  status: PackageStatus;
  expiresAt: number;
  closedAt: number | null;
  createdAt: number;
  actorRole: ActorRole;
  recipientLink: string;
  files: FileDto[];
}

export interface CreatePackageResponse {
  package: PackageSummaryDto;
}

export interface AuthRequestResponse {
  sent: boolean;
  devCode?: string;
}

export interface UploadStartResponse {
  uploadSessionId: string;
  fileId: string;
  mode: "single" | "multipart";
  chunkSize: number;
  totalParts: number;
}

export type UrlImportStatus =
  | "queued"
  | "importing"
  | "completed"
  | "failed"
  | "aborted"
  | "expired";

export interface UrlImportDto {
  id: string;
  fileId: string;
  packageId: string;
  displayName: string;
  sourceHost: string;
  mimeType: string;
  sizeBytes: number;
  importedBytes: number;
  completedParts: number;
  totalParts: number;
  status: UrlImportStatus;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface UrlImportStartResponse {
  import: UrlImportDto;
}

export interface UrlImportsResponse {
  imports: UrlImportDto[];
}

export interface UploadCompleteRequest {
  recipientToken?: string;
}

export interface RecipientViewResponse {
  package: PackageDetailDto;
}

export interface OwnerPackageResponse {
  package: PackageDetailDto;
}

export interface SessionResponse {
  session: SessionPayload;
}

export interface PackagesListResponse {
  packages: PackageSummaryDto[];
}

export interface InboxFileDto {
  file: FileDto;
  package: PackageSummaryDto;
}

export interface InboxResponse {
  files: InboxFileDto[];
}

export interface ActivityEventDto {
  id: string;
  packageId: string;
  packageTitle: string;
  actorRole: ActorRole | null;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface ActivityResponse {
  events: ActivityEventDto[];
}

export interface FileShareLinkResponse {
  url: string;
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
}
