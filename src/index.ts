import { PhotonImage, SamplingFilter, draw_text, resize } from "@cf-wasm/photon/workerd";
import { Resvg, initResvg } from "@cf-wasm/resvg/workerd";
import { BlobReader, BlobWriter, TextWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import { deleteCookie, setCookie } from "hono/cookie";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Resend } from "resend";
import { z } from "zod";
import * as dbSchema from "./db/schema";
import {
  AUTH_CODE_TTL_MS,
  AUTH_COOKIE,
  IMAGE_PREVIEW_MAX_SOURCE_BYTES,
  OWNER_SESSION_TTL_MS,
  PART_SIZE_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  TEXT_PREVIEW_BYTES,
  URL_IMPORT_PART_SIZE_BYTES,
  ZIP_MAX_ENTRIES,
  ZIP_MAX_IMAGE_PREVIEW_SOURCE_BYTES,
  ZIP_MAX_PREVIEW_UNCOMPRESSED_BYTES,
  ZIP_MAX_PREVIEWABLE_ENTRIES,
  ZIP_MAX_SOURCE_BYTES,
  ZIP_MAX_TEXT_PREVIEW_SOURCE_BYTES,
} from "./lib/constants";
import type {
  ActorRole,
  ActivityResponse,
  ArchiveEntryDto,
  FileDto,
  FileShareLinkResponse,
  InboxResponse,
  ImagePreviewDto,
  OwnerPackageResponse,
  PackageDetailDto,
  PackageSummaryDto,
  PreviewStatus,
  RecipientViewResponse,
  SessionPayload,
  TextPreviewDto,
  UrlImportDto,
  UrlImportsResponse,
  UrlImportStartResponse,
  UploadStartResponse,
} from "./lib/shared";
import { createFileShareToken, verifyFileShareToken } from "./lib/share-links";
import {
  expectedLegacyPartSize,
  validateCompletedParts,
} from "./lib/uploads";
import {
  buildArchivePreviewKey,
  buildObjectKey,
  buildPreviewKey,
  buildRecipientLink,
  fileExtension,
  hmacHex,
  inferMimeType,
  isBinaryLike,
  isImageMimeType,
  isLikelyTextMimeType,
  isValidUploadType,
  isZipFile,
  now,
  parseJson,
  randomCode,
  randomId,
  randomToken,
  safeObjectName,
  sha256Hex,
  sniffSignature,
} from "./lib/utils";

type Database = ReturnType<typeof createDb>;
type PackageRow = typeof dbSchema.packages.$inferSelect;
type FileRow = typeof dbSchema.files.$inferSelect;
type ArchiveEntryRow = typeof dbSchema.archiveEntries.$inferSelect;
type UploadSessionRow = typeof dbSchema.uploadSessions.$inferSelect;
type UrlImportSessionRow = typeof dbSchema.urlImportSessions.$inferSelect;

const authRequestSchema = z.object({
  email: z.string().email().optional(),
});

const authVerifySchema = z.object({
  email: z.string().email().optional(),
  code: z.string().min(6).max(6),
});

const createPackageSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

const uploadStartSchema = z.object({
  fileName: z.string().min(1).max(255),
  sizeBytes: z.number().int().positive(),
  mimeType: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(1).max(255).optional()
  ),
  recipientToken: z.string().optional(),
});

const uploadCompleteSchema = z.object({
  recipientToken: z.string().optional(),
});

const importUrlSchema = z.object({
  url: z.string().url().max(8192),
  fileName: z.string().trim().min(1).max(255).optional(),
  mimeType: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(1).max(255).optional()
  ),
});

const app = new Hono<{ Bindings: Env }>();

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json({ error: error.message }, error.status);
  }
  if (error instanceof z.ZodError) {
    return c.json({ error: "Invalid request payload", details: error.issues }, 400);
  }
  console.error("unhandled error", {
    name: error instanceof Error ? error.name : undefined,
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
    cause: error instanceof Error ? error.cause : undefined,
  });
  return c.json({ error: "Internal server error" }, 500);
});

function createDb(env: Env) {
  return drizzle(env.DB, { schema: dbSchema });
}

function json<T>(payload: T, init?: ResponseInit): Response {
  return Response.json(payload, init);
}

const GENERATED_PREVIEW_WIDTH = 480;
const GENERATED_PREVIEW_HEIGHT = 360;
const ARCHIVE_PREVIEW_WIDTH = 320;
const ARCHIVE_PREVIEW_HEIGHT = 240;

function scaledDimensions(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function resizeImageToWebp(
  sourceBytes: Uint8Array,
  maxWidth: number,
  maxHeight: number
): { bytes: Uint8Array; width: number; height: number } {
  const inputImage = PhotonImage.new_from_byteslice(sourceBytes);
  let outputImage: PhotonImage | null = null;
  try {
    const sourceWidth = inputImage.get_width();
    const sourceHeight = inputImage.get_height();
    const { width, height } = scaledDimensions(sourceWidth, sourceHeight, maxWidth, maxHeight);
    outputImage =
      width === sourceWidth && height === sourceHeight
        ? inputImage
        : resize(inputImage, width, height, SamplingFilter.Lanczos3);
    const webpBytes = outputImage.get_bytes_webp();
    const normalizedBytes = new Uint8Array(webpBytes.byteLength);
    normalizedBytes.set(webpBytes);
    return { bytes: normalizedBytes, width, height };
  } finally {
    if (outputImage && outputImage !== inputImage) {
      outputImage.free();
    }
    inputImage.free();
  }
}

function wrapPreviewText(value: string, maxLines: number, lineLength: number): string[] {
  const normalized = value.replace(/\r\n/g, "\n").replace(/\t/g, "    ").trim();
  if (!normalized) {
    return [];
  }
  const lines: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line) {
      lines.push("");
      if (lines.length >= maxLines) {
        break;
      }
      continue;
    }
    let cursor = 0;
    while (cursor < line.length && lines.length < maxLines) {
      lines.push(line.slice(cursor, cursor + lineLength));
      cursor += lineLength;
    }
    if (lines.length >= maxLines) {
      break;
    }
  }
  return lines.slice(0, maxLines);
}

function buildPlainTextPreviewSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${GENERATED_PREVIEW_WIDTH}" height="${GENERATED_PREVIEW_HEIGHT}" viewBox="0 0 ${GENERATED_PREVIEW_WIDTH} ${GENERATED_PREVIEW_HEIGHT}">
  <rect width="100%" height="100%" fill="#050505" />
</svg>`;
}

function buildSimplePreviewSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${GENERATED_PREVIEW_WIDTH}" height="${GENERATED_PREVIEW_HEIGHT}" viewBox="0 0 ${GENERATED_PREVIEW_WIDTH} ${GENERATED_PREVIEW_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0%" x2="100%" y1="0%" y2="100%">
      <stop offset="0%" stop-color="#0c1110" />
      <stop offset="100%" stop-color="#171d1c" />
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)" />
  <rect x="18" y="18" width="444" height="324" rx="20" fill="none" stroke="rgba(255,255,255,0.08)" />
</svg>`;
}

function drawPreviewLines(
  image: PhotonImage,
  lines: string[],
  options?: { x?: number; y?: number; lineHeight?: number; fontSize?: number }
) {
  const x = options?.x ?? 26;
  const y = options?.y ?? 34;
  const lineHeight = options?.lineHeight ?? 22;
  const fontSize = options?.fontSize ?? 14;
  for (const [index, line] of lines.entries()) {
    draw_text(image, line || " ", x, y + index * lineHeight, fontSize);
  }
}

async function putGeneratedPreview(
  env: Env,
  file: FileRow,
  svg: string,
  text: {
    lines: string[];
    x?: number;
    y?: number;
    lineHeight?: number;
    fontSize?: number;
  },
  options?: { status?: FileDto["status"]; previewStatus?: PreviewStatus; errorCode?: string }
) {
  await initResvg.ensure();
  const renderedSvg = await Resvg.async(svg);
  const pngBytes = renderedSvg.render().asPng();
  const normalizedPngBytes = new Uint8Array(pngBytes.byteLength);
  normalizedPngBytes.set(pngBytes);
  let previewKey = buildPreviewKey(file.packageId, file.id, "webp");
  let contentType = "image/webp";
  let width = GENERATED_PREVIEW_WIDTH;
  let height = GENERATED_PREVIEW_HEIGHT;
  try {
    const photonImage = PhotonImage.new_from_byteslice(normalizedPngBytes);
    try {
      drawPreviewLines(photonImage, text.lines, text);
      width = photonImage.get_width();
      height = photonImage.get_height();
      const webpBytes = photonImage.get_bytes_webp();
      const normalizedWebpBytes = new Uint8Array(webpBytes.byteLength);
      normalizedWebpBytes.set(webpBytes);
      await env.FILES_BUCKET.put(previewKey, normalizedWebpBytes.buffer as ArrayBuffer, {
        httpMetadata: { contentType },
      });
    } finally {
      photonImage.free();
    }
  } catch (error) {
    console.warn("generated preview webp fallback", { fileId: file.id, error });
    previewKey = buildPreviewKey(file.packageId, file.id, "png");
    contentType = "image/png";
    width = GENERATED_PREVIEW_WIDTH;
    height = GENERATED_PREVIEW_HEIGHT;
    await env.FILES_BUCKET.put(previewKey, normalizedPngBytes.buffer as ArrayBuffer, {
      httpMetadata: { contentType },
    });
  }
  await env.DB.prepare(
    "UPDATE files SET status = ?, preview_status = ?, preview_kind = 'image', preview_key = ?, preview_meta_json = ?, updated_at = ? WHERE id = ?"
  )
    .bind(
      options?.status ?? "ready",
      options?.previewStatus ?? "ready",
      previewKey,
      JSON.stringify({
        width,
        height,
        contentType,
        errorCode:
          options?.errorCode ??
          (options?.previewStatus === "failed" ? "preview_unavailable" : undefined),
      } satisfies ImagePreviewDto),
      now(),
      file.id
    )
    .run();
}

function appEnv(env: Env) {
  return {
    appEnv: env.APP_ENV ?? "development",
    ownerEmail: env.OWNER_EMAIL,
    resendFromEmail: env.RESEND_FROM_EMAIL,
    baseUrl: (env.PUBLIC_BASE_URL || "http://localhost:8787").replace(/\/$/, ""),
    tokenSigningSecret: env.TOKEN_SIGNING_SECRET,
    packageExpiryDays: Number(env.PACKAGE_EXPIRY_DAYS || "7"),
    maxPackageBytes: Number(env.MAX_PACKAGE_BYTES || "53687091200"),
    maxFileBytes: Number(env.MAX_FILE_BYTES || "5368709120"),
  };
}

async function buildRecipientToken(
  env: Env,
  packageId: string,
  version: number,
  salt: string
) {
  const payload = `${packageId}.${version}.${salt}`;
  const signature = (await hmacHex(appEnv(env).tokenSigningSecret, payload)).slice(0, 32);
  return `${packageId}.${version}.${salt}.${signature}`;
}

async function verifyRecipientToken(env: Env, token: string) {
  const parts = token.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const [packageId, versionText, salt, signature] = parts;
  const version = Number(versionText);
  if (!packageId || !Number.isInteger(version) || !salt || !signature) {
    return null;
  }
  const expected = await buildRecipientToken(env, packageId, version, salt);
  if (expected !== token) {
    return null;
  }
  const tokenHash = await sha256Hex(token);
  const database = createDb(env);
  const [pkg] = await database
    .select()
    .from(dbSchema.packages)
    .where(eq(dbSchema.packages.id, packageId))
    .limit(1);
  if (!pkg || pkg.recipientTokenHash !== tokenHash) {
    return null;
  }
  return pkg;
}

async function buildRecipientLinkForPackage(env: Env, pkg: PackageRow, baseUrl?: string) {
  const token = await buildRecipientToken(
    env,
    pkg.id,
    pkg.recipientLinkVersion,
    pkg.recipientLinkSalt
  );
  return buildRecipientLink(baseUrl ?? appEnv(env).baseUrl, token);
}

async function requestRateLimit(
  limiter: RateLimit | undefined,
  key: string
): Promise<void> {
  if (!limiter) {
    return;
  }
  const result = await limiter.limit({ key });
  if (!result.success) {
    throw new HTTPException(429, { message: "Rate limit exceeded" });
  }
}

async function readJson<T>(request: Request, schema: z.ZodSchema<T>): Promise<T> {
  const payload = await request.json();
  return schema.parse(payload);
}

function timingSafeStringEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let result = 0;
  for (let index = 0; index < left.length; index += 1) {
    result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return result === 0;
}

function requireCliApiRequest(env: Env, request: Request): void {
  if (!env.CLI_API_TOKEN) {
    throw new HTTPException(503, { message: "CLI API is not configured" });
  }
  const header = request.headers.get("authorization") ?? "";
  const [scheme, token] = header.split(/\s+/, 2);
  if (scheme !== "Bearer" || !token || !timingSafeStringEqual(token, env.CLI_API_TOKEN)) {
    throw new HTTPException(401, { message: "CLI API token required" });
  }
}

function getIp(request: Request): string {
  return request.headers.get("cf-connecting-ip") || "0.0.0.0";
}

