import { describe, expect, it } from "vitest";
import {
  buildArchivePreviewKey,
  buildObjectKey,
  buildPreviewKey,
  inferMimeType,
  isBinaryLike,
  isValidUploadType,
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
