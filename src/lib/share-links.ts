import { hmacHex, now, randomToken } from "./utils";

export interface FileShareTokenPayload {
  v: 1;
  fileId: string;
  packageId: string;
  exp: number | null;
  iat: number;
  nonce: string;
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let result = 0;
  for (let index = 0; index < left.length; index += 1) {
    result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return result === 0;
}

export async function signFileSharePayload(
  secret: string,
  payload: FileShareTokenPayload
): Promise<string> {
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = await hmacHex(secret, encodedPayload);
  return `${encodedPayload}.${signature}`;
}

export async function createFileShareToken(
  secret: string,
  input: { fileId: string; packageId: string; currentTime?: number; ttlMs?: number | null }
): Promise<string> {
  const current = input.currentTime ?? now();
  return signFileSharePayload(secret, {
    v: 1,
    fileId: input.fileId,
    packageId: input.packageId,
    iat: current,
    exp: input.ttlMs === undefined || input.ttlMs === null ? null : current + input.ttlMs,
    nonce: randomToken(12),
  });
}

export async function verifyFileShareToken(
  secret: string,
  token: string,
  currentTime = now()
): Promise<FileShareTokenPayload | null> {
  const [encodedPayload, signature, extra] = token.split(".");
  if (!encodedPayload || !signature || extra !== undefined) {
    return null;
  }
  const expected = await hmacHex(secret, encodedPayload);
  if (!timingSafeEqual(expected, signature)) {
    return null;
  }
  const decoded = base64UrlDecode(encodedPayload);
  if (!decoded) {
    return null;
  }
  let parsed: Partial<FileShareTokenPayload>;
  try {
    parsed = JSON.parse(decoded) as Partial<FileShareTokenPayload>;
  } catch {
    return null;
  }
  if (
    parsed.v !== 1 ||
    typeof parsed.fileId !== "string" ||
    typeof parsed.packageId !== "string" ||
    (parsed.exp !== null && typeof parsed.exp !== "number") ||
    typeof parsed.iat !== "number" ||
    typeof parsed.nonce !== "string" ||
    (typeof parsed.exp === "number" && parsed.exp <= currentTime)
  ) {
    return null;
  }
  return parsed as FileShareTokenPayload;
}