function getCookieValue(request: Request, key: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) {
    return null;
  }
  const pair = header
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${key}=`));
  return pair ? decodeURIComponent(pair.slice(key.length + 1)) : null;
}

async function getOwnerSession(env: Env, request: Request) {
  const token = getCookieValue(request, AUTH_COOKIE);
  if (!token) {
    return null;
  }
  const database = createDb(env);
  const tokenHash = await sha256Hex(token);
  const current = now();
  const [session] = await database
    .select()
    .from(dbSchema.ownerSessions)
    .where(
      and(
        eq(dbSchema.ownerSessions.sessionTokenHash, tokenHash),
        sql`${dbSchema.ownerSessions.expiresAt} > ${current}`
      )
    )
    .limit(1);
  if (!session) {
    return null;
  }
  const [owner] = await database
    .select()
    .from(dbSchema.owners)
    .where(eq(dbSchema.owners.id, session.ownerId))
    .limit(1);
  if (!owner) {
    return null;
  }
  return owner;
}

async function requireOwner(env: Env, request: Request) {
  const owner = await getOwnerSession(env, request);
  if (!owner) {
    throw new HTTPException(401, { message: "Owner authentication required" });
  }
  return owner;
}

async function markPackageExpired(env: Env, pkg: PackageRow) {
  if (pkg.status !== "open" || pkg.expiresAt > now()) {
    return pkg;
  }
  const current = now();
  await env.DB.prepare(
    "UPDATE packages SET status = 'expired', updated_at = ? WHERE id = ?"
  )
    .bind(current, pkg.id)
    .run();
  await insertPackageEvent(env, pkg.id, null, "package.expired", {});
  return { ...pkg, status: "expired", updatedAt: current };
}

async function getPackageById(env: Env, packageId: string) {
  const database = createDb(env);
  const [pkg] = await database
    .select()
    .from(dbSchema.packages)
    .where(eq(dbSchema.packages.id, packageId))
    .limit(1);
  return pkg ? markPackageExpired(env, pkg) : null;
}

async function resolvePackageAccess(
  env: Env,
  request: Request,
  packageId: string,
  recipientToken?: string | null
): Promise<{ pkg: PackageRow; actorRole: ActorRole; ownerEmail?: string }> {
  const pkg = await getPackageById(env, packageId);
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const owner = await getOwnerSession(env, request);
  if (owner) {
    return { pkg, actorRole: "owner", ownerEmail: owner.email };
  }
  if (!recipientToken) {
    throw new HTTPException(401, { message: "Recipient link required" });
  }
  const recipientPackage = await verifyRecipientToken(env, recipientToken);
  if (!recipientPackage || recipientPackage.id !== packageId) {
    throw new HTTPException(401, { message: "Invalid recipient link" });
  }
  if (pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  return { pkg, actorRole: "recipient" };
}

async function resolveWritablePackageAccess(
  env: Env,
  request: Request,
  packageId: string,
  recipientToken?: string | null
) {
  const access = await resolvePackageAccess(env, request, packageId, recipientToken);
  if (access.pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  if (access.pkg.status !== "open") {
    throw new HTTPException(409, { message: "Package is read-only" });
  }
  return access;
}

function parseRecipientToken(request: Request): string | null {
  const url = new URL(request.url);
  return url.searchParams.get("recipientToken");
}

async function insertPackageEvent(
  env: Env,
  packageId: string,
  actorRole: ActorRole | null,
  eventType: string,
  payload: unknown
) {
  const database = createDb(env);
  await database.insert(dbSchema.packageEvents).values({
    id: randomId("evt"),
    packageId,
    actorRole,
    eventType,
    payloadJson: JSON.stringify(payload ?? {}),
    createdAt: now(),
  });
}

async function upsertOwnerByEmail(env: Env, email: string) {
  const database = createDb(env);
  const [existing] = await database
    .select()
    .from(dbSchema.owners)
    .where(eq(dbSchema.owners.email, email))
    .limit(1);
  if (existing) {
    return existing;
  }
  const owner = {
    id: randomId("owner"),
    email,
    createdAt: now(),
    updatedAt: now(),
  };
  await database.insert(dbSchema.owners).values(owner);
  return owner;
}

async function sendAuthEmail(env: Env, email: string, code: string) {
  if (!env.RESEND_API_KEY) {
    return { devCode: String(appEnv(env).appEnv) !== "production" ? code : undefined };
  }
  const resend = new Resend(env.RESEND_API_KEY);
  const { data, error } = await resend.emails.send({
    from: appEnv(env).resendFromEmail,
    to: email,
    subject: "Your JTransfer sign-in code",
    text: `Your JTransfer sign-in code is ${code}. It expires in 15 minutes.`,
    html: `<p>Your JTransfer sign-in code is <strong>${code}</strong>.</p><p>It expires in 15 minutes.</p>`,
  });
  if (error || !data) {
    console.error("auth email delivery failed", {
      email,
      from: appEnv(env).resendFromEmail,
      error,
    });
    throw new HTTPException(502, { message: "Failed to send sign-in email" });
  }
  return {};
}

async function buildSessionResponse(env: Env, request: Request): Promise<SessionPayload> {
  const owner = await getOwnerSession(env, request);
  return owner ? { authenticated: true, email: owner.email } : { authenticated: false };
}

async function mapPackageSummary(
  env: Env,
  pkg: PackageRow,
  baseUrl?: string
): Promise<PackageSummaryDto> {
  return {
    id: pkg.id,
    title: pkg.title,
    status: pkg.status as PackageSummaryDto["status"],
    expiresAt: pkg.expiresAt,
    closedAt: pkg.closedAt ?? null,
    createdAt: pkg.createdAt,
    storageBytes: pkg.storageBytes,
    topLevelFileCount: pkg.topLevelFileCount,
    recipientLink: await buildRecipientLinkForPackage(env, pkg, baseUrl),
  };
}

function mapTextPreview(value: string | null): TextPreviewDto | null {
  const parsed = parseJson<TextPreviewDto | null>(value, null);
  return parsed;
}

function mapImagePreview(value: string | null): ImagePreviewDto | null {
  const parsed = parseJson<ImagePreviewDto | null>(value, null);
  return parsed;
}

async function mapArchiveEntries(
  env: Env,
  entries: ArchiveEntryRow[],
  pkg: PackageRow,
  parentFileId: string,
  recipientToken?: string | null
): Promise<ArchiveEntryDto[]> {
  return entries.map((entry) => ({
    id: entry.id,
    entryPath: entry.entryPath,
    mimeType: entry.mimeType,
    extension: entry.extension,
    compressedSize: entry.compressedSize,
    uncompressedSize: entry.uncompressedSize,
    isDir: entry.isDir,
    isEncrypted: entry.isEncrypted,
    previewStatus: entry.previewStatus as ArchiveEntryDto["previewStatus"],
    previewKind: entry.previewKind as ArchiveEntryDto["previewKind"],
    previewUrl:
      entry.previewKey && entry.previewKind === "image"
        ? buildArchiveEntryPreviewUrl(entry.id, recipientToken)
        : null,
    textPreview: entry.previewKind === "text" ? mapTextPreview(entry.previewMetaJson) : null,
    errorCode: entry.errorCode ?? null,
  }));
}

function buildFileDownloadUrl(fileId: string, recipientToken?: string | null) {
  const url = new URL(`https://internal/api/files/${fileId}/download`);
  if (recipientToken) {
    url.searchParams.set("recipientToken", recipientToken);
  }
  return `${url.pathname}${url.search}`;
}

function buildFilePreviewUrl(fileId: string, recipientToken?: string | null) {
  const url = new URL(`https://internal/api/files/${fileId}/preview`);
  if (recipientToken) {
    url.searchParams.set("recipientToken", recipientToken);
  }
  return `${url.pathname}${url.search}`;
}

function buildArchiveEntryPreviewUrl(entryId: string, recipientToken?: string | null) {
  const url = new URL(`https://internal/api/archive-files/${entryId}/preview`);
  if (recipientToken) {
    url.searchParams.set("recipientToken", recipientToken);
  }
  return `${url.pathname}${url.search}`;
}

function previewContentType(previewKey?: string | null, storedContentType?: string | null) {
  if (storedContentType) {
    return storedContentType;
  }
  if (previewKey?.endsWith(".png")) {
    return "image/png";
  }
  return "image/webp";
}

async function mapPackageDetail(
  env: Env,
  pkg: PackageRow,
  actorRole: ActorRole,
  recipientToken?: string | null,
  baseUrl?: string
): Promise<PackageDetailDto> {
  const database = createDb(env);
  const topFiles = await database
    .select()
    .from(dbSchema.files)
    .where(and(eq(dbSchema.files.packageId, pkg.id), isNull(dbSchema.files.deletedAt)))
    .orderBy(desc(dbSchema.files.createdAt));
  const archiveRows = topFiles.length
    ? await database
        .select()
        .from(dbSchema.archiveEntries)
        .where(inArray(dbSchema.archiveEntries.parentFileId, topFiles.map((file) => file.id)))
        .orderBy(dbSchema.archiveEntries.sortIndex)
    : [];
  const archiveByParent = new Map<string, ArchiveEntryRow[]>();
  for (const entry of archiveRows) {
    const list = archiveByParent.get(entry.parentFileId) ?? [];
    list.push(entry);
    archiveByParent.set(entry.parentFileId, list);
  }

  const files: FileDto[] = [];
  for (const file of topFiles) {
    const archiveEntries = await mapArchiveEntries(
      env,
      archiveByParent.get(file.id) ?? [],
      pkg,
      file.id,
      recipientToken
    );
    files.push({
      id: file.id,
      actorRole: file.actorRole as ActorRole,
      displayName: file.displayName,
      mimeType: file.mimeType,
      extension: file.extension,
      sizeBytes: file.sizeBytes,
      fileKind: file.fileKind as FileDto["fileKind"],
      status: file.status as FileDto["status"],
      previewStatus: file.previewStatus as FileDto["previewStatus"],
      previewKind: file.previewKind as FileDto["previewKind"],
      downloadUrl: buildFileDownloadUrl(file.id, recipientToken),
      shareUrl: null,
      previewUrl:
        file.previewKey && file.previewKind === "image"
          ? buildFilePreviewUrl(file.id, recipientToken)
          : null,
      textPreview: file.previewKind === "text" ? mapTextPreview(file.previewMetaJson) : null,
      archiveEntries,
      createdAt: file.createdAt,
    });
  }

  return {
    id: pkg.id,
    title: pkg.title,
    status: pkg.status as PackageDetailDto["status"],
    expiresAt: pkg.expiresAt,
    closedAt: pkg.closedAt ?? null,
    createdAt: pkg.createdAt,
    actorRole,
    recipientLink: await buildRecipientLinkForPackage(env, pkg, baseUrl),
    files,
  };
}

async function createRecipientTokenState(env: Env, packageId: string, version = 1) {
  const salt = randomToken(12);
  const token = await buildRecipientToken(env, packageId, version, salt);
  const tokenHash = await sha256Hex(token);
  return { salt, token, tokenHash, version };
}

async function queuePreview(
  env: Env,
  fileId: string,
  executionCtx?: { waitUntil(promise: Promise<unknown>): void }
) {
  if (env.PREVIEW_QUEUE) {
    await env.PREVIEW_QUEUE.send({ fileId });
    return;
  }
  const promise = processPreviewJob(env, fileId);
  if (executionCtx) {
    executionCtx.waitUntil(promise);
  } else {
    await promise;
  }
}

async function processImagePreview(env: Env, file: FileRow, object: R2ObjectBody) {
  if (!object.body) {
    throw new Error("Missing file body");
  }
  if (object.size > IMAGE_PREVIEW_MAX_SOURCE_BYTES) {
    await processGenericPreview(env, file, {
      subtitle: "Image file",
      bodyLines: wrapPreviewText("Preview unavailable: source image is too large.", 6, 56),
      accent: "amber",
      status: "ready",
      previewStatus: "failed",
      errorCode: "source_too_large",
    });
    return;
  }
  const sourceBytes = new Uint8Array(await object.arrayBuffer());
  const transformed = resizeImageToWebp(
    sourceBytes,
    GENERATED_PREVIEW_WIDTH,
    GENERATED_PREVIEW_HEIGHT
  );
  const previewKey = buildPreviewKey(file.packageId, file.id);
  await env.FILES_BUCKET.put(previewKey, transformed.bytes.buffer as ArrayBuffer, {
    httpMetadata: { contentType: "image/webp" },
  });
  await env.DB.prepare(
    "UPDATE files SET status = 'ready', preview_status = 'ready', preview_kind = 'image', preview_key = ?, preview_meta_json = ?, updated_at = ? WHERE id = ?"
  )
    .bind(
      previewKey,
      JSON.stringify({
        width: transformed.width,
        height: transformed.height,
        contentType: "image/webp",
      } satisfies ImagePreviewDto),
      now(),
      file.id
    )
    .run();
}

async function processTextPreview(env: Env, file: FileRow) {
  const object = await env.FILES_BUCKET.get(file.objectKey, {
    range: { offset: 0, length: TEXT_PREVIEW_BYTES },
  });
  if (!object) {
    throw new Error("Missing text object");
  }
  const buffer = new Uint8Array(await object.arrayBuffer());
  if (isBinaryLike(buffer)) {
    await putGeneratedPreview(
      env,
      file,
      buildSimplePreviewSvg(),
      {
        lines: wrapPreviewText(file.displayName, 2, 28),
        x: 26,
        y: 46,
        lineHeight: 26,
        fontSize: 18,
      }
    );
    return;
  }
  const snippet = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  await putGeneratedPreview(env, file, buildPlainTextPreviewSvg(), {
    lines: wrapPreviewText(snippet.slice(0, 2400), 14, 44),
    x: 18,
    y: 24,
    lineHeight: 22,
    fontSize: 14,
  });
}

