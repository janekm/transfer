import type { UploadStartResponse } from "../../lib/shared";
import { fetchJson } from "./format";

export type UploadProgressState = {
  key: string;
  fileName: string;
  sizeBytes: number;
  progress: number;
  status: "pending" | "uploading" | "processing" | "done" | "failed";
  error?: string;
  fading?: boolean;
  previewUrl?: string;
};

const MAX_PARALLEL_UPLOADS = 4;
const UPLOAD_DONE_VISIBLE_MS = 1200;
const UPLOAD_DONE_FADE_MS = 450;

function revokeUploadPreview(upload?: Pick<UploadProgressState, "previewUrl">) {
  if (upload?.previewUrl) {
    URL.revokeObjectURL(upload.previewUrl);
  }
}

export async function uploadFiles(
  packageId: string,
  files: FileList | File[],
  recipientToken: string | null,
  setUploads: (updater: (current: UploadProgressState[]) => UploadProgressState[]) => void
) {
  const queuedFiles = Array.from(files).map((file) => ({
    file,
    key: crypto.randomUUID(),
    previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
  }));
  setUploads((current) => [
    ...queuedFiles.map(({ file, key, previewUrl }) => ({
      key,
      fileName: file.name,
      sizeBytes: file.size,
      progress: 0,
      status: "pending" as const,
      previewUrl,
    })),
    ...current,
  ]);

  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(MAX_PARALLEL_UPLOADS, queuedFiles.length) }, async () => {
    while (nextIndex < queuedFiles.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const currentUpload = queuedFiles[currentIndex];
      if (!currentUpload) {
        return;
      }
      await uploadSingleFile(packageId, currentUpload.file, currentUpload.key, recipientToken, setUploads);
    }
  });

  await Promise.all(workers);
}

async function uploadSingleFile(
  packageId: string,
  file: File,
  key: string,
  recipientToken: string | null,
  setUploads: (updater: (current: UploadProgressState[]) => UploadProgressState[]) => void
) {
  let uploadSessionId: string | null = null;
  try {
    const start = await fetchJson<UploadStartResponse>(`/api/packages/${packageId}/uploads/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fileName: file.name,
        sizeBytes: file.size,
        mimeType: file.type || undefined,
        recipientToken: recipientToken ?? undefined,
      }),
    });
    uploadSessionId = start.uploadSessionId;
    setUploads((current) =>
      current.map((item) => (item.key === key ? { ...item, status: "uploading", progress: 0.02 } : item))
    );
    if (start.mode === "single") {
      const uploadUrl = new URL(`/api/uploads/${start.uploadSessionId}/part/1`, window.location.origin);
      if (recipientToken) {
        uploadUrl.searchParams.set("recipientToken", recipientToken);
      }
      const response = await fetch(uploadUrl, { method: "PUT", body: file, credentials: "same-origin" });
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({ error: response.statusText }))) as {
          error?: string;
        };
        throw new Error(errorBody.error || "Upload failed");
      }
      setUploads((current) =>
        current.map((item) => (item.key === key ? { ...item, progress: 0.88 } : item))
      );
    } else {
      for (let part = 0; part < start.totalParts; part += 1) {
        const chunk = file.slice(part * start.chunkSize, Math.min(file.size, (part + 1) * start.chunkSize));
        const uploadUrl = new URL(
          `/api/uploads/${start.uploadSessionId}/part/${part + 1}`,
          window.location.origin
        );
        if (recipientToken) {
          uploadUrl.searchParams.set("recipientToken", recipientToken);
        }
        const response = await fetch(uploadUrl, { method: "PUT", body: chunk, credentials: "same-origin" });
        if (!response.ok) {
          const errorBody = (await response.json().catch(() => ({ error: "Upload failed" }))) as {
            error?: string;
          };
          throw new Error(errorBody.error || "Upload failed");
        }
        setUploads((current) =>
          current.map((item) =>
            item.key === key
              ? { ...item, progress: Math.min(0.9, ((part + 1) / start.totalParts) * 0.9) }
              : item
          )
        );
      }
    }
    await fetchJson(`/api/uploads/${start.uploadSessionId}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recipientToken: recipientToken ?? undefined }),
    });
    setUploads((current) =>
      current.map((item) => (item.key === key ? { ...item, status: "processing", progress: 0.97 } : item))
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    setUploads((current) =>
      current.map((item) => (item.key === key ? { ...item, status: "done", progress: 1 } : item))
    );
    window.setTimeout(() => {
      setUploads((current) => current.map((item) => (item.key === key ? { ...item, fading: true } : item)));
      window.setTimeout(() => {
        setUploads((current) => {
          const completedUpload = current.find((item) => item.key === key);
          revokeUploadPreview(completedUpload);
          return current.filter((item) => item.key !== key);
        });
      }, UPLOAD_DONE_FADE_MS);
    }, UPLOAD_DONE_VISIBLE_MS);
  } catch (error) {
    if (uploadSessionId) {
      const abortUrl = new URL(`/api/uploads/${uploadSessionId}`, window.location.origin);
      if (recipientToken) {
        abortUrl.searchParams.set("recipientToken", recipientToken);
      }
      void fetch(abortUrl, { method: "DELETE", credentials: "same-origin" }).catch(() => undefined);
    }
    setUploads((current) =>
      current.map((item) =>
        item.key === key
          ? { ...item, status: "failed", error: error instanceof Error ? error.message : "Upload failed" }
          : item
      )
    );
  }
}
