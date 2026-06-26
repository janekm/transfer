import { lookup as lookupMimeType } from "mime-types";

export function now(): number {
  return Date.now();
}

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
}

export function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(raw, (value) => value.toString(16).padStart(2, "0")).join("");
}

export function randomCode(): string {
  const raw = new Uint32Array(1);
  crypto.getRandomValues(raw);
  return String(raw[0] % 1_000_000).padStart(6, "0");
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

export async function hmacHex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(signature), (value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function fileExtension(fileName: string): string {
  const pieces = fileName.toLowerCase().split(".");
  return pieces.length > 1 ? pieces.at(-1) ?? "" : "";
}

export function safeObjectName(fileName: string): string {
  return fileName
    .normalize("NFKC")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 180) || "file";
}

export function inferMimeType(fileName: string, provided?: string): string {
  if (provided && provided !== "application/octet-stream") {
    return provided;
  }
  return (lookupMimeType(fileName) || "application/octet-stream").toString();
}

export function buildRecipientLink(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/$/, "")}/u/${token}`;
}

export function buildObjectKey(packageId: string, fileId: string, fileName: string): string {
  return `packages/${packageId}/files/${fileId}/original/${safeObjectName(fileName)}`;
}

export function buildPreviewKey(packageId: string, fileId: string, extension = "webp"): string {
  return `packages/${packageId}/files/${fileId}/preview/thumb.${extension}`;
}

export function buildArchivePreviewKey(
  packageId: string,
  fileId: string,
  archiveEntryId: string,
  extension = "webp"
): string {
  return `packages/${packageId}/files/${fileId}/archive/${archiveEntryId}/preview/thumb.${extension}`;
}

export function isImageMimeType(mimeType: string, extension: string): boolean {
  return (
    mimeType.startsWith("image/") &&
    ["jpg", "jpeg", "png", "webp", "gif"].includes(extension)
  );
}

export function isZipFile(mimeType: string, extension: string): boolean {
  return (
    extension === "zip" ||
    mimeType === "application/zip" ||
    mimeType === "application/x-zip-compressed"
  );
}

export function isLikelyTextMimeType(mimeType: string, extension: string): boolean {
  return (
    mimeType.startsWith("text/") ||
    [
      "md",
      "txt",
      "json",
      "csv",
      "log",
      "xml",
      "yaml",
      "yml",
      "html",
      "css",
      "js",
      "ts",
      "tsx",
      "jsx",
    ].includes(extension)
  );
}

export function isBinaryLike(buffer: Uint8Array): boolean {
  let suspicious = 0;
  for (const value of buffer) {
    if (value === 0) {
      return true;
    }
    if (value < 7 || (value > 13 && value < 32)) {
      suspicious += 1;
    }
  }
  return suspicious > Math.max(4, Math.floor(buffer.length * 0.1));
}

export function sniffSignature(buffer: Uint8Array): string | null {
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return "image/gif";
  }
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "image/webp";
  }
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    return "application/zip";
  }
  return null;
}

export function isValidUploadType(fileName: string, mimeType: string, signature: string | null): boolean {
  const extension = fileExtension(fileName);
  if (signature && signature !== mimeType) {
    if (!(signature.startsWith("image/") && mimeType.startsWith("image/"))) {
      return signature === "application/zip" && isZipFile(mimeType, extension);
    }
  }
  return true;
}