async function processGenericPreview(
  env: Env,
  file: FileRow,
  options?: {
    subtitle?: string;
    bodyLines?: string[];
    accent?: "green" | "amber" | "slate";
    status?: FileDto["status"];
    previewStatus?: PreviewStatus;
    errorCode?: string;
  }
) {
  await putGeneratedPreview(
    env,
    file,
    buildSimplePreviewSvg(),
    {
      lines: [
        ...wrapPreviewText(file.displayName, 2, 28),
        "",
        ...(options?.bodyLines?.slice(0, 6) ?? wrapPreviewText(options?.subtitle ?? file.mimeType, 6, 40)),
      ],
      x: 26,
      y: 46,
      lineHeight: 22,
      fontSize: 14,
    },
    {
      status: options?.status,
      previewStatus: options?.previewStatus,
      errorCode: options?.errorCode,
    }
  );
}

async function clearArchiveEntries(env: Env, parentFileId: string) {
  const database = createDb(env);
  const entries = await database
    .select()
    .from(dbSchema.archiveEntries)
    .where(eq(dbSchema.archiveEntries.parentFileId, parentFileId));
  const keysToDelete = entries
    .map((entry) => entry.previewKey)
    .filter((value): value is string => Boolean(value));
  if (keysToDelete.length) {
    await env.FILES_BUCKET.delete(keysToDelete);
  }
  await env.DB.prepare("DELETE FROM archive_entries WHERE parent_file_id = ?").bind(parentFileId).run();
}

function withUploadSignatureValidation(
  body: ReadableStream<Uint8Array>,
  file: FileRow,
  shouldValidate: boolean
) {
  if (!shouldValidate) {
    return body;
  }
  let prefix = new Uint8Array(0);
  let validated = false;
  function validate() {
    if (validated) {
      return;
    }
    validated = true;
    const signature = sniffSignature(prefix);
    if (!isValidUploadType(file.displayName, file.mimeType, signature)) {
      throw new Error("Unsupported or mismatched file type");
    }
  }
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (!validated && prefix.byteLength < 12) {
          const next = new Uint8Array(Math.min(12, prefix.byteLength + chunk.byteLength));
          next.set(prefix);
          next.set(chunk.slice(0, next.byteLength - prefix.byteLength), prefix.byteLength);
          prefix = next;
          if (prefix.byteLength >= 12) {
            validate();
          }
        }
        controller.enqueue(chunk);
      },
      flush() {
        validate();
      },
    })
  );
}

async function validateBlobUploadSignature(body: Blob, file: FileRow) {
  const signature = sniffSignature(new Uint8Array(await body.slice(0, 12).arrayBuffer()));
  if (!isValidUploadType(file.displayName, file.mimeType, signature)) {
    throw new Error("Unsupported or mismatched file type");
  }
}

async function readUploadPartBytes(
  request: Request,
  file: FileRow,
  shouldValidate: boolean
): Promise<ArrayBuffer> {
  const buffer = await request.arrayBuffer();
  if (shouldValidate) {
    const signature = sniffSignature(new Uint8Array(buffer.slice(0, 12)));
    if (!isValidUploadType(file.displayName, file.mimeType, signature)) {
      throw new Error("Unsupported or mismatched file type");
    }
  }
  return buffer;
}

async function processZipPreview(env: Env, file: FileRow, object: R2ObjectBody) {
  if (object.size > ZIP_MAX_SOURCE_BYTES) {
    await processGenericPreview(env, file, {
      subtitle: "ZIP archive",
      bodyLines: wrapPreviewText("Preview unavailable: archive is too large for safe inspection.", 6, 56),
      accent: "amber",
      status: "ready",
      previewStatus: "failed",
      errorCode: "source_too_large",
    });
    return;
  }
  await clearArchiveEntries(env, file.id);
  const blob = new Blob([await object.arrayBuffer()], { type: "application/zip" });
  const reader = new ZipReader(new BlobReader(blob));
  const entries = await reader.getEntries();
  if (entries.length > ZIP_MAX_ENTRIES) {
    await reader.close();
    await processGenericPreview(env, file, {
      subtitle: "ZIP archive",
      bodyLines: wrapPreviewText("Preview failed: archive contains too many entries.", 6, 56),
      accent: "amber",
      status: "ready",
      previewStatus: "failed",
      errorCode: "too_many_entries",
    });
    return;
  }
  if (entries.some((entry) => entry.encrypted)) {
    await reader.close();
    await processGenericPreview(env, file, {
      subtitle: "ZIP archive",
      bodyLines: wrapPreviewText("Preview failed: encrypted archives are not supported.", 6, 56),
      accent: "amber",
      status: "ready",
      previewStatus: "failed",
      errorCode: "encrypted_archive",
    });
    return;
  }

  let previewable = 0;
  let processedBytes = 0;
  const database = createDb(env);
  for (const [index, entry] of entries.entries()) {
    const archiveEntryId = randomId("arch");
    const extension = fileExtension(entry.filename);
    const mimeType = inferMimeType(entry.filename);
    let previewKind: "none" | "image" | "text" = "none";
    let previewStatus: "none" | "ready" | "failed" = "none";
    let previewKey: string | null = null;
    let previewMetaJson: string | null = null;
    let errorCode: string | null = null;

    const eligibleImage =
      !entry.directory &&
      isImageMimeType(mimeType, extension) &&
      entry.uncompressedSize <= ZIP_MAX_IMAGE_PREVIEW_SOURCE_BYTES;
    const eligibleText =
      !entry.directory &&
      !isZipFile(mimeType, extension) &&
      isLikelyTextMimeType(mimeType, extension) &&
      entry.uncompressedSize <= ZIP_MAX_TEXT_PREVIEW_SOURCE_BYTES;

    if (!entry.directory && previewable < ZIP_MAX_PREVIEWABLE_ENTRIES) {
      if (
        (eligibleImage || eligibleText) &&
        processedBytes + entry.uncompressedSize <= ZIP_MAX_PREVIEW_UNCOMPRESSED_BYTES
      ) {
        try {
          if (eligibleImage) {
            const data = await entry.getData(new BlobWriter());
            const previewObjectKey = buildArchivePreviewKey(file.packageId, file.id, archiveEntryId);
            const transformed = resizeImageToWebp(
              new Uint8Array(await data.arrayBuffer()),
              ARCHIVE_PREVIEW_WIDTH,
              ARCHIVE_PREVIEW_HEIGHT
            );
            await env.FILES_BUCKET.put(previewObjectKey, transformed.bytes.buffer as ArrayBuffer, {
              httpMetadata: { contentType: "image/webp" },
            });
            previewKind = "image";
            previewStatus = "ready";
            previewKey = previewObjectKey;
            previewMetaJson = JSON.stringify({
              width: transformed.width,
              height: transformed.height,
              contentType: "image/webp",
            } satisfies ImagePreviewDto);
          } else if (eligibleText) {
            const text = await entry.getData(new TextWriter());
            previewKind = "text";
            previewStatus = "ready";
            previewMetaJson = JSON.stringify({
              snippet: text.slice(0, 1200),
              truncated: text.length > 1200,
            } satisfies TextPreviewDto);
          }
          previewable += 1;
          processedBytes += entry.uncompressedSize;
        } catch {
          previewStatus = "failed";
          errorCode = "preview_failed";
        }
      }
    }

    await database.insert(dbSchema.archiveEntries).values({
      id: archiveEntryId,
      parentFileId: file.id,
      entryPath: entry.filename,
      mimeType,
      extension,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      isDir: entry.directory,
      isEncrypted: entry.encrypted,
      previewStatus,
      previewKind,
      previewKey,
      previewMetaJson,
      sortIndex: index,
      errorCode,
      createdAt: now(),
      updatedAt: now(),
    });
  }
  await reader.close();
  await processGenericPreview(env, file, {
    subtitle: `ZIP archive · ${entries.length} entries`,
    bodyLines: wrapPreviewText(
      entries
        .filter((entry) => !entry.directory)
        .slice(0, 8)
        .map((entry) => entry.filename)
        .join("\n"),
      8,
      56
    ),
    accent: "amber",
  });
}

async function processPreviewJob(env: Env, fileId: string) {
  const database = createDb(env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, fileId))
    .limit(1);
  if (!file || file.deletedAt) {
    return;
  }
  const object = await env.FILES_BUCKET.get(file.objectKey);
  if (!object) {
    await env.DB.prepare(
      "UPDATE files SET status = 'failed', preview_status = 'failed', updated_at = ? WHERE id = ?"
    )
      .bind(now(), file.id)
      .run();
    return;
  }
  try {
    if (isZipFile(file.mimeType, file.extension)) {
      await processZipPreview(env, file, object);
    } else if (isImageMimeType(file.mimeType, file.extension)) {
      await processImagePreview(env, file, object);
    } else if (isLikelyTextMimeType(file.mimeType, file.extension)) {
      await processTextPreview(env, file);
    } else {
      await processGenericPreview(env, file);
    }
  } catch (error) {
    console.error("preview failure", { fileId, error });
    await env.DB.prepare(
      "UPDATE files SET status = 'failed', preview_status = 'failed', updated_at = ? WHERE id = ?"
    )
      .bind(now(), file.id)
      .run();
  }
}

async function streamPackageZip(env: Env, pkg: PackageRow) {
  const database = createDb(env);
  const files = await database
    .select()
    .from(dbSchema.files)
    .where(and(eq(dbSchema.files.packageId, pkg.id), isNull(dbSchema.files.deletedAt)))
    .orderBy(dbSchema.files.createdAt);
  const zipStream = new TransformStream();
  void (async () => {
    const writer = new ZipWriter(zipStream.writable, { zip64: true, level: 0 });
    try {
      for (const file of files) {
        const object = await env.FILES_BUCKET.get(file.objectKey);
        if (!object?.body) {
          continue;
        }
        await writer.add(safeObjectName(file.displayName), object.body, {
          level: 0,
          zip64: file.sizeBytes > 0xffffffff,
        });
      }
      await writer.close(undefined, { zip64: true });
    } catch (error) {
      console.error("package zip stream failure", { packageId: pkg.id, error });
      await zipStream.writable.abort(error);
    }
  })();
  return new Response(zipStream.readable, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${safeObjectName(pkg.title)}.zip"`,
    },
  });
}

async function getUploadSession(env: Env, uploadSessionId: string) {
  const database = createDb(env);
  const [session] = await database
    .select()
    .from(dbSchema.uploadSessions)
    .where(eq(dbSchema.uploadSessions.id, uploadSessionId))
    .limit(1);
  return session;
}

async function resolveUploadSessionAccess(
  env: Env,
  request: Request,
  uploadSessionId: string,
  recipientToken?: string | null
) {
  const session = await getUploadSession(env, uploadSessionId);
  if (!session) {
    throw new HTTPException(404, { message: "Upload session not found" });
  }
  const access = await resolveWritablePackageAccess(env, request, session.packageId, recipientToken);
  if (access.actorRole !== session.actorRole) {
    throw new HTTPException(403, { message: "Upload session role mismatch" });
  }
  const database = createDb(env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, session.fileId))
    .limit(1);
  if (!file) {
    throw new HTTPException(404, { message: "File not found" });
  }
  return { session, file, access };
}

