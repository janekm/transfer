import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { uploadSessions } from "../src/db/schema";
import { createFileShareToken, signFileSharePayload, verifyFileShareToken } from "../src/lib/share-links";
import {
  buildUploadPartPlan,
  expectedLegacyPartSize,
  validateCompletedParts,
} from "../src/lib/uploads";
import {
  buildArchivePreviewKey,
  buildObjectKey,
  buildPreviewKey,
  inferMimeType,
  isBinaryLike,
  isValidUploadType,
  randomCode,
  safeObjectName,
  sniffSignature,
} from "../src/lib/utils";

describe("file naming", () => {
  it("sanitizes filenames for object storage", () => {
    expect(safeObjectName("Q1 review / draft?.zip")).toBe("Q1-review-draft-.zip");
    expect(buildObjectKey("pkg_1", "file_1", "hello world.png")).toBe(
      "packages/pkg_1/files/file_1/original/hello-world.png"
    );
    expect(buildPreviewKey("pkg_1", "file_1")).toBe(
      "packages/pkg_1/files/file_1/preview/thumb.webp"
    );
    expect(buildPreviewKey("pkg_1", "file_1", "png")).toBe(
      "packages/pkg_1/files/file_1/preview/thumb.png"
    );
    expect(buildArchivePreviewKey("pkg_1", "file_1", "arch_1")).toBe(
      "packages/pkg_1/files/file_1/archive/arch_1/preview/thumb.webp"
    );
    expect(buildArchivePreviewKey("pkg_1", "file_1", "arch_1", "png")).toBe(
      "packages/pkg_1/files/file_1/archive/arch_1/preview/thumb.png"
    );
  });
});

describe("mime inference and signatures", () => {
  it("infers mime types from filenames when none are provided", () => {
    expect(inferMimeType("notes.txt")).toBe("text/plain");
    expect(inferMimeType("photo.webp")).toBe("image/webp");
  });

  it("detects common signatures", () => {
    expect(sniffSignature(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(
      sniffSignature(
        Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
      )
    ).toBe("image/webp");
    expect(sniffSignature(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toBe("application/zip");
  });

  it("rejects obvious mismatches while allowing image family matches", () => {
    expect(isValidUploadType("archive.zip", "application/zip", "application/zip")).toBe(true);
    expect(isValidUploadType("photo.jpg", "image/jpeg", "image/png")).toBe(true);
    expect(isValidUploadType("photo.jpg", "image/jpeg", "application/zip")).toBe(false);
  });
});

describe("text sniffing", () => {
  it("treats null bytes and control-heavy data as binary", () => {
    expect(isBinaryLike(Uint8Array.from([0, 1, 2, 3, 4]))).toBe(true);
    expect(isBinaryLike(new TextEncoder().encode("plain text file"))).toBe(false);
  });
});

describe("auth codes", () => {
  it("generates six digit numeric codes", () => {
    for (let index = 0; index < 100; index += 1) {
      expect(randomCode()).toMatch(/^\d{6}$/);
    }
  });
});

describe("signed file share links", () => {
  const secret = "test-secret";
  const currentTime = 1_000_000;

  it("round trips a valid token", async () => {
    const token = await createFileShareToken(secret, {
      fileId: "file_1",
      packageId: "pkg_1",
      currentTime,
      ttlMs: 60_000,
    });
    await expect(verifyFileShareToken(secret, token, currentTime + 1)).resolves.toMatchObject({
      fileId: "file_1",
      packageId: "pkg_1",
      v: 1,
    });
  });

  it("creates non-expiring tokens by default", async () => {
    const token = await createFileShareToken(secret, {
      fileId: "file_1",
      packageId: "pkg_1",
      currentTime,
    });
    await expect(
      verifyFileShareToken(secret, token, currentTime + 10 * 365 * 24 * 60 * 60 * 1000)
    ).resolves.toMatchObject({
      fileId: "file_1",
      packageId: "pkg_1",
      exp: null,
    });
  });

  it("rejects tampered payloads", async () => {
    const token = await createFileShareToken(secret, {
      fileId: "file_1",
      packageId: "pkg_1",
      currentTime,
      ttlMs: 60_000,
    });
    const [payload, signature] = token.split(".");
    const tampered = `${payload?.replace(/.$/, payload.endsWith("A") ? "B" : "A")}.${signature}`;
    await expect(verifyFileShareToken(secret, tampered, currentTime + 1)).resolves.toBeNull();
  });

  it("rejects expired tokens", async () => {
    const token = await signFileSharePayload(secret, {
      v: 1,
      fileId: "file_1",
      packageId: "pkg_1",
      iat: currentTime,
      exp: currentTime + 10,
      nonce: "nonce",
    });
    await expect(verifyFileShareToken(secret, token, currentTime + 11)).resolves.toBeNull();
  });
});

describe("upload part validation", () => {
  it("builds multipart plans at the threshold boundary", () => {
    expect(buildUploadPartPlan(100, 100)).toEqual([
      { partNumber: 1, offset: 0, sizeBytes: 100 },
    ]);
    expect(buildUploadPartPlan(101, 100)).toEqual([
      { partNumber: 1, offset: 0, sizeBytes: 100 },
      { partNumber: 2, offset: 100, sizeBytes: 1 },
    ]);
  });

  it("validates exact completed multipart parts", () => {
    expect(
      validateCompletedParts(
        [
          { partNumber: 2, etag: "etag-2" },
          { partNumber: 1, etag: "etag-1" },
        ],
        2
      )
    ).toEqual([
      { partNumber: 1, etag: "etag-1" },
      { partNumber: 2, etag: "etag-2" },
    ]);
    expect(() => validateCompletedParts([{ partNumber: 1, etag: "etag-1" }], 2)).toThrow(
      "Missing uploaded parts"
    );
    expect(() =>
      validateCompletedParts(
        [
          { partNumber: 1, etag: "etag-1" },
          { partNumber: 1, etag: "etag-1b" },
        ],
        2
      )
    ).toThrow("Duplicate uploaded part");
    expect(() =>
      validateCompletedParts(
        [
          { partNumber: 1, etag: "etag-1" },
          { partNumber: 3, etag: "etag-3" },
        ],
        2
      )
    ).toThrow("Invalid uploaded part");
  });

  it("computes expected legacy part sizes", () => {
    expect(
      expectedLegacyPartSize({
        fileSizeBytes: 250,
        partSizeBytes: 100,
        totalParts: 3,
        partNumber: 3,
      })
    ).toBe(50);
    expect(
      expectedLegacyPartSize({
        fileSizeBytes: 250,
        partSizeBytes: 100,
        totalParts: 3,
        partNumber: 4,
      })
    ).toBeNull();
  });
});

describe("migration and schema", () => {
  it("adds upload session columns and hot path indexes", () => {
    const migration = readFileSync(resolve("migrations/0002_upload_indexes.sql"), "utf8");
    expect(migration).toContain("ADD COLUMN upload_method");
    expect(migration).toContain("ADD COLUMN upload_url_expires_at");
    for (const indexName of [
      "idx_owner_sessions_token_hash",
      "idx_auth_codes_email_created_at",
      "idx_packages_status_expires_at",
      "idx_files_package_deleted_created",
      "idx_upload_sessions_status_expires",
      "idx_archive_entries_parent_sort",
      "idx_package_events_package_created",
    ]) {
      expect(migration).toContain(indexName);
    }
    expect(uploadSessions.uploadMethod).toBeDefined();
    expect(uploadSessions.uploadUrlExpiresAt).toBeDefined();
  });
});
