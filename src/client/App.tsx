import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Clock3,
  Copy,
  Download,
  LayoutGrid,
  FolderOpen,
  Home,
  Inbox,
  List,
  LogOut,
  Lock,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCw,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { getIcon as getMaterialFileIcon } from "material-file-icons";
import logoMarkUrl from "./assets/jtransfer-logo.png";
import type {
  ActivityResponse,
  CreatePackageResponse,
  FileShareLinkResponse,
  InboxResponse,
  PackageDetailDto,
  PackageSummaryDto,
  PackagesListResponse,
  RecipientViewResponse,
  SessionPayload,
  SessionResponse,
  UrlImportDto,
  UrlImportsResponse,
  UrlImportStartResponse,
  UploadStartResponse,
} from "../lib/shared";
import {
  copyText,
  fetchJson,
  formatBytes,
  formatDate,
  formatRelativeTime,
  formatShortDate,
  fileTypeLabel,
  initials,
} from "./lib/format";
import { uploadFiles, type UploadProgressState } from "./lib/upload";
import { PackageView } from "./views/package-view";

export type { UploadProgressState };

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

function BrandMark(props: { size?: number; className?: string }) {
  const size = props.size ?? 28;

  return (
    <span
      className={`brand-mark${props.className ? ` ${props.className}` : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img src={logoMarkUrl} alt="" width={size} height={size} />
    </span>
  );
}

const LANDING_PREVIEW_FILES = [
  { id: "1", name: "cover-hero.R01.tif", ext: "TIF", role: "you" as const },
  { id: "2", name: "notes-thread.md", ext: "MD", role: "them" as const },
  { id: "3", name: "rough-cut.mov", ext: "MOV", role: "you" as const },
  { id: "4", name: "brand-lockups.7z", ext: "7Z", role: "them" as const },
  { id: "5", name: "voiceover-v2.wav", ext: "WAV", role: "you" as const },
  { id: "6", name: "social-copy.txt", ext: "TXT", role: "them" as const },
];

function MockPreview() {
  return (
    <div className="mpv">
      <div className="mpv__bar">
        <div className="mpv__crumbs">
          Packages <span className="sep">/</span>
          <b>
            Q2 <em>campaign</em> review
          </b>
          <span className="chip chip--ok">
            <span className="dot" />
            Open
          </span>
        </div>
        <div className="mpv__bar-right">
          <span className="mpv__ic" />
          <span className="mpv__ic" />
          <span className="mpv__ic" />
          <span className="mpv__ic" />
        </div>
      </div>
      <div className="mpv__grid">
        {LANDING_PREVIEW_FILES.map((file) => (
          <div key={file.id} className="mpv__card">
            <div className="mpv__thumb">
              <div className={`mpv__art mpv__art--${file.ext.toLowerCase()}`} />
              <span className={`mpv__role ${file.role === "them" ? "rec" : ""}`}>
                {file.role === "you" ? "You" : "Them"}
              </span>
            </div>
            <div className="mpv__body">
              <div className="mpv__name">{file.name}</div>
              <div className="mpv__meta">{file.ext} · live preview</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LoginView(props: { onAuthenticated: (session: SessionPayload) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState(["", "", "", "", "", ""]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [waitingForCode, setWaitingForCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);

  function closeAuth() {
    setAuthOpen(false);
    setWaitingForCode(false);
    setCode(["", "", "", "", "", ""]);
    setMessage(null);
    setError(null);
    setSubmitting(false);
  }

  async function requestCode() {
    setError(null);
    setSubmitting(true);
    const response = await fetchJson<{ sent: boolean; devCode?: string }>("/api/auth/request-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email || undefined }),
    });
    setSubmitting(false);
    setWaitingForCode(true);
    setAuthOpen(true);
    setMessage(
      response.devCode
        ? `Code sent. Dev fallback code: ${response.devCode}`
        : "Code sent. Check your inbox."
    );
    window.setTimeout(() => codeRefs.current[0]?.focus(), 50);
  }

  async function verifyCode(overrideCode?: string) {
    setError(null);
    setSubmitting(true);
    const response = await fetchJson<SessionResponse>("/api/auth/verify-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email || undefined, code: overrideCode ?? code.join("") }),
    });
    setSubmitting(false);
    props.onAuthenticated(response.session);
    window.history.replaceState(null, "", "/app");
  }

  function handleCodeChange(index: number, value: string) {
    const digit = value.replace(/\D/g, "").slice(-1);
    const next = [...code];
    next[index] = digit;
    setCode(next);
    setError(null);
    if (digit && index < 5) {
      codeRefs.current[index + 1]?.focus();
    }
    const fullCode = next.join("");
    if (fullCode.length === 6 && !next.includes("") && !submitting) {
      void verifyCode(fullCode).catch((requestError: Error) => {
        setSubmitting(false);
        setError(requestError.message);
      });
    }
  }

  function handleCodeKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !code[index] && index > 0) {
      codeRefs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index > 0) {
      codeRefs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowRight" && index < 5) {
      codeRefs.current[index + 1]?.focus();
    }
  }

  function handleCodePaste(event: React.ClipboardEvent<HTMLDivElement>) {
    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);
    if (!pasted) {
      return;
    }
    event.preventDefault();
    const next = pasted.padEnd(6, "").split("").slice(0, 6);
    setCode(next);
    codeRefs.current[Math.min(Math.max(pasted.length - 1, 0), 5)]?.focus();
    if (pasted.length === 6 && !submitting) {
      void verifyCode(pasted).catch((requestError: Error) => {
        setSubmitting(false);
        setError(requestError.message);
      });
    }
  }

  return (
    <div className="opt opt-d">
      <div className="land land--bold">
      <header className="land__nav">
        <div className="land__mark">
          <BrandMark size={30} />
          <span className="land__mark-name">JTransfer</span>
        </div>
        <nav className="land__nav-right">
          <a href="/docs">
            Docs
          </a>
          <a href="/changelog">
            Changelog
          </a>
        </nav>
      </header>

      <main className="land__split">
        <section className="land__left">
          <div className="land__eyebrow">
            <span className="dot" />
            Simpler handoffs
          </div>
          <h1 className="land__h">
            File handoffs <em>that actually work.</em>
          </h1>
          <p className="land__sub">
            Titled packages, recipient links, shared history. End the &quot;did you get my
            file?&quot; thread.
          </p>

          <form
            className="land__auth"
            onSubmit={(event) => {
              event.preventDefault();
              void requestCode().catch((requestError: Error) => {
                setSubmitting(false);
                setAuthOpen(true);
                setError(requestError.message);
              });
            }}
          >
            <div className="land__field">
              <span className="land__field-label">Email</span>
              <input
                type="email"
                placeholder="you@studio.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <button className="btn btn--primary" type="submit" disabled={submitting}>
              {submitting ? "Sending…" : "Continue →"}
            </button>
          </form>
          <div className="land__note">Six-digit code · no password</div>
        </section>

        <section className="land__right">
          <figure className="land__preview land__preview--tall">
            <div className="land__preview-chrome">
              <span />
              <span />
              <span />
              <div className="land__preview-url">jtransfer.uk/p/q2-campaign-review</div>
            </div>
            <MockPreview />
          </figure>
        </section>
      </main>

      <footer className="land__foot">
        <span>© 2026 JTransfer</span>
        <span className="sep">·</span>
        <a href="/status">
          status
        </a>
        <a href="/changelog">
          changelog
        </a>
        <a href="/security">
          security
        </a>
      </footer>

      {authOpen ? (
        <div
          className="auth-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeAuth();
            }
          }}
        >
          <div className="auth-modal" role="dialog" aria-modal="true">
            <button className="auth-modal__x" type="button" onClick={closeAuth} aria-label="Close">
              <X aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            </button>

            {!waitingForCode ? (
              <>
                <div className="auth-eyebrow">
                  <span className="dot" />
                  Sign in
                </div>
                <h2 className="auth-h">
                  Welcome to <em>JTransfer</em>.
                </h2>
                <p className="auth-sub">We'll send a six-digit code to your email. No password.</p>
              </>
            ) : (
              <>
                <div className="auth-eyebrow">
                  <span className="dot" />
                  Check your inbox
                </div>
                <h2 className="auth-h">
                  Enter the <em>code</em>.
                </h2>
                <p className="auth-sub">
                  We sent a six-digit code to <b>{email}</b>. It expires in 15 minutes.
                </p>
              </>
            )}

            {!waitingForCode ? (
              <form
                className="auth-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void requestCode().catch((requestError: Error) => {
                    setSubmitting(false);
                    setError(requestError.message);
                  });
                }}
              >
                <label className="auth-field">
                  <span>Email</span>
                  <input
                    type="email"
                    autoFocus
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@studio.com"
                  />
                </label>
                {error ? <div className="auth-err">{error}</div> : null}
                <button className="btn btn--primary auth-submit" type="submit" disabled={submitting}>
                  {submitting ? "Sending…" : "Send code →"}
                </button>
                <div className="auth-foot">Email delivery uses Resend.</div>
              </form>
            ) : (
              <>
                <div className={`code-row${error ? " is-err" : ""}`} onPaste={handleCodePaste}>
                  {code.map((digit, index) => (
                    <input
                      key={index}
                      ref={(element) => {
                        codeRefs.current[index] = element;
                      }}
                      value={digit}
                      onChange={(event) => handleCodeChange(index, event.target.value)}
                      onKeyDown={(event) => handleCodeKeyDown(index, event)}
                      inputMode="numeric"
                      maxLength={1}
                      aria-label={`Digit ${index + 1}`}
                    />
                  ))}
                </div>
                {error ? <div className="auth-err">{error}</div> : null}
                {message ? <div className="auth-foot">{message}</div> : null}
                <div className="auth-foot auth-foot--spread">
                  <button
                    className="btn btn--ghost"
                    type="button"
                    onClick={() => {
                      setWaitingForCode(false);
                      setCode(["", "", "", "", "", ""]);
                      setError(null);
                    }}
                  >
                    ← Use different email
                  </button>
                  <button
                    className="btn btn--ghost"
                    type="button"
                    onClick={() =>
                      requestCode().catch((requestError: Error) => {
                        setSubmitting(false);
                        setError(requestError.message);
                      })
                    }
                  >
                    Resend code
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
      </div>
    </div>
  );
}

function DashboardView(props: {
  searchQuery: string;
  onOpenPackage: (packageId: string) => void;
  onCreatePackage: () => void;
}) {
  const [packages, setPackages] = useState<PackageSummaryDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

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

  async function deletePackage(pkg: PackageSummaryDto) {
    if (!window.confirm(`Delete "${pkg.title}" and all files in it?`)) {
      return;
    }
    await fetchJson(`/api/packages/${pkg.id}`, { method: "DELETE" });
    setPackages((current) => current.filter((item) => item.id !== pkg.id));
  }

  const query = props.searchQuery.trim().toLowerCase();
  const visiblePackages = query
    ? packages.filter((pkg) =>
        [
          pkg.title,
          pkg.status,
          formatBytes(pkg.storageBytes),
          `${pkg.topLevelFileCount} items`,
        ].some((value) => value.toLowerCase().includes(query))
      )
    : packages;
  const openPackages = packages.filter((pkg) => pkg.status === "open");
  const closedPackages = packages.filter((pkg) => pkg.status === "closed" || pkg.status === "expired");
  const totalStorageBytes = packages.reduce((sum, pkg) => sum + pkg.storageBytes, 0);
  const totalRecipientFiles = packages.reduce((sum, pkg) => sum + pkg.topLevelFileCount, 0);
  const recentPackages = [...visiblePackages].slice(0, 12);
  const latestPackage = recentPackages[0] ?? null;

  return (
    <div className="page page--dashboard">
      <section className="library-layout">
        <div className="library-panel library-panel--workspace">
          <div className="library-panel__head">
            <div className="library-panel__title">
              <div className="library-panel__icon">
                <FolderOpen aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
              </div>
              <div>
                <h2>Packages</h2>
                <p>
                  {loading
                    ? "Syncing packages…"
                    : `${packages.length} packages • ${formatBytes(totalStorageBytes)} • Updated ${
                        latestPackage ? formatRelativeTime(latestPackage.createdAt) : "just now"
                      }`}
                </p>
              </div>
            </div>
            <button className="btn" type="button" onClick={props.onCreatePackage}>
              <Plus aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
              New package
            </button>
          </div>

          {recentPackages.length === 0 && !loading && !query ? (
            <button className="workspace-empty workspace-empty--dashboard" type="button" onClick={props.onCreatePackage}>
              <div className="workspace-empty__icon">
                <FolderOpen aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
              </div>
              <strong>No packages yet</strong>
              <span>Create a package to start sending and receiving files.</span>
            </button>
          ) : null}
          {recentPackages.length === 0 && !loading && query ? (
            <p className="empty-state">No packages match that search.</p>
          ) : null}

          <div className="package-list package-list--compact">
            {recentPackages.map((pkg) => (
              <article
                key={pkg.id}
                className="package-card package-card--row"
              >
                <button
                  className="package-card__main"
                  type="button"
                  onClick={() => props.onOpenPackage(pkg.id)}
                >
                  <div className="package-card__icon">
                    <FolderOpen aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                  </div>
                  <div className="package-card__body">
                    <div className="package-card__title-row">
                      <h3>{pkg.title}</h3>
                      <StatusChip status={pkg.status} />
                    </div>
                    <div className="package-card__meta">
                      <span>{pkg.topLevelFileCount} items</span>
                      <span>•</span>
                      <span>{formatBytes(pkg.storageBytes)}</span>
                      <span>•</span>
                      <span>Updated {formatRelativeTime(pkg.createdAt)}</span>
                    </div>
                  </div>
                </button>
                <div className="package-card__actions">
                  <IconActionButton
                    label="Delete package"
                    kind="delete"
                    danger
                    onClick={() => deletePackage(pkg).catch((deleteError: Error) => setError(deleteError.message))}
                  />
                </div>
              </article>
            ))}
          </div>
        </div>

        <aside className="library-sidebar">
          <div className="library-sidebar__card">
            <div className="library-sidebar__label">Overview</div>
            <div className="library-overview">
              <div className="library-overview__item">
                <span>Open now</span>
                <strong>{openPackages.length}</strong>
              </div>
              <div className="library-overview__item">
                <span>Files tracked</span>
                <strong>{totalRecipientFiles}</strong>
              </div>
              <div className="library-overview__item">
                <span>Archived</span>
                <strong>{closedPackages.length}</strong>
              </div>
            </div>
          </div>

          <div className="library-sidebar__card">
            <div className="library-sidebar__label">Recent activity</div>
            {packages.slice(0, 5).map((pkg) => (
              <div key={pkg.id} className="library-activity">
                <span className={`row__dot ${pkg.status === "expired" ? "x" : pkg.status === "closed" ? "c" : ""}`} />
                <div className="library-activity__body">
                  <strong>{pkg.title}</strong>
                  <span>{pkg.status === "open" ? "Ready to share" : "Archived package"}</span>
                </div>
                <time>{formatShortDate(pkg.createdAt)}</time>
              </div>
            ))}
            {packages.length === 0 && !loading ? <p className="empty-state">No activity yet.</p> : null}
          </div>
        </aside>
      </section>
    </div>
  );
}

function InboxView(props: { searchQuery: string; onOpenPackage: (packageId: string) => void }) {
  const [files, setFiles] = useState<InboxResponse["files"]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetchJson<InboxResponse>("/api/inbox")
      .then((response) => setFiles(response.files))
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, []);

  const query = props.searchQuery.trim().toLowerCase();
  const visibleFiles = query
    ? files.filter(({ file, package: pkg }) =>
        [file.displayName, file.mimeType, file.extension, file.status, pkg.title]
          .some((value) => value.toLowerCase().includes(query))
      )
    : files;

  return (
    <div className="page page--dashboard">
      <section className="library-layout">
        <div className="library-panel library-panel--workspace">
          <div className="library-panel__head">
            <div className="library-panel__title">
              <div className="library-panel__icon">
                <Inbox aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
              </div>
              <div>
                <h2>Inbox</h2>
                <p>{loading ? "Syncing received files..." : `${visibleFiles.length} received files`}</p>
              </div>
            </div>
          </div>

          {error ? <p className="hint error">{error}</p> : null}
          {!loading && files.length === 0 ? <p className="empty-state">No received files yet.</p> : null}
          {!loading && files.length > 0 && visibleFiles.length === 0 ? (
            <p className="empty-state">No received files match that search.</p>
          ) : null}

          <div className="package-list package-list--compact">
            {visibleFiles.map(({ file, package: pkg }) => (
              <button
                key={file.id}
                className="package-card"
                type="button"
                onClick={() => props.onOpenPackage(pkg.id)}
              >
                <div className="package-card__icon">
                  <FileTypeIcon file={file} />
                </div>
                <div className="package-card__body">
                  <div className="package-card__title-row">
                    <h3>{file.displayName}</h3>
                    <StatusChip status={file.status} />
                  </div>
                  <div className="package-card__meta">
                    <span>{pkg.title}</span>
                    <span>•</span>
                    <span>{formatBytes(file.sizeBytes)}</span>
                    <span>•</span>
                    <span>{formatShortDate(file.createdAt)}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function activityLabel(event: ActivityResponse["events"][number]) {
  const fileName = typeof event.payload.fileName === "string" ? event.payload.fileName : null;
  if (event.eventType === "package.created") return "Package created";
  if (event.eventType === "package.closed") return "Package closed";
  if (event.eventType === "package.rotated_link") return "Recipient link rotated";
  if (event.eventType === "package.expired") return "Package expired";
  if (event.eventType === "package.deleted") return "Package deleted";
  if (event.eventType === "file.uploaded") return fileName ? `File uploaded: ${fileName}` : "File uploaded";
  if (event.eventType === "file.deleted") return fileName ? `File deleted: ${fileName}` : "File deleted";
  return event.eventType.replaceAll(".", " ");
}

function ActivityView(props: { searchQuery: string; onOpenPackage: (packageId: string) => void }) {
  const [events, setEvents] = useState<ActivityResponse["events"]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetchJson<ActivityResponse>("/api/activity")
      .then((response) => setEvents(response.events))
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, []);

  const query = props.searchQuery.trim().toLowerCase();
  const visibleEvents = query
    ? events.filter((event) =>
        [
          activityLabel(event),
          event.packageTitle,
          event.actorRole ?? "system",
          event.eventType,
          formatDate(event.createdAt),
        ].some((value) => value.toLowerCase().includes(query))
      )
    : events;

  return (
    <div className="page page--dashboard">
      <section className="library-layout">
        <div className="library-panel library-panel--workspace">
          <div className="library-panel__head">
            <div className="library-panel__title">
              <div className="library-panel__icon">
                <Clock3 aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
              </div>
              <div>
                <h2>Activity</h2>
                <p>{loading ? "Loading events..." : `${visibleEvents.length} recent events`}</p>
              </div>
            </div>
          </div>

          {error ? <p className="hint error">{error}</p> : null}
          {!loading && events.length === 0 ? <p className="empty-state">No activity yet.</p> : null}
          {!loading && events.length > 0 && visibleEvents.length === 0 ? (
            <p className="empty-state">No activity matches that search.</p>
          ) : null}

          <div className="package-list package-list--compact">
            {visibleEvents.map((event) => (
              <button
                key={event.id}
                className="package-card"
                type="button"
                onClick={() => props.onOpenPackage(event.packageId)}
              >
                <div className="package-card__icon">
                  <Clock3 aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                </div>
                <div className="package-card__body">
                  <div className="package-card__title-row">
                    <h3>{activityLabel(event)}</h3>
                    <span className="status-chip status-chip--neutral">{event.actorRole ?? "system"}</span>
                  </div>
                  <div className="package-card__meta">
                    <span>{event.packageTitle}</span>
                    <span>•</span>
                    <span>{formatDate(event.createdAt)}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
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

function isActiveImport(item: UrlImportDto) {
  return item.status === "queued" || item.status === "importing";
}

function ImportStatusPanel(props: { imports: UrlImportDto[] }) {
  const visibleImports = props.imports.slice(0, 6);
  if (!visibleImports.length) {
    return null;
  }

  return (
    <div className="import-panel">
      <div className="import-panel__head">
        <div>
          <h3>URL imports</h3>
          <p>
            {visibleImports.filter(isActiveImport).length} active · {visibleImports.length} recent
          </p>
        </div>
      </div>
      <div className="import-panel__list">
        {visibleImports.map((item) => {
          const progress = item.sizeBytes > 0 ? item.importedBytes / item.sizeBytes : 0;
          return (
            <div key={item.id} className={`import-row import-row--${item.status}`}>
              <div className="import-row__main">
                <div className="import-row__title">
                  <strong>{item.displayName}</strong>
                  <StatusChip status={item.status} />
                </div>
                <div className="import-row__meta">
                  <span>{item.sourceHost}</span>
                  <span>·</span>
                  <span>
                    {formatBytes(item.importedBytes)} of {formatBytes(item.sizeBytes)}
                  </span>
                  <span>·</span>
                  <span>
                    {item.completedParts}/{item.totalParts} parts
                  </span>
                </div>
                {item.errorMessage ? <p className="hint error">{item.errorMessage}</p> : null}
                <div className="import-row__bar">
                  <i style={{ width: `${Math.max(3, Math.round(progress * 100))}%` }} />
                </div>
              </div>
              <div className="import-row__pct">{Math.round(progress * 100)}%</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FileThumbnail(props: { file: PackageDetailDto["files"][number] }) {
  if (props.file.previewUrl) {
    return <img className="preview-image" src={props.file.previewUrl} alt={props.file.displayName} />;
  }
  return (
    <div className={`preview-fallback preview-fallback--${props.file.fileKind}`}>
      <span className="preview-fallback__icon">
        <FileTypeIcon file={props.file} />
      </span>
      <span className="preview-fallback__label">
        {props.file.previewStatus === "failed" ? "Preview unavailable" : fileTypeLabel(props.file)}
      </span>
    </div>
  );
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

type ActionIconKind = "upload" | "copy" | "rotate" | "download" | "close" | "delete" | "share" | "import";

const ACTION_ICONS: Record<ActionIconKind, LucideIcon> = {
  upload: Upload,
  copy: Copy,
  rotate: RotateCw,
  download: Download,
  close: Lock,
  delete: Trash2,
  share: Share2,
  import: Download,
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
      <a
        className={className}
        href={props.href}
        data-tooltip={props.label}
        aria-label={props.label}
        onClick={(event) => event.stopPropagation()}
      >
        <ActionIcon kind={props.kind} />
      </a>
    );
  }
  return (
    <button
      className={className}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        props.onClick?.();
      }}
      data-tooltip={props.label}
      aria-label={props.label}
    >
      <ActionIcon kind={props.kind} />
    </button>
  );
}

function AccountMenu(props: {
  label: string;
  onSignOut: () => void | Promise<void>;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className={`workspace-account${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        className="workspace-user"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="workspace-user__avatar">{initials(props.label)}</span>
        <span className="workspace-user__label">{props.label}</span>
        <span className="workspace-user__chev">
          <ChevronDown aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
        </span>
      </button>
      {open ? (
        <div className="workspace-account__menu" role="menu" aria-label="Account">
          <div className="workspace-account__meta">
            <div className="workspace-account__email">{props.label}</div>
            {props.children ? <div className="workspace-account__sub">{props.children}</div> : null}
          </div>
          <button
            className="workspace-account__item"
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void props.onSignOut();
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SidebarWorkspaceMenu(props: {
  session: SessionPayload;
  current: "home" | "package" | "inbox" | "activity";
  onCreatePackage: () => void;
  onSignOut: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const email = props.session.email ?? "Owner";

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const menuLinkClass = (key: typeof props.current) =>
    `side__ws-menu-item${props.current === key ? " is-current" : ""}`;

  return (
    <div className={`side__ws-wrap${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        className="side__ws"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="side__ws-left">
          <span className="ws-sq">{initials(email).slice(0, 1)}</span>
          <span className="side__ws-name">Owner workspace</span>
        </span>
        <span className="side__ws-ch">
          <ChevronDown aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
        </span>
      </button>

      {open ? (
        <div className="side__ws-menu" role="menu" aria-label="Workspace">
          <div className="side__ws-menu-meta">
            <strong>Owner workspace</strong>
            <span>{email}</span>
          </div>
          <a className={menuLinkClass("home")} href="/app" role="menuitem">
            <Home className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Home
          </a>
          <a className={menuLinkClass("inbox")} href="/app/inbox" role="menuitem">
            <Inbox className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Inbox
          </a>
          <a className={menuLinkClass("activity")} href="/app/activity" role="menuitem">
            <Clock3 className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Activity
          </a>
          <button
            className="side__ws-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              props.onCreatePackage();
            }}
          >
            <Plus className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            New package
          </button>
          <button
            className="side__ws-menu-item side__ws-menu-item--danger"
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void props.onSignOut();
            }}
          >
            <LogOut className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

function OwnerShell(props: {
  children: React.ReactNode;
  session: SessionPayload;
  current: "home" | "package" | "inbox" | "activity";
  currentTitle: string;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onCreatePackage: () => void;
  onSignOut: () => void | Promise<void>;
}) {
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="opt opt-d">
      <div className="shell">
      <aside className="side">
        <div className="side__brand">
          <BrandMark size={30} />
          <div className="side__name">JTransfer</div>
        </div>

        <SidebarWorkspaceMenu
          session={props.session}
          current={props.current}
          onCreatePackage={props.onCreatePackage}
          onSignOut={props.onSignOut}
        />

        <div className="side__group">
          <div className="side__label">Workspace</div>
          <a className={`side__item ${props.current === "home" ? "is-current" : ""}`} href="/app">
            <Home className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Home
          </a>
          <a className={`side__item ${props.current === "package" ? "is-current" : ""}`} href={props.current === "package" ? window.location.pathname : "/app"}>
            <FolderOpen className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Packages
          </a>
          <a className={`side__item ${props.current === "inbox" ? "is-current" : ""}`} href="/app/inbox">
            <Inbox className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Inbox
          </a>
          <a className={`side__item ${props.current === "activity" ? "is-current" : ""}`} href="/app/activity">
            <Clock3 className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            Activity
          </a>
        </div>

        <div className="side__group">
          <div className="side__label">Actions</div>
          <button className="side__item side__item--button" type="button" onClick={props.onCreatePackage}>
            <Plus className="ic" aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
            New package
          </button>
        </div>

        <div className="side__promo">
          <div className="side__promo-art">
            <div className="side__promo-cube" />
            <Lock aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
          </div>
          <h3>Secure file transfers</h3>
          <p>Your files are encrypted and protected.</p>
          <a href="/security">
            Learn more
          </a>
        </div>
      </aside>

      <div className="main">
        {props.current === "home" || props.current === "inbox" || props.current === "activity" ? (
          <div className="topbar">
            <div className="crumbs">
              <span>{props.currentTitle}</span>
            </div>
            <div className="topbar__actions">
              <div className="search">
                <Search aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                <input
                  ref={searchRef}
                  value={props.searchQuery}
                  onChange={(event) => props.onSearchQueryChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      props.onSearchQueryChange("");
                      event.currentTarget.blur();
                    }
                  }}
                  placeholder={
                    props.current === "inbox"
                      ? "Search received files..."
                      : props.current === "activity"
                        ? "Search activity..."
                        : "Search packages..."
                  }
                />
                <span className="kbd">⌘K</span>
              </div>
              <AccountMenu label={props.session.email ?? "Owner"} onSignOut={props.onSignOut}>
                Owner workspace
              </AccountMenu>
            </div>
          </div>
        ) : null}
        {props.children}
      </div>
      </div>
    </div>
  );
}

function RecipientShell(props: { children: React.ReactNode; title: string }) {
  return (
    <div className="opt opt-d">
      <div className="shell shell--recipient">
      <aside className="side">
        <div className="side__brand">
          <BrandMark size={30} />
          <div className="side__name">JTransfer</div>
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
    </div>
  );
}

const PUBLIC_PAGES = {
  "/docs": {
    title: "Docs",
    eyebrow: "Using JTransfer",
    body: [
      "Create a package, copy the recipient link, and let both sides add files into the same workspace.",
      "Owners can rotate recipient links, close packages, download a complete ZIP, and copy signed public file links.",
      "Large files upload in bounded parts through the Worker and are stored in Cloudflare R2.",
    ],
  },
  "/changelog": {
    title: "Changelog",
    eyebrow: "Latest updates",
    body: [
      "Added signed file share links that do not expire automatically.",
      "Added safer preview generation for large images and archives.",
      "Added owner Inbox and Activity routes for received files and package events.",
    ],
  },
  "/status": {
    title: "Status",
    eyebrow: "Service health",
    body: [
      "JTransfer runs on Cloudflare Workers, D1, R2, and Queues.",
      "If uploads complete but previews lag, background queue processing may still be running.",
      "For urgent operational checks, use the Cloudflare dashboard observability and queue metrics.",
    ],
  },
  "/security": {
    title: "Security",
    eyebrow: "Access model",
    body: [
      "Owner sessions use HTTP-only cookies and email verification codes.",
      "Recipient access is scoped to rotated package links.",
      "Copied file share links are signed app URLs and stop working when the file or package is deleted.",
    ],
  },
} satisfies Record<string, { title: string; eyebrow: string; body: string[] }>;

function PublicInfoView(props: { path: keyof typeof PUBLIC_PAGES }) {
  const page = PUBLIC_PAGES[props.path];
  return (
    <div className="opt opt-d">
      <div className="land land--bold">
        <header className="land__nav">
          <a className="land__mark" href="/login">
            <BrandMark size={30} />
            <span className="land__mark-name">JTransfer</span>
          </a>
          <nav className="land__nav-right">
            <a href="/docs">Docs</a>
            <a href="/changelog">Changelog</a>
            <a href="/status">Status</a>
            <a href="/security">Security</a>
          </nav>
        </header>
        <main className="page public-page">
          <section className="library-panel library-panel--workspace">
            <div className="library-panel__head">
              <div className="library-panel__title">
                <div className="library-panel__icon">
                  <Lock aria-hidden="true" strokeWidth={1.9} absoluteStrokeWidth />
                </div>
                <div>
                  <p className="modal-panel__eyebrow">{page.eyebrow}</p>
                  <h2>{page.title}</h2>
                </div>
              </div>
              <a className="btn btn--primary" href="/login">
                Sign in
              </a>
            </div>
            <div className="public-page__body">
              {page.body.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<SessionPayload>({ authenticated: false });
  const [loading, setLoading] = useState(true);
  const [packageDetail, setPackageDetail] = useState<PackageDetailDto | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [ownerSearchQuery, setOwnerSearchQuery] = useState("");

  const pathname = window.location.pathname;
  const ownerPackageId = pathname.startsWith("/app/packages/") ? pathname.replace("/app/packages/", "") : null;
  const recipientToken = pathname.startsWith("/u/") ? pathname.replace("/u/", "") : null;
  const publicPagePath = Object.keys(PUBLIC_PAGES).includes(pathname)
    ? (pathname as keyof typeof PUBLIC_PAGES)
    : null;
  const ownerDashboard = pathname === "/" || pathname === "/app";
  const ownerInbox = pathname === "/app/inbox";
  const ownerActivity = pathname === "/app/activity";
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

  useEffect(() => {
    if (!createModalOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCreateModalOpen(false);
        setCreateError(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [createModalOpen]);

  function openCreatePackageModal() {
    setCreateError(null);
    setCreateModalOpen(true);
  }

  async function createPackage() {
    if (!createTitle.trim()) {
      setCreateError("Title is required");
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetchJson<CreatePackageResponse>("/api/packages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: createTitle.trim() }),
      });
      setCreateTitle("");
      setCreateModalOpen(false);
      window.location.assign(`/app/packages/${response.package.id}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Failed to create package");
    } finally {
      setCreating(false);
    }
  }

  async function signOut() {
    await fetchJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
    setSession({ authenticated: false });
    setPackageDetail(null);
    window.location.assign("/login");
  }

  const content = (
    <>
      {routeError ? <div className="page"><p className="hint error">{routeError}</p></div> : null}

      {session.authenticated && ownerDashboard ? (
        <DashboardView
          searchQuery={ownerSearchQuery}
          onOpenPackage={(packageId) => {
            window.location.assign(`/app/packages/${packageId}`);
          }}
          onCreatePackage={openCreatePackageModal}
        />
      ) : null}

      {session.authenticated && ownerInbox ? (
        <InboxView
          searchQuery={ownerSearchQuery}
          onOpenPackage={(packageId) => {
            window.location.assign(`/app/packages/${packageId}`);
          }}
        />
      ) : null}

      {session.authenticated && ownerActivity ? (
        <ActivityView
          searchQuery={ownerSearchQuery}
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
          onSignOut={!recipientToken ? signOut : undefined}
          onRefresh={refreshPackage}
        />
      ) : null}

      {createModalOpen ? (
        <div
          className="modal-backdrop"
          onClick={() => {
            setCreateModalOpen(false);
            setCreateError(null);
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
                  setCreateError(null);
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
                void createPackage();
              }}
            >
              <label className="field">
                <span>Title</span>
                <input
                  id="create-package-title"
                  value={createTitle}
                  onChange={(event) => setCreateTitle(event.target.value)}
                  placeholder="Q2 campaign review"
                  autoFocus
                />
              </label>
              {createError ? <p className="hint error">{createError}</p> : null}
              <div className="modal-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setCreateModalOpen(false);
                    setCreateError(null);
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
    </>
  );

  if (loading) {
    return <div className="app-loading">Loading JTransfer…</div>;
  }

  if (publicPagePath) {
    return <PublicInfoView path={publicPagePath} />;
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
      current={ownerDashboard ? "home" : ownerInbox ? "inbox" : ownerActivity ? "activity" : "package"}
      currentTitle={
        ownerInbox ? "Inbox" : ownerActivity ? "Activity" : packageDetail?.title ?? "Workspace"
      }
      searchQuery={ownerSearchQuery}
      onSearchQueryChange={setOwnerSearchQuery}
      onCreatePackage={openCreatePackageModal}
      onSignOut={signOut}
    >
      {content}
    </OwnerShell>
  );
}