function fileNameFromContentDisposition(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const encodedMatch = value.match(/filename\*=[^']*''([^;]+)/i);
  if (encodedMatch?.[1]) {
    try {
      return decodeURIComponent(encodedMatch[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return encodedMatch[1].trim().replace(/^"|"$/g, "");
    }
  }
  const match = value.match(/filename="([^"]+)"|filename=([^;]+)/i);
  return (match?.[1] ?? match?.[2] ?? null)?.trim() ?? null;
}

function normalizeUploadFileName(value: string | null): string {
  const name = (value ?? "")
    .trim()
    .split(/[\\/]/)
    .filter(Boolean)
    .at(-1);
  if (!name || name.length > 255) {
    throw new HTTPException(400, { message: "A valid file name is required" });
  }
  return name;
}

type CliUploadBody = {
  fileName: string;
  mimeType?: string;
  sizeBytes: number;
  body: ReadableStream<Uint8Array> | Blob;
};

async function readCliUploadBody(request: Request): Promise<CliUploadBody> {
  const url = new URL(request.url);
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.toLowerCase().includes("multipart/form-data")) {
    const form = await request.formData();
    const value = form.get("file") ?? form.get("files");
    if (!(value instanceof File)) {
      throw new HTTPException(400, { message: "Multipart upload must include a file field" });
    }
    const requestedName = form.get("fileName");
    const fileName = normalizeUploadFileName(
      typeof requestedName === "string" && requestedName.trim() ? requestedName : value.name
    );
    if (value.size <= 0) {
      throw new HTTPException(400, { message: "File must not be empty" });
    }
    return {
      fileName,
      mimeType: value.type || undefined,
      sizeBytes: value.size,
      body: value,
    };
  }

  const body = request.body;
  if (!body) {
    throw new HTTPException(400, { message: "Upload body missing" });
  }
  const fileName = normalizeUploadFileName(
    url.searchParams.get("fileName") ??
      url.searchParams.get("filename") ??
      request.headers.get("x-file-name") ??
      fileNameFromContentDisposition(request.headers.get("content-disposition"))
  );
  const sizeBytes = Number(request.headers.get("content-length"));
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new HTTPException(400, { message: "Content-Length is required for raw uploads" });
  }
  return {
    fileName,
    mimeType: contentType || undefined,
    sizeBytes,
    body,
  };
}

async function createPublicFileLink(env: Env, file: Pick<FileRow, "id" | "packageId">, baseUrl: string) {
  const token = await createFileShareToken(appEnv(env).tokenSigningSecret, {
    fileId: file.id,
    packageId: file.packageId,
  });
  return `${baseUrl.replace(/\/$/, "")}/f/${token}`;
}

function fileNameFromUrlPath(value: URL): string | null {
  const decodedPath = decodeURIComponent(value.pathname);
  const name = decodedPath
    .split("/")
    .filter(Boolean)
    .at(-1)
    ?.trim();
  return name || null;
}

function fileNameFromB2ContentDisposition(value: URL): string | null {
  const raw = value.searchParams.get("b2ContentDisposition");
  if (!raw) {
    return null;
  }
  return fileNameFromContentDisposition(raw);
}

function parseContentLength(value: string | null): number | null {
  const size = Number(value);
  return Number.isInteger(size) && size > 0 ? size : null;
}

function parseTotalSizeFromContentRange(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const match = value.match(/\/(\d+)$/);
  return match ? parseContentLength(match[1]) : null;
}

function normalizeHeaderMimeType(value: string | null): string | undefined {
  const mimeType = value?.split(";")[0]?.trim();
  return mimeType || undefined;
}

type SourceMetadata = {
  url: URL;
  sourceHost: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  supportsRanges: boolean;
};

async function fetchSourceRangeProbe(sourceUrl: URL): Promise<{
  ok: boolean;
  status: number;
  sizeBytes: number | null;
  contentType?: string;
  contentDisposition?: string | null;
}> {
  const response = await fetch(sourceUrl.toString(), {
    headers: { range: "bytes=0-0" },
    redirect: "follow",
  });
  await response.body?.cancel().catch(() => undefined);
  return {
    ok: response.status === 206,
    status: response.status,
    sizeBytes:
      parseTotalSizeFromContentRange(response.headers.get("content-range")) ??
      parseContentLength(response.headers.get("content-length")),
    contentType: normalizeHeaderMimeType(response.headers.get("content-type")),
    contentDisposition: response.headers.get("content-disposition"),
  };
}

async function fetchSourceMetadata(input: {
  url: string;
  fileName?: string;
  mimeType?: string;
}): Promise<SourceMetadata> {
  const sourceUrl = new URL(input.url);
  if (sourceUrl.protocol !== "https:" && sourceUrl.protocol !== "http:") {
    throw new HTTPException(400, { message: "Source URL must be HTTP or HTTPS" });
  }
  if (sourceUrl.username || sourceUrl.password) {
    throw new HTTPException(400, { message: "Source URL must not contain embedded credentials" });
  }

  let sizeBytes: number | null = null;
  let contentType: string | undefined;
  let contentDisposition: string | null = null;
  let supportsRanges = false;

  const head = await fetch(sourceUrl.toString(), { method: "HEAD", redirect: "follow" }).catch(
    () => null
  );
  if (head && !head.ok) {
    throw new HTTPException(400, {
      message: `Source URL is not downloadable: HTTP ${head.status}`,
    });
  }
  if (head) {
    sizeBytes = parseContentLength(head.headers.get("content-length"));
    contentType = normalizeHeaderMimeType(head.headers.get("content-type"));
    contentDisposition = head.headers.get("content-disposition");
    supportsRanges = (head.headers.get("accept-ranges") ?? "").toLowerCase().includes("bytes");
  }

  if (!sizeBytes || !supportsRanges) {
    const probe = await fetchSourceRangeProbe(sourceUrl);
    if (probe.status < 200 || probe.status >= 300) {
      throw new HTTPException(400, {
        message: `Source URL is not downloadable: HTTP ${probe.status}`,
      });
    }
    sizeBytes = sizeBytes ?? probe.sizeBytes;
    contentType = contentType ?? probe.contentType;
    contentDisposition = contentDisposition ?? probe.contentDisposition ?? null;
    supportsRanges = supportsRanges || probe.ok;
  }

  if (!sizeBytes) {
    throw new HTTPException(400, {
      message: "Source URL must expose a Content-Length or Content-Range",
    });
  }

  const fileName = normalizeUploadFileName(
    input.fileName ??
      fileNameFromContentDisposition(contentDisposition) ??
      fileNameFromB2ContentDisposition(sourceUrl) ??
      fileNameFromUrlPath(sourceUrl) ??
      "imported-file"
  );
  const mimeType = inferMimeType(fileName, input.mimeType ?? contentType);
  return {
    url: sourceUrl,
    sourceHost: sourceUrl.hostname,
    fileName,
    mimeType,
    sizeBytes,
    supportsRanges,
  };
}

function mapUrlImport(row: UrlImportSessionRow): UrlImportDto {
  return {
    id: row.id,
    fileId: row.fileId,
    packageId: row.packageId,
    displayName: row.displayName,
    sourceHost: row.sourceHost,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    importedBytes: row.importedBytes,
    completedParts: row.completedParts,
    totalParts: row.totalParts,
    status: row.status as UrlImportDto["status"],
    errorMessage: row.errorMessage ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function queueUrlImport(
  env: Env,
  importSessionId: string,
  executionCtx?: { waitUntil(promise: Promise<unknown>): void }
) {
  if (env.IMPORT_QUEUE) {
    await env.IMPORT_QUEUE.send({ importSessionId });
    return;
  }
  const promise = processUrlImportJob(env, importSessionId);
  if (executionCtx) {
    executionCtx.waitUntil(promise);
  } else {
    await promise;
  }
}

async function createUrlImportSession(
  env: Env,
  pkg: PackageRow,
  actorRole: ActorRole,
  input: { url: string; fileName?: string; mimeType?: string },
  executionCtx?: { waitUntil(promise: Promise<unknown>): void }
): Promise<UrlImportSessionRow> {
  if (pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  if (pkg.status !== "open") {
    throw new HTTPException(409, { message: "Package is read-only" });
  }
  if (pkg.topLevelFileCount >= 1000) {
    throw new HTTPException(409, { message: "Package file limit reached" });
  }

  const source = await fetchSourceMetadata(input);
  if (source.sizeBytes > appEnv(env).maxFileBytes) {
    throw new HTTPException(413, { message: "File exceeds max size" });
  }
  if (pkg.storageBytes + source.sizeBytes > appEnv(env).maxPackageBytes) {
    throw new HTTPException(413, { message: "Package exceeds max size" });
  }
  if (source.sizeBytes > SINGLE_UPLOAD_MAX_BYTES && !source.supportsRanges) {
    throw new HTTPException(400, {
      message: "Large URL imports require HTTP byte-range support",
    });
  }

  const extension = fileExtension(source.fileName);
  const fileId = randomId("file");
  const objectKey = buildObjectKey(pkg.id, fileId, source.fileName);
  const partSizeBytes =
    source.sizeBytes <= SINGLE_UPLOAD_MAX_BYTES ? source.sizeBytes : URL_IMPORT_PART_SIZE_BYTES;
  const totalParts = Math.max(1, Math.ceil(source.sizeBytes / partSizeBytes));
  let r2UploadId: string | null = null;
  if (totalParts > 1) {
    const upload = await env.FILES_BUCKET.createMultipartUpload(objectKey, {
      httpMetadata: { contentType: source.mimeType },
    });
    r2UploadId = upload.uploadId;
  }

  const current = now();
  const file: FileRow = {
    id: fileId,
    packageId: pkg.id,
    actorRole,
    displayName: source.fileName,
    objectKey,
    mimeType: source.mimeType,
    extension,
    sizeBytes: source.sizeBytes,
    fileKind: isZipFile(source.mimeType, extension) ? "archive" : "file",
    status: "uploading",
    previewStatus: "none",
    previewKind: "none",
    previewKey: null,
    previewMetaJson: null,
    deletedAt: null,
    createdAt: current,
    updatedAt: current,
  };
  const importSession: UrlImportSessionRow = {
    id: randomId("imp"),
    fileId,
    packageId: pkg.id,
    actorRole,
    sourceUrl: source.url.toString(),
    sourceHost: source.sourceHost,
    displayName: source.fileName,
    objectKey,
    mimeType: source.mimeType,
    sizeBytes: source.sizeBytes,
    r2UploadId,
    partSizeBytes,
    totalParts,
    completedPartsJson: "[]",
    completedParts: 0,
    importedBytes: 0,
    nextPartNumber: 1,
    status: "queued",
    attempts: 0,
    errorCode: null,
    errorMessage: null,
    expiresAt: current + 24 * 60 * 60 * 1000,
    createdAt: current,
    updatedAt: current,
  };

  const database = createDb(env);
  await database.insert(dbSchema.files).values(file);
  await database.insert(dbSchema.urlImportSessions).values(importSession);
  await insertPackageEvent(env, pkg.id, actorRole, "file.import_queued", {
    fileId,
    fileName: source.fileName,
    sizeBytes: source.sizeBytes,
    sourceHost: source.sourceHost,
  });
  await queueUrlImport(env, importSession.id, executionCtx);
  return importSession;
}

async function getUrlImportSession(env: Env, importSessionId: string) {
  const database = createDb(env);
  const [importSession] = await database
    .select()
    .from(dbSchema.urlImportSessions)
    .where(eq(dbSchema.urlImportSessions.id, importSessionId))
    .limit(1);
  return importSession;
}

async function markUrlImportFailed(
  env: Env,
  importSession: UrlImportSessionRow,
  options: {
    status?: "failed" | "expired" | "aborted";
    errorCode: string;
    errorMessage: string;
    deleteFile?: boolean;
  }
) {
  if (importSession.r2UploadId) {
    const upload = env.FILES_BUCKET.resumeMultipartUpload(
      importSession.objectKey,
      importSession.r2UploadId
    );
    await upload.abort().catch((error) => {
      console.warn("url import multipart abort failed", {
        importSessionId: importSession.id,
        error,
      });
    });
  }
  await env.FILES_BUCKET.delete(importSession.objectKey).catch(() => undefined);
  await env.DB.prepare(
    "UPDATE url_import_sessions SET status = ?, error_code = ?, error_message = ?, updated_at = ? WHERE id = ?"
  )
    .bind(
      options.status ?? "failed",
      options.errorCode,
      options.errorMessage.slice(0, 1000),
      now(),
      importSession.id
    )
    .run();
  if (options.deleteFile ?? true) {
    await env.DB.prepare(
      "UPDATE files SET status = 'deleted', preview_status = 'failed', deleted_at = ?, updated_at = ? WHERE id = ?"
    )
      .bind(now(), now(), importSession.fileId)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE files SET status = 'failed', preview_status = 'failed', updated_at = ? WHERE id = ?"
    )
      .bind(now(), importSession.fileId)
      .run();
  }
}

async function recordUrlImportAttempt(env: Env, importSessionId: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  await env.DB.prepare(
    "UPDATE url_import_sessions SET attempts = attempts + 1, error_code = 'retryable_error', error_message = ?, updated_at = ? WHERE id = ?"
  )
    .bind(message.slice(0, 1000), now(), importSessionId)
    .run();
  const importSession = await getUrlImportSession(env, importSessionId);
  if (importSession && importSession.attempts >= 4) {
    await markUrlImportFailed(env, importSession, {
      errorCode: "too_many_failures",
      errorMessage: message,
    });
    return "failed" as const;
  }
  return "retry" as const;
}

async function assertImportedObjectSize(env: Env, importSession: UrlImportSessionRow) {
  const object = await env.FILES_BUCKET.head(importSession.objectKey);
  if (!object) {
    throw new Error("Imported object missing");
  }
  if (object.size !== importSession.sizeBytes) {
    throw new Error("Imported object size mismatch");
  }
}

async function fetchImportPartStream(importSession: UrlImportSessionRow, partNumber: number) {
  const offset = (partNumber - 1) * importSession.partSizeBytes;
  const end = Math.min(importSession.sizeBytes - 1, offset + importSession.partSizeBytes - 1);
  const response = await fetch(importSession.sourceUrl, {
    headers: { range: `bytes=${offset}-${end}` },
    redirect: "follow",
  });
  if (response.status !== 206 || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Source did not return requested byte range: HTTP ${response.status}`);
  }
  const expectedSize = end - offset + 1;
  const declaredSize =
    parseContentLength(response.headers.get("content-length")) ??
    (() => {
      const range = response.headers.get("content-range");
      const match = range?.match(/^bytes\s+(\d+)-(\d+)\//i);
      return match ? Number(match[2]) - Number(match[1]) + 1 : null;
    })();
  if (declaredSize !== null && declaredSize !== expectedSize) {
    await response.body.cancel().catch(() => undefined);
    throw new Error(`Imported part size mismatch: expected ${expectedSize}, got ${declaredSize}`);
  }
  return response.body;
}

async function processUrlImportJob(env: Env, importSessionId: string) {
  const database = createDb(env);
  const importSession = await getUrlImportSession(env, importSessionId);
  if (!importSession || !["queued", "importing"].includes(importSession.status)) {
    return;
  }
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, importSession.fileId))
    .limit(1);
  const pkg = await getPackageById(env, importSession.packageId);
  if (!file || file.deletedAt || !pkg || pkg.status === "deleted") {
    await markUrlImportFailed(env, importSession, {
      status: "aborted",
      errorCode: "missing_file_or_package",
      errorMessage: "File or package no longer exists",
    });
    return;
  }
  if (importSession.expiresAt <= now()) {
    await markUrlImportFailed(env, importSession, {
      status: "expired",
      errorCode: "expired",
      errorMessage: "URL import session expired",
    });
    return;
  }

  await env.DB.prepare(
    "UPDATE url_import_sessions SET status = 'importing', error_code = NULL, error_message = NULL, updated_at = ? WHERE id = ?"
  )
    .bind(now(), importSession.id)
    .run();

  if (!importSession.r2UploadId) {
    const response = await fetch(importSession.sourceUrl, { redirect: "follow" });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Source download failed: HTTP ${response.status}`);
    }
    const declaredSize = parseContentLength(response.headers.get("content-length"));
    if (declaredSize && declaredSize !== importSession.sizeBytes) {
      await response.body.cancel().catch(() => undefined);
      throw new Error("Source Content-Length changed");
    }
    const uploadBody = withUploadSignatureValidation(response.body, file, true);
    const stored = await env.FILES_BUCKET.put(importSession.objectKey, uploadBody, {
      httpMetadata: { contentType: importSession.mimeType },
    });
    if (stored.size !== importSession.sizeBytes) {
      await env.FILES_BUCKET.delete(importSession.objectKey).catch(() => undefined);
      throw new Error("Imported object size mismatch");
    }
    await env.DB.prepare(
      "UPDATE url_import_sessions SET status = 'completed', imported_bytes = ?, completed_parts = 1, next_part_number = 2, updated_at = ? WHERE id = ?"
    )
      .bind(importSession.sizeBytes, now(), importSession.id)
      .run();
    await markStoredFileUploaded(env, pkg, importSession.actorRole as ActorRole, file);
    return;
  }

  const partNumber = importSession.nextPartNumber;
  if (partNumber < 1 || partNumber > importSession.totalParts) {
    throw new Error("Invalid import part cursor");
  }
  const partStream = await fetchImportPartStream(importSession, partNumber);
  const uploadBody =
    partNumber === 1 ? withUploadSignatureValidation(partStream, file, true) : partStream;

  const upload = env.FILES_BUCKET.resumeMultipartUpload(
    importSession.objectKey,
    importSession.r2UploadId
  );
  const uploadedPart = await upload.uploadPart(partNumber, uploadBody);
  const completedParts = parseJson<Array<{ partNumber: number; etag: string }>>(
    importSession.completedPartsJson,
    []
  ).filter((part) => part.partNumber !== partNumber);
  completedParts.push({ partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
  const completedPartCount = completedParts.length;
  const importedBytes = Math.min(importSession.sizeBytes, partNumber * importSession.partSizeBytes);
  const nextPartNumber = partNumber + 1;
  await env.DB.prepare(
    "UPDATE url_import_sessions SET completed_parts_json = ?, completed_parts = ?, imported_bytes = ?, next_part_number = ?, attempts = 0, updated_at = ? WHERE id = ?"
  )
    .bind(
      JSON.stringify(completedParts),
      completedPartCount,
      importedBytes,
      nextPartNumber,
      now(),
      importSession.id
    )
    .run();

  if (nextPartNumber <= importSession.totalParts) {
    await queueUrlImport(env, importSession.id);
    return;
  }

  validateCompletedParts(completedParts, importSession.totalParts);
  const refreshedUpload = env.FILES_BUCKET.resumeMultipartUpload(
    importSession.objectKey,
    importSession.r2UploadId
  );
  await refreshedUpload.complete(completedParts.sort((left, right) => left.partNumber - right.partNumber));
  await assertImportedObjectSize(env, importSession);
  await env.DB.prepare(
    "UPDATE url_import_sessions SET status = 'completed', imported_bytes = ?, completed_parts = ?, updated_at = ? WHERE id = ?"
  )
    .bind(importSession.sizeBytes, importSession.totalParts, now(), importSession.id)
    .run();
  await markStoredFileUploaded(env, pkg, importSession.actorRole as ActorRole, file);
}

app.get("/api/session", async (c) => {
  return json({ session: await buildSessionResponse(c.env, c.req.raw) });
});

app.post("/api/auth/request-code", async (c) => {
  await requestRateLimit(c.env.AUTH_RATE_LIMIT, `${getIp(c.req.raw)}:auth-request`);
  const body = await readJson(c.req.raw, authRequestSchema);
  const email = body.email ?? appEnv(c.env).ownerEmail;
  if (email !== appEnv(c.env).ownerEmail) {
    throw new HTTPException(403, { message: "Only the configured owner email may sign in" });
  }
  const code = randomCode();
  const database = createDb(c.env);
  await c.env.DB.prepare(
    "UPDATE auth_codes SET consumed_at = ? WHERE email = ? AND consumed_at IS NULL"
  )
    .bind(now(), email)
    .run();
  await database.insert(dbSchema.authCodes).values({
    id: randomId("code"),
    email,
    codeHash: await sha256Hex(code),
    expiresAt: now() + AUTH_CODE_TTL_MS,
    consumedAt: null,
    ip: getIp(c.req.raw),
    userAgent: c.req.header("user-agent") ?? null,
    createdAt: now(),
  });
  const delivery = await sendAuthEmail(c.env, email, code);
  return json({ sent: true, ...delivery });
});

app.post("/api/auth/verify-code", async (c) => {
  await requestRateLimit(c.env.AUTH_RATE_LIMIT, `${getIp(c.req.raw)}:auth-verify`);
  const body = await readJson(c.req.raw, authVerifySchema);
  const email = body.email ?? appEnv(c.env).ownerEmail;
  if (email !== appEnv(c.env).ownerEmail) {
    throw new HTTPException(403, { message: "Only the configured owner email may sign in" });
  }
  const database = createDb(c.env);
  const rows = await database
    .select()
    .from(dbSchema.authCodes)
    .where(
      and(
        eq(dbSchema.authCodes.email, email),
        isNull(dbSchema.authCodes.consumedAt),
        sql`${dbSchema.authCodes.expiresAt} > ${now()}`
      )
    )
    .orderBy(desc(dbSchema.authCodes.createdAt));
  const codeHash = await sha256Hex(body.code);
  const activeCode = rows.find((row) => row.codeHash === codeHash);
  if (!activeCode) {
    throw new HTTPException(401, { message: "Invalid or expired code" });
  }
  await c.env.DB.prepare("UPDATE auth_codes SET consumed_at = ? WHERE id = ?")
    .bind(now(), activeCode.id)
    .run();
  const owner = await upsertOwnerByEmail(c.env, email);
  const sessionToken = randomToken(32);
  await database.insert(dbSchema.ownerSessions).values({
    id: randomId("sess"),
    ownerId: owner.id,
    sessionTokenHash: await sha256Hex(sessionToken),
    expiresAt: now() + OWNER_SESSION_TTL_MS,
    createdAt: now(),
    userAgent: c.req.header("user-agent") ?? null,
  });
  setCookie(c, AUTH_COOKIE, sessionToken, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: Math.floor(OWNER_SESSION_TTL_MS / 1000),
  });
  return c.json({ session: { authenticated: true, email } });
});

app.post("/api/auth/logout", async (c) => {
  const token = getCookieValue(c.req.raw, AUTH_COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM owner_sessions WHERE session_token_hash = ?")
      .bind(await sha256Hex(token))
      .run();
  }
  deleteCookie(c, AUTH_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/packages", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const database = createDb(c.env);
  const packages = await database
    .select()
    .from(dbSchema.packages)
    .where(sql`${dbSchema.packages.status} != 'deleted'`)
    .orderBy(desc(dbSchema.packages.createdAt));
  const payload = await Promise.all(
    packages.map((pkg) => mapPackageSummary(c.env, pkg, new URL(c.req.url).origin))
  );
  return json({ packages: payload });
});

app.get("/api/inbox", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const database = createDb(c.env);
  const rows = await database
    .select()
    .from(dbSchema.files)
    .where(and(eq(dbSchema.files.actorRole, "recipient"), isNull(dbSchema.files.deletedAt)))
    .orderBy(desc(dbSchema.files.createdAt));
  const packageIds = Array.from(new Set(rows.map((file) => file.packageId)));
  const packages = packageIds.length
    ? await database
        .select()
        .from(dbSchema.packages)
        .where(inArray(dbSchema.packages.id, packageIds))
    : [];
  const packageById = new Map(packages.map((pkg) => [pkg.id, pkg]));
  const payload = await Promise.all(
    rows
      .filter((file) => {
        const pkg = packageById.get(file.packageId);
        return pkg && pkg.status !== "deleted";
      })
      .slice(0, 100)
      .map(async (file) => {
        const pkg = packageById.get(file.packageId) as PackageRow;
        const archiveEntries = file.fileKind === "archive"
          ? await database
              .select()
              .from(dbSchema.archiveEntries)
              .where(eq(dbSchema.archiveEntries.parentFileId, file.id))
              .orderBy(dbSchema.archiveEntries.sortIndex)
          : [];
        return {
          file: {
            id: file.id,
            actorRole: file.actorRole as ActorRole,
            displayName: file.displayName,
            mimeType: file.mimeType,
            extension: file.extension,
            sizeBytes: file.sizeBytes,
            fileKind: file.fileKind as FileDto["fileKind"],
            status: file.status as FileDto["status"],
            previewStatus: file.previewStatus as FileDto["previewStatus"],
            previewKind: file.previewKind as FileDto["previewKind"],
            downloadUrl: buildFileDownloadUrl(file.id),
            shareUrl: null,
            previewUrl:
              file.previewKey && file.previewKind === "image"
                ? buildFilePreviewUrl(file.id)
                : null,
            textPreview: file.previewKind === "text" ? mapTextPreview(file.previewMetaJson) : null,
            archiveEntries: await mapArchiveEntries(c.env, archiveEntries, pkg, file.id),
            createdAt: file.createdAt,
          },
          package: await mapPackageSummary(c.env, pkg, new URL(c.req.url).origin),
        };
      })
  );
  return json({ files: payload } satisfies InboxResponse);
});

app.get("/api/activity", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const database = createDb(c.env);
  const events = await database
    .select()
    .from(dbSchema.packageEvents)
    .orderBy(desc(dbSchema.packageEvents.createdAt))
    .limit(100);
  const packageIds = Array.from(new Set(events.map((event) => event.packageId)));
  const packages = packageIds.length
    ? await database
        .select()
        .from(dbSchema.packages)
        .where(inArray(dbSchema.packages.id, packageIds))
    : [];
  const packageById = new Map(packages.map((pkg) => [pkg.id, pkg]));
  return json({
    events: events
      .filter((event) => packageById.get(event.packageId)?.status !== "deleted")
      .map((event) => ({
        id: event.id,
        packageId: event.packageId,
        packageTitle: packageById.get(event.packageId)?.title ?? "Deleted package",
        actorRole: event.actorRole as ActorRole | null,
        eventType: event.eventType,
        payload: parseJson<Record<string, unknown>>(event.payloadJson, {}),
        createdAt: event.createdAt,
      })),
  } satisfies ActivityResponse);
});

app.post("/api/packages", async (c) => {
  const owner = await requireOwner(c.env, c.req.raw);
  const body = await readJson(c.req.raw, createPackageSchema);
  const packageId = randomId("pkg");
  const tokenState = await createRecipientTokenState(c.env, packageId);
  const createdAt = now();
  const pkg: typeof dbSchema.packages.$inferInsert = {
    id: packageId,
    title: body.title.trim(),
    status: "open",
    expiresAt: createdAt + appEnv(c.env).packageExpiryDays * 24 * 60 * 60 * 1000,
    closedAt: null,
    recipientLinkSalt: tokenState.salt,
    recipientTokenHash: tokenState.tokenHash,
    recipientLinkVersion: tokenState.version,
    storageBytes: 0,
    topLevelFileCount: 0,
    createdByOwnerId: owner.id,
    createdAt,
    updatedAt: createdAt,
  };
  const database = createDb(c.env);
  await database.insert(dbSchema.packages).values(pkg);
  await insertPackageEvent(c.env, packageId, "owner", "package.created", {
    ownerEmail: owner.email,
    title: pkg.title,
  });
  return json({
    package: await mapPackageSummary(c.env, pkg as PackageRow, new URL(c.req.url).origin),
  });
});

app.get("/api/packages/:packageId", async (c) => {
  const owner = await requireOwner(c.env, c.req.raw);
  void owner;
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  return json({
    package: await mapPackageDetail(c.env, pkg, "owner", undefined, new URL(c.req.url).origin),
  } satisfies OwnerPackageResponse);
});

app.post("/api/packages/:packageId/close", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  await c.env.DB.prepare(
    "UPDATE packages SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?"
  )
    .bind(now(), now(), pkg.id)
    .run();
  await insertPackageEvent(c.env, pkg.id, "owner", "package.closed", {});
  return json({ ok: true });
});

