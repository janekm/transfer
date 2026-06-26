import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Copy,
  Download,
  FolderOpen,
  Home,
  Lock,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { getIcon as getMaterialFileIcon } from "material-file-icons";
import type {
  CreatePackageResponse,
  PackageDetailDto,
  PackageSummaryDto,
  PackagesListResponse,
  RecipientViewResponse,
  SessionPayload,
  SessionResponse,
  UploadStartResponse,
} from "../lib/shared";

type UploadProgressState = {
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

function fetchJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  return fetch(input, { credentials: "same-origin", ...init }).then(async (response) => {
    if (!response.ok) {
      const errorBody = (await response
        .json()
        .catch(() => ({ error: response.statusText }))) as { error?: string };
      throw new Error(errorBody.error || "Request failed");
    }
    return response.json() as Promise<T>;
  });
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(value: number): string {
  return new Date(value).toLocaleString();
}

function formatShortDate(value: number): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function initials(value?: string) {
  const words = (value || "JT")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2);
  return words.map((word) => word[0]?.toUpperCase() ?? "").join("") || "JT";
}

function revokeUploadPreview(upload?: Pick<UploadProgressState, "previewUrl">) {
  if (upload?.previewUrl) {
    URL.revokeObjectURL(upload.previewUrl);
  }
}