app.post("/api/packages/:packageId/rotate-link", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const nextVersion = pkg.recipientLinkVersion + 1;
  const nextState = await createRecipientTokenState(c.env, pkg.id, nextVersion);
  await c.env.DB.prepare(
    "UPDATE packages SET recipient_link_version = ?, recipient_link_salt = ?, recipient_token_hash = ?, updated_at = ? WHERE id = ?"
  )
    .bind(nextVersion, nextState.salt, nextState.tokenHash, now(), pkg.id)
    .run();
  await insertPackageEvent(c.env, pkg.id, "owner", "package.rotated_link", {
    version: nextVersion,
  });
  const updated = await getPackageById(c.env, pkg.id);
  return json({
    package: await mapPackageSummary(c.env, updated as PackageRow, new URL(c.req.url).origin),
  });
});

app.delete("/api/packages/:packageId", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const database = createDb(c.env);
  const files = await database
    .select()
    .from(dbSchema.files)
    .where(and(eq(dbSchema.files.packageId, pkg.id), isNull(dbSchema.files.deletedAt)));
  const keysToDelete: string[] = [];
  for (const file of files) {
    const archiveEntries = await database
      .select()
      .from(dbSchema.archiveEntries)
      .where(eq(dbSchema.archiveEntries.parentFileId, file.id));
    keysToDelete.push(file.objectKey);
    if (file.previewKey) {
      keysToDelete.push(file.previewKey);
    }
    for (const entry of archiveEntries) {
      if (entry.previewKey) {
        keysToDelete.push(entry.previewKey);
      }
    }
  }
  for (let index = 0; index < keysToDelete.length; index += 1000) {
    await c.env.FILES_BUCKET.delete(keysToDelete.slice(index, index + 1000));
  }
  await c.env.DB.prepare("DELETE FROM archive_entries WHERE parent_file_id IN (SELECT id FROM files WHERE package_id = ?)")
    .bind(pkg.id)
    .run();
  await c.env.DB.prepare(
    "UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE package_id = ? AND deleted_at IS NULL"
  )
    .bind(now(), now(), pkg.id)
    .run();
  await c.env.DB.prepare(
    "UPDATE packages SET status = 'deleted', storage_bytes = 0, top_level_file_count = 0, updated_at = ? WHERE id = ?"
  )
    .bind(now(), pkg.id)
    .run();
  await insertPackageEvent(c.env, pkg.id, "owner", "package.deleted", {});
  return json({ ok: true });
});

app.get("/api/recipient/:recipientToken", async (c) => {
  const pkg = await verifyRecipientToken(c.env, c.req.param("recipientToken"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const synced = await markPackageExpired(c.env, pkg);
  if (synced.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  return json({
    package: await mapPackageDetail(
      c.env,
      synced,
      "recipient",
      c.req.param("recipientToken"),
      new URL(c.req.url).origin
    ),
  } satisfies RecipientViewResponse);
});

app.get("/api/cli/workspaces", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const database = createDb(c.env);
  const packages = await database
    .select()
    .from(dbSchema.packages)
    .where(sql`${dbSchema.packages.status} != 'deleted'`)
    .orderBy(desc(dbSchema.packages.createdAt));
  const workspaces = await Promise.all(
    packages.map(async (pkg) => {
      const synced = await markPackageExpired(c.env, pkg);
      return mapPackageSummary(c.env, synced, new URL(c.req.url).origin);
    })
  );
  return json({ workspaces });
});

app.post("/api/cli/workspaces/:workspaceId/files", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("workspaceId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  const upload = await readCliUploadBody(c.req.raw);
  const file = await storeCliWorkspaceFile(c.env, pkg, upload, c.executionCtx);
  return json({
    file: {
      id: file.id,
      workspaceId: file.packageId,
      displayName: file.displayName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      status: "processing",
    },
  });
});

app.post("/api/cli/workspaces/:workspaceId/import-url", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const body = await readJson(c.req.raw, importUrlSchema);
  const pkg = await getPackageById(c.env, c.req.param("workspaceId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  const importSession = await createUrlImportSession(
    c.env,
    pkg,
    "owner",
    body,
    c.executionCtx
  );
  return json({ import: mapUrlImport(importSession) } satisfies UrlImportStartResponse);
});

app.get("/api/cli/workspaces/:workspaceId/imports", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("workspaceId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  const database = createDb(c.env);
  const imports = await database
    .select()
    .from(dbSchema.urlImportSessions)
    .where(eq(dbSchema.urlImportSessions.packageId, pkg.id))
    .orderBy(desc(dbSchema.urlImportSessions.createdAt))
    .limit(50);
  return json({ imports: imports.map(mapUrlImport) } satisfies UrlImportsResponse);
});

app.post("/api/cli/workspaces/:workspaceId/uploads/start", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const body = await readJson(c.req.raw, uploadStartSchema);
  const pkg = await getPackageById(c.env, c.req.param("workspaceId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  if (pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  if (pkg.status !== "open") {
    throw new HTTPException(409, { message: "Workspace is read-only" });
  }
  if (body.sizeBytes > appEnv(c.env).maxFileBytes) {
    throw new HTTPException(413, { message: "File exceeds max size" });
  }
  if (pkg.storageBytes + body.sizeBytes > appEnv(c.env).maxPackageBytes) {
    throw new HTTPException(413, { message: "Package exceeds max size" });
  }
  if (pkg.topLevelFileCount >= 1000) {
    throw new HTTPException(409, { message: "Package file limit reached" });
  }

  const extension = fileExtension(body.fileName);
  const mimeType = inferMimeType(body.fileName, body.mimeType);
  const fileId = randomId("file");
  const objectKey = buildObjectKey(pkg.id, fileId, body.fileName);
  const totalParts = Math.max(1, Math.ceil(body.sizeBytes / PART_SIZE_BYTES));
  const uploadMode = body.sizeBytes <= SINGLE_UPLOAD_MAX_BYTES ? "single" : "multipart";
  let r2UploadId: string | null = null;
  if (uploadMode === "multipart") {
    const upload = await c.env.FILES_BUCKET.createMultipartUpload(objectKey, {
      httpMetadata: { contentType: mimeType },
    });
    r2UploadId = upload.uploadId;
  }

  const current = now();
  const database = createDb(c.env);
  await database.insert(dbSchema.files).values({
    id: fileId,
    packageId: pkg.id,
    actorRole: "owner",
    displayName: body.fileName,
    objectKey,
    mimeType,
    extension,
    sizeBytes: body.sizeBytes,
    fileKind: isZipFile(mimeType, extension) ? "archive" : "file",
    status: "uploading",
    previewStatus: "none",
    previewKind: "none",
    previewKey: null,
    previewMetaJson: null,
    deletedAt: null,
    createdAt: current,
    updatedAt: current,
  });

  const uploadSessionId = randomId("upl");
  await database.insert(dbSchema.uploadSessions).values({
    id: uploadSessionId,
    fileId,
    packageId: pkg.id,
    actorRole: "owner",
    objectKey,
    r2UploadId,
    partSizeBytes: uploadMode === "single" ? body.sizeBytes : PART_SIZE_BYTES,
    totalParts,
    uploadedPartsJson: "[]",
    uploadMethod: "worker",
    uploadUrlExpiresAt: null,
    status: "active",
    expiresAt: now() + 24 * 60 * 60 * 1000,
    createdAt: current,
    updatedAt: current,
  });

  return json({
    uploadSessionId,
    fileId,
    mode: uploadMode,
    chunkSize: uploadMode === "single" ? body.sizeBytes : PART_SIZE_BYTES,
    totalParts,
  } satisfies UploadStartResponse);
});

app.post("/api/cli/files/:fileId/public-link", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, c.req.param("fileId")))
    .limit(1);
  if (!file || file.deletedAt) {
    throw new HTTPException(404, { message: "File not found" });
  }
  const pkg = await getPackageById(c.env, file.packageId);
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  return json({
    url: await createPublicFileLink(c.env, file, appEnv(c.env).baseUrl),
  } satisfies FileShareLinkResponse);
});

async function resolveCliUploadSession(env: Env, uploadSessionId: string) {
  const database = createDb(env);
  const session = await getUploadSession(env, uploadSessionId);
  if (!session) {
    throw new HTTPException(404, { message: "Upload session not found" });
  }
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, session.fileId))
    .limit(1);
  if (!file || file.deletedAt) {
    throw new HTTPException(404, { message: "File not found" });
  }
  const pkg = await getPackageById(env, session.packageId);
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Workspace not found" });
  }
  if (pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  if (pkg.status !== "open") {
    throw new HTTPException(409, { message: "Workspace is read-only" });
  }
  if (session.actorRole !== "owner") {
    throw new HTTPException(403, { message: "Upload session role mismatch" });
  }
  return { session, file, pkg };
}

app.put("/api/cli/uploads/:uploadSessionId/part/:partNumber", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const { session, file } = await resolveCliUploadSession(
    c.env,
    c.req.param("uploadSessionId")
  );
  if (session.status !== "active") {
    throw new HTTPException(409, { message: "Upload session not active" });
  }
  if (session.uploadMethod !== "worker") {
    throw new HTTPException(409, { message: "Upload session is not compatible with this version" });
  }
  if (session.expiresAt <= now()) {
    throw new HTTPException(410, { message: "Upload session expired" });
  }

  const partNumber = Number(c.req.param("partNumber"));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.totalParts) {
    throw new HTTPException(400, { message: "Invalid part number" });
  }
  const expectedPartSize = expectedLegacyPartSize({
    fileSizeBytes: file.sizeBytes,
    partSizeBytes: session.partSizeBytes,
    totalParts: session.totalParts,
    partNumber,
  });
  const contentLength = c.req.header("content-length");
  const declaredSize = contentLength ? Number(contentLength) : NaN;
  if (
    expectedPartSize === null ||
    !Number.isInteger(declaredSize) ||
    declaredSize !== expectedPartSize
  ) {
    throw new HTTPException(400, { message: "Invalid part size" });
  }
  if (!c.req.raw.body) {
    throw new HTTPException(400, { message: "Upload body missing" });
  }

  const uploadedParts = parseJson<Array<{ partNumber: number; etag: string }>>(
    session.uploadedPartsJson,
    []
  );
  const uploadBody = await readUploadPartBytes(c.req.raw, file, partNumber === 1);
  if (session.r2UploadId) {
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    let uploadedPart: R2UploadedPart;
    try {
      uploadedPart = await upload.uploadPart(partNumber, uploadBody);
    } catch (error) {
      if (error instanceof Error && error.message === "Unsupported or mismatched file type") {
        throw new HTTPException(415, { message: error.message });
      }
      throw error;
    }
    const nextParts = uploadedParts.filter((part) => part.partNumber !== partNumber);
    nextParts.push({ partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
    await c.env.DB.prepare(
      "UPDATE upload_sessions SET uploaded_parts_json = ?, updated_at = ? WHERE id = ?"
    )
      .bind(JSON.stringify(nextParts), now(), session.id)
      .run();
  } else {
    if (partNumber !== 1) {
      throw new HTTPException(400, { message: "Single-part uploads only accept part 1" });
    }
    try {
      await c.env.FILES_BUCKET.put(session.objectKey, uploadBody, {
        httpMetadata: { contentType: file.mimeType },
      });
    } catch (error) {
      if (error instanceof Error && error.message === "Unsupported or mismatched file type") {
        throw new HTTPException(415, { message: error.message });
      }
      throw error;
    }
    await c.env.DB.prepare(
      "UPDATE upload_sessions SET uploaded_parts_json = ?, updated_at = ? WHERE id = ?"
    )
      .bind(JSON.stringify([{ partNumber: 1, etag: "single" }]), now(), session.id)
      .run();
  }
  return json({ ok: true });
});

app.post("/api/cli/uploads/:uploadSessionId/complete", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const { session, file, pkg } = await resolveCliUploadSession(
    c.env,
    c.req.param("uploadSessionId")
  );
  if (session.status !== "active") {
    throw new HTTPException(409, { message: "Upload session already completed" });
  }
  if (session.expiresAt <= now()) {
    await markUploadFailedAndDeleteObject(c.env, session, file, "expired", "deleted");
    throw new HTTPException(410, { message: "Upload session expired" });
  }
  if (session.uploadMethod !== "worker") {
    await markUploadFailedAndDeleteObject(c.env, session, file, "failed", "deleted");
    throw new HTTPException(409, { message: "Upload session is not compatible with this version" });
  }

  const uploadedParts = parseJson<Array<{ partNumber: number; etag: string }>>(
    session.uploadedPartsJson,
    []
  );
  if (session.r2UploadId) {
    if (uploadedParts.length === 0) {
      throw new HTTPException(400, { message: "No uploaded parts" });
    }
    validateCompletedParts(uploadedParts, session.totalParts);
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    await upload.complete(uploadedParts.sort((left, right) => left.partNumber - right.partNumber));
    await assertUploadedObjectSize(c.env, session, file);
  } else {
    await assertUploadedObjectSize(c.env, session, file);
  }

  await c.env.DB.prepare(
    "UPDATE upload_sessions SET status = 'completed', updated_at = ? WHERE id = ?"
  )
    .bind(now(), session.id)
    .run();
  await markStoredFileUploaded(c.env, pkg, "owner", file, c.executionCtx);
  return json({ ok: true, fileId: file.id });
});