async function uploadFiles(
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
      await uploadSingleFile(
        packageId,
        currentUpload.file,
        currentUpload.key,
        recipientToken,
        setUploads
      );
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
    setUploads((current) =>
      current.map((item) =>
        item.key === key ? { ...item, status: "uploading", progress: 0.02 } : item
      )
    );
    if (start.mode === "single") {
      const uploadUrl = new URL(`/api/uploads/${start.uploadSessionId}/part/1`, window.location.origin);
      if (recipientToken) {
        uploadUrl.searchParams.set("recipientToken", recipientToken);
      }
      const response = await fetch(uploadUrl, {
        method: "PUT",
        body: file,
        credentials: "same-origin",
      });
      if (!response.ok) {
        const errorBody = (await response
          .json()
          .catch(() => ({ error: response.statusText }))) as { error?: string };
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
        const response = await fetch(uploadUrl, {
          method: "PUT",
          body: chunk,
          credentials: "same-origin",
        });
        if (!response.ok) {
          const errorBody = (await response
            .json()
            .catch(() => ({ error: "Upload failed" }))) as { error?: string };
          throw new Error(errorBody.error || "Upload failed");
        }
        setUploads((current) =>
          current.map((item) =>
            item.key === key
              ? {
                  ...item,
                  progress: Math.min(0.9, ((part + 1) / start.totalParts) * 0.9),
                }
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
      current.map((item) =>
        item.key === key ? { ...item, status: "processing", progress: 0.97 } : item
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    setUploads((current) =>
      current.map((item) =>
        item.key === key ? { ...item, status: "done", progress: 1 } : item
      )
    );
    window.setTimeout(() => {
      setUploads((current) =>
        current.map((item) => (item.key === key ? { ...item, fading: true } : item))
      );
      window.setTimeout(() => {
        setUploads((current) => {
          const completedUpload = current.find((item) => item.key === key);
          revokeUploadPreview(completedUpload);
          return current.filter((item) => item.key !== key);
        });
      }, UPLOAD_DONE_FADE_MS);
    }, UPLOAD_DONE_VISIBLE_MS);
  } catch (error) {
    setUploads((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              status: "failed",
              error: error instanceof Error ? error.message : "Upload failed",
            }
          : item
      )
    );
  }
}

function StatusChip(props: { status: string }) {
  const value = props.status.toLowerCase();
  const tone =
    value === "open" || value === "ready"
      ? "ok"
      : value === "processing" || value === "queued" || value === "uploading"
        ? "hold"
        : value === "closed" || value === "expired" || value === "failed" || value === "deleted"
          ? "crit"
          : "neutral";
  return <span className={`status-chip status-chip--${tone}`}>{props.status}</span>;
}

function LoginView(props: { onAuthenticated: (session: SessionPayload) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitingForCode, setWaitingForCode] = useState(false);

  async function requestCode() {
    setError(null);
    const response = await fetchJson<{ sent: boolean; devCode?: string }>("/api/auth/request-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email || undefined }),
    });
    setWaitingForCode(true);
    setMessage(
      response.devCode
        ? `Code sent. Dev fallback code: ${response.devCode}`
        : "Code sent. Check your inbox."
    );
  }

  async function verifyCode() {
    setError(null);
    const response = await fetchJson<SessionResponse>("/api/auth/verify-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email || undefined, code }),
    });
    props.onAuthenticated(response.session);
    window.history.replaceState(null, "", "/app");
  }

  return (
    <div className="login-split">
      <section className="login-brand">
        <div>
          <div className="side__brand login-brand__header">
            <div className="side__logo">J</div>
            <div className="side__name">
              JTransfer
              <small>Cloudflare-native transfer ledger</small>
            </div>
          </div>
          <div className="hero__kicker">
            <span className="dot" />
            Passwordless owner access
          </div>
          <h2>
            Sign in with a <em>6-digit</em> code.
          </h2>
          <p>
            Create a package, upload your files, and hand the recipient a working upload link.
            No password resets, no recipient accounts, no ceremony.
          </p>
        </div>

        <div className="login-testimonials">
          <div className="testimonial">
            <p>Single package in, two-way file exchange out. That is the whole product, and it should stay that simple.</p>
            <footer>
              <span className="av">JT</span>
              JTransfer operator notes
            </footer>
          </div>
          <div className="testimonial">
            <p>Recipient uploads, owner uploads, previews, and zip download all inside one workspace.</p>
            <footer>
              <span className="av">CF</span>
              Cloudflare-first stack
            </footer>
          </div>
        </div>
      </section>

      <section className="login-form-wrap">
        <div className="login-form">
          <div className="side__brand login-form__brand">
            <div className="side__logo">J</div>
            <div className="side__name">Sign in to JTransfer</div>
          </div>
          <h3>
            Owner <em>workspace</em> access.
          </h3>
          <p className="sub">
            {waitingForCode
              ? "Enter the latest 6-digit code from your inbox."
              : "Request a fresh sign-in code for the configured owner email."}
          </p>

          <label className="field">
            <span>Email</span>
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="owner@example.com"
              type="email"
            />
          </label>

          {waitingForCode ? (
            <label className="field">
              <span>6-digit code</span>
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                className="code-input"
              />
            </label>
          ) : null}

          <button
            className="primary-submit"
            onClick={() =>
              (waitingForCode ? verifyCode() : requestCode()).catch((requestError: Error) =>
                setError(requestError.message)
              )
            }
          >
            {waitingForCode ? "Verify & continue →" : "Send code →"}
          </button>

          <div className="login-foot">
            <span>{waitingForCode ? "Need a fresh code?" : "Email delivery uses Resend."}</span>
            {waitingForCode ? (
              <button className="text-link" onClick={() => requestCode().catch((requestError: Error) => setError(requestError.message))}>
                Resend code
              </button>
            ) : null}
          </div>

          {message ? <p className="hint success">{message}</p> : null}
          {error ? <p className="hint error">{error}</p> : null}
        </div>
      </section>
    </div>
  );
}

function DashboardView(props: { onOpenPackage: (packageId: string) => void }) {
  const [packages, setPackages] = useState<PackageSummaryDto[]>([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const response = await fetchJson<PackagesListResponse>("/api/packages");
      setPackages(response.packages);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load packages");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!createModalOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCreateModalOpen(false);
        setError(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [createModalOpen]);

  async function createPackage() {
    if (!title.trim()) {
      setError("Title is required");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const response = await fetchJson<CreatePackageResponse>("/api/packages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: title.trim() }),
      });
      setTitle("");
      setCreateModalOpen(false);
      await load();
      props.onOpenPackage(response.package.id);
    } finally {
      setCreating(false);
    }
  }

  const openPackages = packages.filter((pkg) => pkg.status === "open");
  const closedPackages = packages.filter((pkg) => pkg.status === "closed" || pkg.status === "expired");
  const totalStorageBytes = packages.reduce((sum, pkg) => sum + pkg.storageBytes, 0);
  const totalRecipientFiles = packages.reduce((sum, pkg) => sum + pkg.topLevelFileCount, 0);

  return (
    <div className="page">
      <section className="hero">
        <div className="hero__text">
          <div className="hero__kicker">
            <span className="dot" />
            Workspace overview
          </div>
          <h1>
            Move files through a <em>single</em> workspace.
          </h1>
          <p>
            Create a titled package, upload what you need, share the recipient link, and let both
            sides work in the same exchange history. Everything here is live against your Cloudflare
            worker.
          </p>
          <div className="cta-row">
            <button
              className="btn btn--primary"
              onClick={() => {
                setError(null);
                setCreateModalOpen(true);
              }}
            >
              Create package
            </button>
          </div>
        </div>
        <div className="hero__stat">
          <div className="stat">
            <div className="stat__label">Packages</div>
            <div className="stat__val">{packages.length}</div>
            <div className="stat__change">{openPackages.length} open right now</div>
          </div>
          <div className="stat">
            <div className="stat__label">Storage</div>
            <div className="stat__val">{formatBytes(totalStorageBytes)}</div>
            <div className="stat__change">{totalRecipientFiles} files tracked</div>
          </div>
          <div className="stat">
            <div className="stat__label">Closed</div>
            <div className="stat__val">{closedPackages.length}</div>
            <div className="stat__change">expired + closed</div>
          </div>
          <div className="stat">
            <div className="stat__label">Latest</div>
            <div className="stat__val">{packages[0] ? formatShortDate(packages[0].createdAt) : "—"}</div>
            <div className="stat__change">{packages[0]?.title ?? "No packages yet"}</div>
          </div>
        </div>
      </section>

      <section className="activity activity--wide">
        <h3>
          Recent packages
          <span>{loading ? "syncing…" : `${packages.length} total`}</span>
        </h3>
        {packages.length === 0 && !loading ? <p className="empty-state">No packages yet.</p> : null}
        {packages.map((pkg) => (
          <button
            key={pkg.id}
            className="activity__row activity__row--button"
            onClick={() => props.onOpenPackage(pkg.id)}
          >
            <span className={`activity__dot ${pkg.status === "open" ? "" : pkg.status === "closed" ? "w" : "c"}`} />
            <span className="activity__text">
              <b>{pkg.title}</b> · {pkg.topLevelFileCount} files · {formatBytes(pkg.storageBytes)}
            </span>
            <span className="activity__time">{formatShortDate(pkg.createdAt)}</span>
          </button>
        ))}
      </section>

      {createModalOpen ? (
        <div
          className="modal-backdrop"
          onClick={() => {
            setCreateModalOpen(false);
            setError(null);
          }}
        >
          <div className="modal-panel" onClick={(event) => event.stopPropagation()}>
            <div className="modal-panel__head">
              <div>
                <p className="modal-panel__eyebrow">New workspace</p>
                <h2>Create package</h2>
              </div>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setCreateModalOpen(false);
                  setError(null);
                }}
              >
                Close
              </button>
            </div>
            <p className="page__sub">
              Give the exchange a title and drop straight into the shared workspace.
            </p>
            <form
              className="modal-form"
              onSubmit={(event) => {
                event.preventDefault();
                createPackage().catch((createError: Error) => setError(createError.message));
              }}
            >
              <label className="field">
                <span>Title</span>
                <input
                  id="create-package-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Q2 campaign review"
                  autoFocus
                />
              </label>
              {error ? <p className="hint error">{error}</p> : null}
              <div className="modal-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setCreateModalOpen(false);
                    setError(null);
                  }}
                >
                  Cancel
                </button>
                <button className="btn btn--primary" type="submit" disabled={creating}>
                  {creating ? "Creating…" : "Create package"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function UploadQueue(props: { uploads: UploadProgressState[] }) {
  const [collapsed, setCollapsed] = useState(false);

  if (props.uploads.length === 0) {
    return null;
  }

  const activeUploads = props.uploads.filter((upload) => upload.status !== "failed").length;
  const averageProgress =
    props.uploads.reduce((sum, upload) => sum + upload.progress, 0) / Math.max(props.uploads.length, 1);
  const totalBytes = props.uploads.reduce((sum, upload) => sum + upload.sizeBytes, 0);
  const uploadedBytes = props.uploads.reduce(
    (sum, upload) => sum + upload.sizeBytes * upload.progress,
    0
  );

  return (
    <div className={`upload-popover${collapsed ? " is-collapsed" : ""}`}>
      <button className="upload-popover__head" type="button" onClick={() => setCollapsed((value) => !value)}>
        <div>
          <h3>Uploading files</h3>
          <div className="upload-popover__summary">
            <span>{props.uploads.length} files</span>
            <span>·</span>
            <span>
              {formatBytes(uploadedBytes)} of {formatBytes(totalBytes)}
            </span>
            <span>·</span>
            <span>{activeUploads} active</span>
          </div>
        </div>
        <div className="upload-popover__meta">
          <strong>{Math.round(averageProgress * 100)}%</strong>
          <span className="upload-popover__toggle">{collapsed ? "▴" : "▾"}</span>
        </div>
      </button>

      {!collapsed ? (
        <div className="upload-popover__body">
          <div className="upload-popover__bar">
            <i style={{ width: `${Math.max(6, Math.round(averageProgress * 100))}%` }} />
          </div>

          <div className="upload-popover__list">
            {props.uploads.map((upload) => (
              <div key={upload.key} className={`upload-item${upload.fading ? " is-fading" : ""}`}>
                <div className="upload-item__thumb">
                  {upload.previewUrl ? (
                    <img src={upload.previewUrl} alt="" />
                  ) : (
                    <span>{upload.fileName.split(".").pop()?.slice(0, 3).toUpperCase() ?? "FILE"}</span>
                  )}
                </div>
                <div className="upload-item__main">
                  <div className="upload-item__title">{upload.fileName}</div>
                  <div className="upload-item__sub">
                    {formatBytes(upload.sizeBytes * upload.progress)} of {formatBytes(upload.sizeBytes)}
                    <span>·</span>
                    <span>{upload.status}</span>
                  </div>
                  <div className="upload-item__bar">
                    <i style={{ width: `${Math.round(upload.progress * 100)}%` }} />
                  </div>
                  {upload.error ? <p className="hint error">{upload.error}</p> : null}
                </div>
                <div className="upload-item__pct">{Math.round(upload.progress * 100)}%</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FileThumbnail(props: { file: PackageDetailDto["files"][number] }) {
  if (props.file.previewUrl) {
    return <img className="preview-image" src={props.file.previewUrl} alt={props.file.displayName} />;
  }
  return <div className="preview-fallback">{props.file.previewStatus === "failed" ? "FAILED" : props.file.previewStatus.toUpperCase()}</div>;
}

const GENERIC_MIME_TYPES = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/binary",
  "application/x-binary",
]);

const MIME_TO_ICON_EXTENSION: Record<string, string> = {
  "application/x-7z-compressed": "7z",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "application/x-rar-compressed": "rar",
  "application/vnd.rar": "rar",
  "application/x-tar": "tar",
  "application/gzip": "gz",
  "application/x-gzip": "gz",
  "application/x-bzip2": "bz2",
  "application/x-xz": "xz",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/rtf": "rtf",
  "application/json": "json",
  "application/ld+json": "json",
  "application/xml": "xml",
  "application/yaml": "yaml",
  "application/x-yaml": "yaml",
  "application/javascript": "js",
  "text/javascript": "js",
  "application/typescript": "ts",
  "text/typescript": "ts",
  "text/tsx": "tsx",
  "text/jsx": "jsx",
  "text/css": "css",
  "text/html": "html",
  "text/markdown": "md",
  "text/csv": "csv",
  "text/plain": "txt",
  "text/xml": "xml",
  "text/yaml": "yaml",
  "text/x-c": "c",
  "text/x-c++": "cpp",
  "text/x-csrc": "c",
  "text/x-chdr": "h",
  "text/x-c++src": "cpp",
  "text/x-c++hdr": "hpp",
  "text/x-java-source": "java",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/heic": "heic",
  "image/heif": "heif",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
};

function normalizeExtension(value: string | false | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase().replace(/^\./, "");
  return normalized || null;
}

function mimeToIconExtension(mimeType: string): string | null {
  if (GENERIC_MIME_TYPES.has(mimeType)) {
    return null;
  }

  const mapped = normalizeExtension(MIME_TO_ICON_EXTENSION[mimeType]);
  if (mapped) {
    return mapped;
  }

  const [group, rawSubtype] = mimeType.split("/");
  const subtype = normalizeExtension(rawSubtype?.split(/[+;]+/)[0]);
  if (!group || !subtype) {
    return null;
  }

  if (group === "image" || group === "audio" || group === "video" || group === "text") {
    return subtype;
  }

  if (!subtype.includes(".") && !subtype.startsWith("vnd.") && !subtype.startsWith("x-")) {
    return subtype;
  }

  return null;
}

function fileIconLookupName(file: PackageDetailDto["files"][number]) {
  const mimeType = file.mimeType.trim().toLowerCase();
  const mimeExtension = mimeToIconExtension(mimeType);
  if (mimeExtension) {
    return `file.${mimeExtension}`;
  }

  const displayName = file.displayName.trim();
  if (displayName) {
    return displayName;
  }

  const extension = normalizeExtension(file.extension);
  if (extension) {
    return `file.${extension}`;
  }

  return file.fileKind === "archive" ? "file.zip" : "file";
}

function FileTypeIcon(props: { file: PackageDetailDto["files"][number] }) {
  const icon = getMaterialFileIcon(fileIconLookupName(props.file));
  return <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon.svg }} />;
}

type ActionIconKind = "upload" | "copy" | "rotate" | "download" | "close" | "delete";

const ACTION_ICONS: Record<ActionIconKind, LucideIcon> = {
  upload: Upload,
  copy: Copy,
  rotate: RotateCw,
  download: Download,
  close: Lock,
  delete: Trash2,
};

function ActionIcon(props: { kind: ActionIconKind }) {
  const Icon = ACTION_ICONS[props.kind];
  return <Icon aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />;
}

function IconActionButton(props: {
  label: string;
  kind: ActionIconKind;
  danger?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const className = `icon-action${props.danger ? " is-danger" : ""}`;
  if (props.href) {
    return (
      <a className={className} href={props.href} data-tooltip={props.label} aria-label={props.label}>
        <ActionIcon kind={props.kind} />
      </a>
    );
  }
  return (
    <button
      className={className}
      type="button"
      onClick={props.onClick}
      data-tooltip={props.label}
      aria-label={props.label}
    >
      <ActionIcon kind={props.kind} />
    </button>
  );
}

function PackageView(props: {
  package: PackageDetailDto;
  recipientToken: string | null;
  ownerMode: boolean;
  viewerLabel: string;
  onRefresh: () => Promise<void>;
}) {
  const [uploads, setUploads] = useState<UploadProgressState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [revealingIds, setRevealingIds] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousFilesRef = useRef<Map<string, { status: string; previewStatus: string }>>(new Map());

  useEffect(() => {
    const hasActiveUploads = uploads.some((upload) =>
      ["pending", "uploading", "processing"].includes(upload.status)
    );
    const hasServerSideProcessing = props.package.files.some(
      (file) =>
        file.status === "processing" || file.previewStatus === "queued" || file.previewStatus === "processing"
    );
    if (!hasActiveUploads && !hasServerSideProcessing) {
      return;
    }
    void props.onRefresh();
    const intervalId = window.setInterval(() => {
      void props.onRefresh();
    }, 1500);
    return () => window.clearInterval(intervalId);
  }, [props.onRefresh, props.package.files, uploads]);

  useEffect(() => {
    const previousFiles = previousFilesRef.current;
    const nextFiles = new Map<string, { status: string; previewStatus: string }>();
    const idsToReveal = props.package.files
      .filter((file) => {
        const previousState = previousFiles.get(file.id);
        nextFiles.set(file.id, { status: file.status, previewStatus: file.previewStatus });
        if (!previousState) {
          return file.status === "ready" || file.previewStatus === "ready";
        }
        const becameReady =
          previousState.status !== "ready" &&
          previousState.previewStatus !== "ready" &&
          (file.status === "ready" || file.previewStatus === "ready");
        return becameReady;
      })
      .map((file) => file.id);

    previousFilesRef.current = nextFiles;

    if (idsToReveal.length === 0) {
      return;
    }

    setRevealingIds((current) => Array.from(new Set([...current, ...idsToReveal])));
    const timeoutId = window.setTimeout(() => {
      setRevealingIds((current) => current.filter((id) => !idsToReveal.includes(id)));
    }, 1400);

    return () => window.clearTimeout(timeoutId);
  }, [props.package.files]);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList?.length) {
      return;
    }
    await uploadFiles(props.package.id, fileList, props.recipientToken, setUploads);
    await props.onRefresh();
  }

  async function handleDroppedFiles(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragActive(false);
    await handleFiles(event.dataTransfer.files);
  }

  function handleDragState(event: React.DragEvent<HTMLElement>, active: boolean) {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    setDragActive(active);
  }

  async function deleteFile(fileId: string) {
    await fetchJson(`/api/files/${fileId}`, { method: "DELETE" });
    await props.onRefresh();
  }

  async function closePackage() {
    await fetchJson(`/api/packages/${props.package.id}/close`, { method: "POST" });
    await props.onRefresh();
  }

  async function rotateLink() {
    const response = await fetchJson<{ package: PackageSummaryDto }>(
      `/api/packages/${props.package.id}/rotate-link`,
      { method: "POST" }
    );
    await navigator.clipboard.writeText(response.package.recipientLink);
    await props.onRefresh();
  }

  const visibleFiles = props.package.files;

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="page page--package">
      <div className="workspace-header">
        <div className="search workspace-search">
          <Search aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
          <input placeholder={`Search in ${props.package.title}…`} />
        </div>
        <div className="workspace-header__actions">
          <IconActionButton label="Add files" kind="upload" onClick={openFilePicker} />
          {props.ownerMode ? (
            <>
              <IconActionButton label="Copy link" kind="copy" onClick={() => navigator.clipboard.writeText(props.package.recipientLink)} />
              <IconActionButton label="Rotate link" kind="rotate" onClick={() => rotateLink().catch((rotateError: Error) => setError(rotateError.message))} />
              <IconActionButton label="Download package" kind="download" href={`/api/packages/${props.package.id}/download.zip`} />
              {props.package.status === "open" ? (
                <IconActionButton label="Close package" kind="close" danger onClick={() => closePackage().catch((closeError: Error) => setError(closeError.message))} />
              ) : null}
            </>
          ) : null}
          <button className="workspace-user" type="button">
            <span className="workspace-user__avatar">{initials(props.viewerLabel)}</span>
            <span className="workspace-user__label">
              {props.ownerMode ? props.viewerLabel : "Recipient access"}
            </span>
            <span className="workspace-user__chev">
              <ChevronDown aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            </span>
          </button>
        </div>
      </div>

      <UploadQueue uploads={uploads} />

      {error ? <p className="hint error">{error}</p> : null}

      <section
        className={`workspace-stage${dragActive ? " is-drag-active" : ""}`}
        onDragEnter={(event) => handleDragState(event, true)}
        onDragOver={(event) => handleDragState(event, true)}
        onDragLeave={(event) => {
          event.preventDefault();
          const nextTarget = event.relatedTarget;
          if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
            return;
          }
          setDragActive(false);
        }}
        onDrop={(event) => void handleDroppedFiles(event).catch((uploadError: Error) => setError(uploadError.message))}
      >
        <input
          ref={fileInputRef}
          className="workspace-stage__input"
          type="file"
          multiple
          onChange={(event) => void handleFiles(event.target.files).catch((uploadError: Error) => setError(uploadError.message))}
        />

          <div className="workspace-canvas">
            <div className="files-head">
              <div className="files-head__title">
                <span className="files-head__path">
                  <span>Packages</span>
                  <span>/</span>
                  <b>{props.package.title}</b>
                </span>
              </div>
            </div>

          <div className="files-big">
            {visibleFiles.map((file) => (
                <article
                  key={file.id}
                  className={`fb-card${revealingIds.includes(file.id) ? " is-revealing" : ""}`}
                >
                  <div className="fb-thumb">
                    <FileThumbnail file={file} />
                    <div className="fb-thumb__meta">
                      <span className="fb-thumb__icon fb-thumb__icon--type">
                        <FileTypeIcon file={file} />
                      </span>
                      <span className={`fb-thumb__role ${file.actorRole === "recipient" ? "rec" : ""}`}>
                        {file.actorRole === (props.ownerMode ? "owner" : "recipient") ? "You" : "Received"}
                      </span>
                    </div>
                    <span
                      className={`fb-thumb__status ${file.status === "ready" ? "ready" : file.status === "processing" ? "proc" : "q"}`}
                    >
                      <span className="dot" />
                      {file.status === "ready" ? "live" : file.status}
                    </span>
                    <div className="fb-thumb__actions">
                      <IconActionButton label="Download file" kind="download" href={file.downloadUrl} />
                      {props.ownerMode ? (
                        <IconActionButton
                          label="Delete file"
                          kind="delete"
                          danger
                          onClick={() => deleteFile(file.id).catch((deleteError: Error) => setError(deleteError.message))}
                        />
                      ) : null}
                    </div>
                  </div>
                  <div className="fb-body">
                    <div className="fb-name" tabIndex={0}>
                      <h4>{file.displayName}</h4>
                      <div className="fb-name__popover">
                        <div className="fb-name__row">
                          <span>Size</span>
                          <b>{formatBytes(file.sizeBytes)}</b>
                        </div>
                        <div className="fb-name__row">
                          <span>Type</span>
                          <b>{file.mimeType || file.extension || "file"}</b>
                        </div>
                        <div className="fb-name__row">
                          <span>Added</span>
                          <b>{formatShortDate(file.createdAt)}</b>
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
            ))}
            {visibleFiles.length === 0 ? (
              <button className="workspace-empty" type="button" onClick={openFilePicker}>
                <div className="workspace-empty__icon">
                  <Upload aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                </div>
                <strong>No files yet</strong>
                <span>Drop files here or click to upload into the package.</span>
              </button>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

function OwnerShell(props: {
  children: React.ReactNode;
  session: SessionPayload;
  current: "home" | "package";
  currentTitle: string;
}) {
  return (
    <div className="shell">
      <aside className="side">
        <div className="side__brand">
          <div className="side__logo">J</div>
          <div className="side__name">
            JTransfer
            <small>ledger workspace</small>
          </div>
        </div>

        <div className="side__ws">
          <div className="side__ws-left">
            <div className="ws-sq">{initials(props.session.email).slice(0, 1)}</div>
            <div className="side__ws-name">Owner workspace</div>
          </div>
          <span className="side__ws-ch">
            <ChevronDown aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
          </span>
        </div>

        <div className="side__group">
          <div className="side__label">Workspace</div>
          <a className={`side__item ${props.current === "home" ? "is-current" : ""}`} href="/app">
            <Home className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Home
          </a>
          <a className={`side__item ${props.current === "package" ? "is-current" : ""}`} href={props.current === "package" ? window.location.pathname : "/app"}>
            <FolderOpen className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Package
          </a>
        </div>

        <div className="side__group">
          <div className="side__label">Actions</div>
          <a className="side__item" href="/app">
            <Plus className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            New package
          </a>
        </div>
      </aside>

      <div className="main">
        {props.current === "home" ? (
          <div className="topbar">
            <div className="crumbs">
              <span>Home</span>
            </div>
            <div className="topbar__actions">
              <div className="search">
                <Search aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                <input placeholder="Search packages, files…" />
                <span className="kbd">⌘K</span>
              </div>
            </div>
          </div>
        ) : null}
        {props.children}
      </div>
    </div>
  );
}

function RecipientShell(props: { children: React.ReactNode; title: string }) {
  return (
    <div className="shell shell--recipient">
      <aside className="side">
        <div className="side__brand">
          <div className="side__logo">J</div>
          <div className="side__name">
            JTransfer
            <small>recipient workspace</small>
          </div>
        </div>
        <div className="side__group">
          <div className="side__label">Access</div>
          <div className="side__item is-current">
            <FolderOpen className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            {props.title}
          </div>
        </div>
      </aside>
      <div className="main">
        {props.children}
      </div>
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<SessionPayload>({ authenticated: false });
  const [loading, setLoading] = useState(true);
  const [packageDetail, setPackageDetail] = useState<PackageDetailDto | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const pathname = window.location.pathname;
  const ownerPackageId = pathname.startsWith("/app/packages/") ? pathname.replace("/app/packages/", "") : null;
  const recipientToken = pathname.startsWith("/u/") ? pathname.replace("/u/", "") : null;
  const ownerDashboard = pathname === "/" || pathname === "/app";
  const loginRoute = pathname === "/login";

  async function loadSession() {
    const response = await fetchJson<SessionResponse>("/api/session");
    setSession(response.session);
    return response.session;
  }

  async function refreshPackage() {
    if (ownerPackageId) {
      const response = await fetchJson<{ package: PackageDetailDto }>(`/api/packages/${ownerPackageId}`);
      setPackageDetail(response.package);
      return;
    }
    if (recipientToken) {
      const response = await fetchJson<RecipientViewResponse>(`/api/recipient/${recipientToken}`);
      setPackageDetail(response.package);
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        const currentSession = await loadSession();
        if (pathname === "/") {
          window.history.replaceState(null, "", currentSession.authenticated ? "/app" : "/login");
        }
        if (ownerPackageId || recipientToken) {
          await refreshPackage();
        }
      } catch (error) {
        setRouteError(error instanceof Error ? error.message : "Failed to load application");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const content = (
    <>
      {routeError ? <div className="page"><p className="hint error">{routeError}</p></div> : null}

      {session.authenticated && ownerDashboard ? (
        <DashboardView
          onOpenPackage={(packageId) => {
            window.location.assign(`/app/packages/${packageId}`);
          }}
        />
      ) : null}

      {packageDetail ? (
        <PackageView
          package={packageDetail}
          recipientToken={recipientToken}
          ownerMode={!recipientToken}
          viewerLabel={recipientToken ? "Recipient" : session.email ?? "Owner"}
          onRefresh={refreshPackage}
        />
      ) : null}
    </>
  );

  if (loading) {
    return <div className="app-loading">Loading JTransfer…</div>;
  }

  if ((loginRoute || !session.authenticated) && !recipientToken) {
    return (
      <LoginView
        onAuthenticated={(nextSession) => {
          setSession(nextSession);
          window.location.assign("/app");
        }}
      />
    );
  }

  if (recipientToken) {
    return <RecipientShell title={packageDetail?.title ?? "Shared package"}>{content}</RecipientShell>;
  }

  return (
    <OwnerShell
      session={session}
      current={ownerDashboard ? "home" : "package"}
      currentTitle={packageDetail?.title ?? "Workspace"}
    >
      {content}
    </OwnerShell>
  );
}