app.delete("/api/cli/uploads/:uploadSessionId", async (c) => {
  requireCliApiRequest(c.env, c.req.raw);
  const { session, file } = await resolveCliUploadSession(
    c.env,
    c.req.param("uploadSessionId")
  );
  if (session.status !== "active") {
    return json({ ok: true });
  }
  if (session.r2UploadId) {
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    await upload.abort().catch((error) => {
      console.warn("cli multipart abort failed", { uploadSessionId: session.id, error });
    });
  }
  await markUploadFailedAndDeleteObject(c.env, session, file, "aborted", "deleted");
  return json({ ok: true });
});

app.post("/api/packages/:packageId/uploads/start", async (c) => {
  const body = await readJson(c.req.raw, uploadStartSchema);
  const access = await resolveWritablePackageAccess(
    c.env,
    c.req.raw,
    c.req.param("packageId"),
    body.recipientToken ?? null
  );
  await requestRateLimit(
    c.env.PUBLIC_UPLOAD_RATE_LIMIT,
    `${getIp(c.req.raw)}:upload-start:${access.pkg.id}:${access.actorRole}`
  );
  if (body.sizeBytes > appEnv(c.env).maxFileBytes) {
    throw new HTTPException(413, { message: "File exceeds max size" });
  }
  if (access.pkg.storageBytes + body.sizeBytes > appEnv(c.env).maxPackageBytes) {
    throw new HTTPException(413, { message: "Package exceeds max size" });
  }
  if (access.pkg.topLevelFileCount >= 1000) {
    throw new HTTPException(409, { message: "Package file limit reached" });
  }
  const extension = fileExtension(body.fileName);
  const mimeType = inferMimeType(body.fileName, body.mimeType);
  const fileId = randomId("file");
  const objectKey = buildObjectKey(access.pkg.id, fileId, body.fileName);
  const totalParts = Math.max(1, Math.ceil(body.sizeBytes / PART_SIZE_BYTES));
  const uploadMode = body.sizeBytes <= SINGLE_UPLOAD_MAX_BYTES ? "single" : "multipart";
  let r2UploadId: string | null = null;
  if (uploadMode === "multipart") {
    const upload = await c.env.FILES_BUCKET.createMultipartUpload(objectKey, {
      httpMetadata: { contentType: mimeType },
    });
    r2UploadId = upload.uploadId;
  }
  const database = createDb(c.env);
  await database.insert(dbSchema.files).values({
    id: fileId,
    packageId: access.pkg.id,
    actorRole: access.actorRole,
    displayName: body.fileName,
    objectKey,
    mimeType,
    extension,
    sizeBytes: body.sizeBytes,
    fileKind: isZipFile(mimeType, extension) ? "archive" : "file",
    status: "uploading",
    previewStatus: "none",
    previewKind: "none",
    previewKey: null,
    previewMetaJson: null,
    deletedAt: null,
    createdAt: now(),
    updatedAt: now(),
  });
  const uploadSessionId = randomId("upl");
  await database.insert(dbSchema.uploadSessions).values({
    id: uploadSessionId,
    fileId,
    packageId: access.pkg.id,
    actorRole: access.actorRole,
    objectKey,
    r2UploadId,
    partSizeBytes: uploadMode === "single" ? body.sizeBytes : PART_SIZE_BYTES,
    totalParts,
    uploadedPartsJson: "[]",
    uploadMethod: "worker",
    uploadUrlExpiresAt: null,
    status: "active",
    expiresAt: now() + 24 * 60 * 60 * 1000,
    createdAt: now(),
    updatedAt: now(),
  });
  return json({
    uploadSessionId,
    fileId,
    mode: uploadMode,
    chunkSize: uploadMode === "single" ? body.sizeBytes : PART_SIZE_BYTES,
    totalParts,
  } satisfies UploadStartResponse);
});

app.post("/api/packages/:packageId/import-url", async (c) => {
  const owner = await requireOwner(c.env, c.req.raw);
  void owner;
  const body = await readJson(c.req.raw, importUrlSchema);
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const importSession = await createUrlImportSession(
    c.env,
    pkg,
    "owner",
    body,
    c.executionCtx
  );
  return json({ import: mapUrlImport(importSession) } satisfies UrlImportStartResponse);
});

app.get("/api/packages/:packageId/imports", async (c) => {
  const owner = await requireOwner(c.env, c.req.raw);
  void owner;
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const database = createDb(c.env);
  const imports = await database
    .select()
    .from(dbSchema.urlImportSessions)
    .where(eq(dbSchema.urlImportSessions.packageId, pkg.id))
    .orderBy(desc(dbSchema.urlImportSessions.createdAt))
    .limit(50);
  return json({ imports: imports.map(mapUrlImport) } satisfies UrlImportsResponse);
});

app.put("/api/uploads/:uploadSessionId/part/:partNumber", async (c) => {
  const recipientToken = parseRecipientToken(c.req.raw);
  const { session, file } = await resolveUploadSessionAccess(
    c.env,
    c.req.raw,
    c.req.param("uploadSessionId"),
    recipientToken
  );
  if (session.status !== "active") {
    throw new HTTPException(409, { message: "Upload session not active" });
  }
  if (session.uploadMethod !== "worker") {
    throw new HTTPException(409, { message: "Upload session is not compatible with this version" });
  }
  if (session.expiresAt <= now()) {
    throw new HTTPException(410, { message: "Upload session expired" });
  }
  const partNumber = Number(c.req.param("partNumber"));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.totalParts) {
    throw new HTTPException(400, { message: "Invalid part number" });
  }
  const expectedPartSize = expectedLegacyPartSize({
    fileSizeBytes: file.sizeBytes,
    partSizeBytes: session.partSizeBytes,
    totalParts: session.totalParts,
    partNumber,
  });
  const contentLength = c.req.header("content-length");
  const declaredSize = contentLength ? Number(contentLength) : NaN;
  if (
    expectedPartSize === null ||
    !Number.isInteger(declaredSize) ||
    declaredSize !== expectedPartSize
  ) {
    throw new HTTPException(400, { message: "Invalid part size" });
  }
  const uploadedParts = parseJson<Array<{ partNumber: number; etag: string }>>(
    session.uploadedPartsJson,
    []
  );
  if (!c.req.raw.body) {
    throw new HTTPException(400, { message: "Upload body missing" });
  }
  const uploadBody = await readUploadPartBytes(c.req.raw, file, partNumber === 1);
  if (session.r2UploadId) {
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    let uploadedPart: R2UploadedPart;
    try {
      uploadedPart = await upload.uploadPart(partNumber, uploadBody);
    } catch (error) {
      if (error instanceof Error && error.message === "Unsupported or mismatched file type") {
        throw new HTTPException(415, { message: error.message });
      }
      throw error;
    }
    const nextParts = uploadedParts.filter((part) => part.partNumber !== partNumber);
    nextParts.push({ partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
    await c.env.DB.prepare(
      "UPDATE upload_sessions SET uploaded_parts_json = ?, updated_at = ? WHERE id = ?"
    )
      .bind(JSON.stringify(nextParts), now(), session.id)
      .run();
  } else {
    if (partNumber !== 1) {
      throw new HTTPException(400, { message: "Single-part uploads only accept part 1" });
    }
    try {
      await c.env.FILES_BUCKET.put(session.objectKey, uploadBody, {
        httpMetadata: { contentType: file.mimeType },
      });
    } catch (error) {
      if (error instanceof Error && error.message === "Unsupported or mismatched file type") {
        throw new HTTPException(415, { message: error.message });
      }
      throw error;
    }
    await c.env.DB.prepare(
      "UPDATE upload_sessions SET uploaded_parts_json = ?, updated_at = ? WHERE id = ?"
    )
      .bind(JSON.stringify([{ partNumber: 1, etag: "single" }]), now(), session.id)
      .run();
  }
  return json({ ok: true });
});

async function markUploadFailedAndDeleteObject(
  env: Env,
  session: UploadSessionRow,
  file: FileRow,
  status = "failed",
  fileStatus: "failed" | "deleted" = "failed"
) {
  await env.FILES_BUCKET.delete(session.objectKey).catch(() => undefined);
  await env.DB.prepare(
    "UPDATE upload_sessions SET status = ?, updated_at = ? WHERE id = ?"
  )
    .bind(status, now(), session.id)
    .run();
  if (fileStatus === "deleted") {
    await env.DB.prepare(
      "UPDATE files SET status = 'deleted', preview_status = 'failed', deleted_at = ?, updated_at = ? WHERE id = ?"
    )
      .bind(now(), now(), file.id)
      .run();
  } else {
    await env.DB.prepare(
      "UPDATE files SET status = 'failed', preview_status = 'failed', updated_at = ? WHERE id = ?"
    )
      .bind(now(), file.id)
      .run();
  }
}

async function assertUploadedObjectSize(env: Env, session: UploadSessionRow, file: FileRow) {
  const object = await env.FILES_BUCKET.head(session.objectKey);
  if (!object) {
    throw new HTTPException(400, { message: "Upload data missing" });
  }
  if (object.size !== file.sizeBytes) {
    await markUploadFailedAndDeleteObject(env, session, file);
    throw new HTTPException(400, { message: "Uploaded object size mismatch" });
  }
}

async function markStoredFileUploaded(
  env: Env,
  pkg: PackageRow,
  actorRole: ActorRole,
  file: FileRow,
  executionCtx?: { waitUntil(promise: Promise<unknown>): void }
) {
  await env.DB.prepare(
    "UPDATE files SET status = 'processing', preview_status = 'queued', updated_at = ? WHERE id = ?"
  )
    .bind(now(), file.id)
    .run();
  await env.DB.prepare(
    "UPDATE packages SET storage_bytes = storage_bytes + ?, top_level_file_count = top_level_file_count + 1, updated_at = ? WHERE id = ?"
  )
    .bind(file.sizeBytes, now(), pkg.id)
    .run();
  await insertPackageEvent(env, pkg.id, actorRole, "file.uploaded", {
    fileId: file.id,
    fileName: file.displayName,
    sizeBytes: file.sizeBytes,
  });
  await queuePreview(env, file.id, executionCtx);
}

async function storeCliWorkspaceFile(
  env: Env,
  pkg: PackageRow,
  upload: CliUploadBody,
  executionCtx?: { waitUntil(promise: Promise<unknown>): void }
) {
  if (pkg.status === "expired") {
    throw new HTTPException(410, { message: "Package expired" });
  }
  if (pkg.status !== "open") {
    throw new HTTPException(409, { message: "Workspace is read-only" });
  }
  if (upload.sizeBytes > appEnv(env).maxFileBytes) {
    throw new HTTPException(413, { message: "File exceeds max size" });
  }
  if (pkg.storageBytes + upload.sizeBytes > appEnv(env).maxPackageBytes) {
    throw new HTTPException(413, { message: "Package exceeds max size" });
  }
  if (pkg.topLevelFileCount >= 1000) {
    throw new HTTPException(409, { message: "Package file limit reached" });
  }

  const extension = fileExtension(upload.fileName);
  const mimeType = inferMimeType(upload.fileName, upload.mimeType);
  const fileId = randomId("file");
  const objectKey = buildObjectKey(pkg.id, fileId, upload.fileName);
  const current = now();
  const file: FileRow = {
    id: fileId,
    packageId: pkg.id,
    actorRole: "owner",
    displayName: upload.fileName,
    objectKey,
    mimeType,
    extension,
    sizeBytes: upload.sizeBytes,
    fileKind: isZipFile(mimeType, extension) ? "archive" : "file",
    status: "uploading",
    previewStatus: "none",
    previewKind: "none",
    previewKey: null,
    previewMetaJson: null,
    deletedAt: null,
    createdAt: current,
    updatedAt: current,
  };

  const database = createDb(env);
  await database.insert(dbSchema.files).values(file);
  try {
    const uploadBody =
      upload.body instanceof Blob
        ? upload.body
        : withUploadSignatureValidation(upload.body, file, true);
    if (upload.body instanceof Blob) {
      await validateBlobUploadSignature(upload.body, file);
    }
    const stored = await env.FILES_BUCKET.put(
      objectKey,
      uploadBody,
      {
        httpMetadata: { contentType: mimeType },
      }
    );
    if (stored.size !== upload.sizeBytes) {
      await env.FILES_BUCKET.delete(objectKey).catch(() => undefined);
      await env.DB.prepare(
        "UPDATE files SET status = 'deleted', preview_status = 'failed', deleted_at = ?, updated_at = ? WHERE id = ?"
      )
        .bind(now(), now(), file.id)
        .run();
      throw new HTTPException(400, { message: "Uploaded object size mismatch" });
    }
  } catch (error) {
    await env.FILES_BUCKET.delete(objectKey).catch(() => undefined);
    await env.DB.prepare(
      "UPDATE files SET status = 'deleted', preview_status = 'failed', deleted_at = ?, updated_at = ? WHERE id = ?"
    )
      .bind(now(), now(), file.id)
      .run();
    if (error instanceof Error && error.message === "Unsupported or mismatched file type") {
      throw new HTTPException(415, { message: error.message });
    }
    throw error;
  }

  await markStoredFileUploaded(env, pkg, "owner", file, executionCtx);
  return file;
}

app.post("/api/uploads/:uploadSessionId/complete", async (c) => {
  const body = await readJson(c.req.raw, uploadCompleteSchema);
  const { session, file, access } = await resolveUploadSessionAccess(
    c.env,
    c.req.raw,
    c.req.param("uploadSessionId"),
    body.recipientToken ?? null
  );
  await requestRateLimit(
    c.env.PUBLIC_UPLOAD_RATE_LIMIT,
    `${getIp(c.req.raw)}:upload-complete:${access.pkg.id}:${access.actorRole}`
  );
  if (session.status !== "active") {
    throw new HTTPException(409, { message: "Upload session already completed" });
  }
  if (session.expiresAt <= now()) {
    await markUploadFailedAndDeleteObject(c.env, session, file, "expired", "deleted");
    throw new HTTPException(410, { message: "Upload session expired" });
  }
  const uploadedParts = parseJson<Array<{ partNumber: number; etag: string }>>(
    session.uploadedPartsJson,
    []
  );
  if (session.uploadMethod !== "worker") {
    await markUploadFailedAndDeleteObject(c.env, session, file, "failed", "deleted");
    throw new HTTPException(409, { message: "Upload session is not compatible with this version" });
  }
  if (session.r2UploadId) {
    if (uploadedParts.length === 0) {
      throw new HTTPException(400, { message: "No uploaded parts" });
    }
    validateCompletedParts(uploadedParts, session.totalParts);
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    await upload.complete(uploadedParts.sort((left, right) => left.partNumber - right.partNumber));
    await assertUploadedObjectSize(c.env, session, file);
  } else {
    await assertUploadedObjectSize(c.env, session, file);
  }
  await c.env.DB.prepare(
    "UPDATE upload_sessions SET status = 'completed', updated_at = ? WHERE id = ?"
  )
    .bind(now(), session.id)
    .run();
  await markStoredFileUploaded(c.env, access.pkg, access.actorRole, file, c.executionCtx);
  return json({ ok: true, fileId: file.id });
});

app.delete("/api/uploads/:uploadSessionId", async (c) => {
  const recipientToken = parseRecipientToken(c.req.raw);
  const { session, file } = await resolveUploadSessionAccess(
    c.env,
    c.req.raw,
    c.req.param("uploadSessionId"),
    recipientToken
  );
  if (session.status !== "active") {
    return json({ ok: true });
  }
  if (session.r2UploadId) {
    const upload = c.env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
    await upload.abort().catch((error) => {
      console.warn("multipart abort failed", { uploadSessionId: session.id, error });
    });
  }
  await markUploadFailedAndDeleteObject(c.env, session, file, "aborted", "deleted");
  return json({ ok: true });
});

app.delete("/api/files/:fileId", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, c.req.param("fileId")))
    .limit(1);
  if (!file || file.deletedAt) {
    throw new HTTPException(404, { message: "File not found" });
  }
  await clearArchiveEntries(c.env, file.id);
  const deleteKeys = [file.objectKey, file.previewKey].filter((value): value is string => Boolean(value));
  if (deleteKeys.length) {
    await c.env.FILES_BUCKET.delete(deleteKeys);
  }
  await c.env.DB.prepare(
    "UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?"
  )
    .bind(now(), now(), file.id)
    .run();
  await c.env.DB.prepare(
    "UPDATE packages SET storage_bytes = MAX(storage_bytes - ?, 0), top_level_file_count = MAX(top_level_file_count - 1, 0), updated_at = ? WHERE id = ?"
  )
    .bind(file.sizeBytes, now(), file.packageId)
    .run();
  await insertPackageEvent(c.env, file.packageId, "owner", "file.deleted", {
    fileId: file.id,
    fileName: file.displayName,
  });
  return json({ ok: true });
});

app.get("/api/files/:fileId/download", async (c) => {
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, c.req.param("fileId")))
    .limit(1);
  if (!file || file.deletedAt) {
    throw new HTTPException(404, { message: "File not found" });
  }
  await resolvePackageAccess(c.env, c.req.raw, file.packageId, parseRecipientToken(c.req.raw));
  const object = await c.env.FILES_BUCKET.get(file.objectKey);
  if (!object?.body) {
    throw new HTTPException(404, { message: "File body missing" });
  }
  return new Response(object.body, {
    headers: {
      "content-type": object.httpMetadata?.contentType || file.mimeType,
      "content-length": String(file.sizeBytes),
      "content-disposition": `attachment; filename="${safeObjectName(file.displayName)}"`,
    },
  });
});

app.post("/api/files/:fileId/share-link", async (c) => {
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, c.req.param("fileId")))
    .limit(1);
  if (!file || file.deletedAt) {
    throw new HTTPException(404, { message: "File not found" });
  }
  await resolvePackageAccess(c.env, c.req.raw, file.packageId, parseRecipientToken(c.req.raw));
  return c.json({
    url: await createPublicFileLink(c.env, file, appEnv(c.env).baseUrl),
  } satisfies FileShareLinkResponse);
});

app.get("/f/:shareToken", async (c) => {
  const payload = await verifyFileShareToken(
    appEnv(c.env).tokenSigningSecret,
    c.req.param("shareToken")
  );
  if (!payload) {
    throw new HTTPException(401, { message: "Invalid or expired share link" });
  }
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, payload.fileId))
    .limit(1);
  if (!file || file.deletedAt || file.packageId !== payload.packageId) {
    throw new HTTPException(404, { message: "File not found" });
  }
  const [pkg] = await database
    .select()
    .from(dbSchema.packages)
    .where(eq(dbSchema.packages.id, payload.packageId))
    .limit(1);
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  const object = await c.env.FILES_BUCKET.get(file.objectKey);
  if (!object?.body) {
    throw new HTTPException(404, { message: "File body missing" });
  }
  return new Response(object.body, {
    headers: {
      "content-type": object.httpMetadata?.contentType || file.mimeType,
      "content-length": String(file.sizeBytes),
      "content-disposition": `attachment; filename="${safeObjectName(file.displayName)}"`,
      "cache-control": "private, no-store",
    },
  });
});

app.get("/api/packages/:packageId/download.zip", async (c) => {
  await requireOwner(c.env, c.req.raw);
  const pkg = await getPackageById(c.env, c.req.param("packageId"));
  if (!pkg || pkg.status === "deleted") {
    throw new HTTPException(404, { message: "Package not found" });
  }
  return streamPackageZip(c.env, pkg);
});

app.get("/api/files/:fileId/preview", async (c) => {
  const database = createDb(c.env);
  const [file] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, c.req.param("fileId")))
    .limit(1);
  if (!file || !file.previewKey) {
    throw new HTTPException(404, { message: "Preview not found" });
  }
  await resolvePackageAccess(c.env, c.req.raw, file.packageId, parseRecipientToken(c.req.raw));
  const preview = await c.env.FILES_BUCKET.get(file.previewKey);
  if (!preview?.body) {
    throw new HTTPException(404, { message: "Preview object missing" });
  }
  return new Response(preview.body, {
    headers: {
      "content-type": previewContentType(file.previewKey, preview.httpMetadata?.contentType),
    },
  });
});

app.get("/api/archive-files/:archiveEntryId/preview", async (c) => {
  const database = createDb(c.env);
  const [entry] = await database
    .select()
    .from(dbSchema.archiveEntries)
    .where(eq(dbSchema.archiveEntries.id, c.req.param("archiveEntryId")))
    .limit(1);
  if (!entry || !entry.previewKey) {
    throw new HTTPException(404, { message: "Archive preview not found" });
  }
  const [parentFile] = await database
    .select()
    .from(dbSchema.files)
    .where(eq(dbSchema.files.id, entry.parentFileId))
    .limit(1);
  if (!parentFile) {
    throw new HTTPException(404, { message: "Parent file missing" });
  }
  await resolvePackageAccess(c.env, c.req.raw, parentFile.packageId, parseRecipientToken(c.req.raw));
  const preview = await c.env.FILES_BUCKET.get(entry.previewKey);
  if (!preview?.body) {
    throw new HTTPException(404, { message: "Preview object missing" });
  }
  return new Response(preview.body, {
    headers: {
      "content-type": previewContentType(entry.previewKey, preview.httpMetadata?.contentType),
    },
  });
});

function shouldServeSpa(pathname: string) {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/docs" ||
    pathname === "/changelog" ||
    pathname === "/status" ||
    pathname === "/security" ||
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname.startsWith("/u/")
  );
}

async function serveIndex(env: Env, request: Request) {
  return env.ASSETS.fetch(new Request(new URL("/", request.url).toString(), request));
}

app.all("*", async (c) => {
  const pathname = new URL(c.req.url).pathname;
  if (pathname.startsWith("/api/")) {
    throw new HTTPException(404, { message: "Not found" });
  }
  if (shouldServeSpa(pathname)) {
    return serveIndex(c.env, c.req.raw);
  }
  const response = await c.env.ASSETS.fetch(c.req.raw);
  if (response.status === 404 && pathname.startsWith("/assets/")) {
    return response;
  }
  if (response.status === 404) {
    return serveIndex(c.env, c.req.raw);
  }
  return response;
});

async function expirePackages(env: Env) {
  const current = now();
  const rows = await env.DB.prepare(
    "SELECT id FROM packages WHERE status = 'open' AND expires_at <= ?"
  )
    .bind(current)
    .all<{ id: string }>();
  const packageIds = rows.results?.map((row) => row.id) ?? [];
  if (!packageIds.length) {
    return;
  }
  await env.DB.prepare(
    "UPDATE packages SET status = 'expired', updated_at = ? WHERE status = 'open' AND expires_at <= ?"
  )
    .bind(current, current)
    .run();
  for (const packageId of packageIds) {
    await insertPackageEvent(env, packageId, null, "package.expired", {});
  }
}

async function expireUploadSessions(env: Env) {
  const current = now();
  const rows = await env.DB.prepare(
    "SELECT id FROM upload_sessions WHERE status = 'active' AND expires_at <= ? LIMIT 100"
  )
    .bind(current)
    .all<{ id: string }>();
  const uploadSessionIds = rows.results?.map((row) => row.id) ?? [];
  if (!uploadSessionIds.length) {
    return;
  }
  const database = createDb(env);
  for (const uploadSessionId of uploadSessionIds) {
    const [session] = await database
      .select()
      .from(dbSchema.uploadSessions)
      .where(eq(dbSchema.uploadSessions.id, uploadSessionId))
      .limit(1);
    if (!session || session.status !== "active") {
      continue;
    }
    const [file] = await database
      .select()
      .from(dbSchema.files)
      .where(eq(dbSchema.files.id, session.fileId))
      .limit(1);
    if (!file) {
      await env.DB.prepare("UPDATE upload_sessions SET status = 'expired', updated_at = ? WHERE id = ?")
        .bind(current, session.id)
        .run();
      continue;
    }
    if (session.r2UploadId) {
      const upload = env.FILES_BUCKET.resumeMultipartUpload(session.objectKey, session.r2UploadId);
      await upload.abort().catch((error) => {
        console.warn("expired multipart abort failed", {
          uploadSessionId: session.id,
          error,
        });
      });
    }
    await markUploadFailedAndDeleteObject(env, session, file, "expired", "deleted");
  }
}

async function expireUrlImportSessions(env: Env) {
  const current = now();
  const database = createDb(env);
  const imports = await database
    .select()
    .from(dbSchema.urlImportSessions)
    .where(
      and(
        sql`${dbSchema.urlImportSessions.status} IN ('queued', 'importing')`,
        sql`${dbSchema.urlImportSessions.expiresAt} <= ${current}`
      )
    )
    .limit(100);
  for (const importSession of imports) {
    await markUrlImportFailed(env, importSession, {
      status: "expired",
      errorCode: "expired",
      errorMessage: "URL import session expired",
    });
  }
}

export default {
  async fetch(request: Request, env: Env, executionCtx: ExecutionContext) {
    const canonicalBaseUrl = appEnv(env).baseUrl;
    if (canonicalBaseUrl.startsWith("https://")) {
      const canonicalUrl = new URL(canonicalBaseUrl);
      const requestUrl = new URL(request.url);
      if (
        requestUrl.hostname === `www.${canonicalUrl.hostname}` &&
        requestUrl.hostname !== canonicalUrl.hostname
      ) {
        requestUrl.protocol = canonicalUrl.protocol;
        requestUrl.hostname = canonicalUrl.hostname;
        return Response.redirect(requestUrl.toString(), 308);
      }
    }
    return app.fetch(request, env, executionCtx);
  },
  async queue(batch: MessageBatch<unknown>, env: Env) {
    for (const message of batch.messages) {
      try {
        const payload = message.body as { fileId?: string; importSessionId?: string };
        if (payload.importSessionId) {
          await processUrlImportJob(env, payload.importSessionId);
          message.ack();
          continue;
        }
        if (!payload.fileId) {
          message.ack();
          continue;
        }
        await processPreviewJob(env, payload.fileId);
        message.ack();
      } catch (error) {
        const payload = message.body as { importSessionId?: string };
        console.error("queue failure", { error });
        if (payload.importSessionId) {
          const action = await recordUrlImportAttempt(env, payload.importSessionId, error);
          if (action === "failed") {
            message.ack();
            continue;
          }
          message.retry({ delaySeconds: 60 });
          continue;
        }
        message.retry();
      }
    }
  },
  async scheduled(_controller: ScheduledController, env: Env) {
    await expirePackages(env);
    await expireUploadSessions(env);
    await expireUrlImportSessions(env);
  },
} satisfies ExportedHandler<Env>;
