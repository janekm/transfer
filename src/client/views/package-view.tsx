import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  FolderOpen,
  Link2,
  LayoutGrid,
  List,
  Loader2,
  LogOut,
  MoreHorizontal,
  PanelRightOpen,
  Plus,
  RotateCw,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import type {
  FileDto,
  FileShareLinkResponse,
  PackageDetailDto,
  PackageSummaryDto,
  UrlImportDto,
  UrlImportStartResponse,
  UrlImportsResponse,
} from "../../lib/shared";
import { cn } from "../lib/utils";
import {
  copyText,
  fetchJson,
  formatBytes,
  formatDate,
  formatRelativeTime,
  formatShortDate,
  initials,
} from "../lib/format";
import { uploadFiles, type UploadProgressState } from "../lib/upload";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Separator } from "../components/ui/separator";
import { ScrollArea } from "../components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "../components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";

type FileRow = PackageDetailDto["files"][number];

/* ------------------------------ helpers ------------------------------ */

function isActiveImport(item: UrlImportDto) {
  return item.status === "queued" || item.status === "importing";
}

function packageStatusBadge(status: PackageDetailDto["status"]) {
  if (status === "open") return <Badge variant="success">Open</Badge>;
  if (status === "closed") return <Badge variant="muted">Closed</Badge>;
  if (status === "expired") return <Badge variant="warning">Expired</Badge>;
  return <Badge variant="muted">Deleted</Badge>;
}

function fileStatusBadge(file: FileRow) {
  switch (file.status) {
    case "ready":
      return <Badge variant="success">Ready</Badge>;
    case "processing":
      return (
        <Badge variant="secondary" className="gap-1">
          <Loader2 className="size-3 animate-spin" /> Processing
        </Badge>
      );
    case "uploading":
      return (
        <Badge variant="secondary" className="gap-1">
          <Upload className="size-3" /> Uploading
        </Badge>
      );
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
    default:
      return <Badge variant="muted">{file.status}</Badge>;
  }
}

function expiryBadge(pkg: PackageDetailDto) {
  if (pkg.status !== "open") return null;
  const days = Math.round((pkg.expiresAt - Date.now()) / 86_400_000);
  if (days <= 0) return <Badge variant="destructive">Expired</Badge>;
  if (days <= 1) return <Badge variant="destructive">Expires &lt;1d</Badge>;
  if (days <= 2) return <Badge variant="warning">Expires {days}d</Badge>;
  return <Badge variant="outline" className="gap-1"><Clock3 className="size-3" /> Expires {days}d</Badge>;
}

const TILE_COLORS: Record<string, string> = {
  zip: "#7c3aed", rar: "#7c3aed", "7z": "#7c3aed", tar: "#7c3aed", gz: "#7c3aed",
  safetensors: "#0f172a", ckpt: "#0f172a", pt: "#0f172a", pth: "#0f172a", gguf: "#0f172a", bin: "#0f172a",
  mp4: "#9333c9", mov: "#9333c9", webm: "#9333c9", mkv: "#9333c9",
  png: "#0891b2", jpg: "#0891b2", jpeg: "#0891b2", webp: "#0891b2", gif: "#0891b2", svg: "#0891b2",
  pdf: "#dc2626", doc: "#2563eb", docx: "#2563eb", xls: "#16a34a", xlsx: "#16a34a",
  txt: "#64748b", md: "#64748b", json: "#64748b", csv: "#16a34a",
  js: "#d97706", ts: "#2563eb", tsx: "#2563eb", jsx: "#d97706", py: "#16a34a",
};

function tileColor(file: FileRow) {
  const ext = file.extension?.toLowerCase();
  if (ext && TILE_COLORS[ext]) return TILE_COLORS[ext];
  if (file.fileKind === "archive") return "#7c3aed";
  if (file.mimeType.startsWith("image/")) return "#0891b2";
  if (file.mimeType.startsWith("video/")) return "#9333c9";
  if (file.mimeType.startsWith("audio/")) return "#d97706";
  if (file.mimeType.startsWith("text/")) return "#64748b";
  return "#64748b";
}

function tileLabel(file: FileRow) {
  if (file.extension) return file.extension.slice(0, 4).toUpperCase();
  if (file.fileKind === "archive") return "ZIP";
  return "FILE";
}

function FileThumb({ file, className }: { file: FileRow; className?: string }) {
  if (file.previewKind === "image" && file.previewUrl) {
    return (
      <img
        src={file.previewUrl}
        alt=""
        className={cn("size-full rounded-md object-cover", className)}
      />
    );
  }
  return (
    <div
      className={cn("flex size-full items-center justify-center rounded-md font-mono font-semibold text-white", className)}
      style={{ background: tileColor(file) }}
    >
      <span className="text-[10px] leading-none tracking-wide">{tileLabel(file)}</span>
    </div>
  );
}

function RowActions(props: {
  file: FileRow;
  ownerMode: boolean;
  recipientToken: string | null;
  onShare: (file: FileRow) => void;
  onDelete: (file: FileRow) => void;
}) {
  const downloadHref = (() => {
    const url = new URL(props.file.downloadUrl, window.location.origin);
    if (props.recipientToken) url.searchParams.set("recipientToken", props.recipientToken);
    return url.toString();
  })();

  return (
    <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-data-[state=selected]:opacity-100">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon" className="size-7">
            <a href={downloadHref} download>
              <Download className="size-4" />
            </a>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Download</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" onClick={() => props.onShare(props.file)}>
            <Share2 className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Copy share link</TooltipContent>
      </Tooltip>
      {props.ownerMode ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-destructive"
              onClick={() => props.onDelete(props.file)}
            >
              <Trash2 className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Delete</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/* ------------------------------ view ------------------------------ */

export function PackageView(props: {
  package: PackageDetailDto;
  recipientToken: string | null;
  ownerMode: boolean;
  viewerLabel: string;
  onSignOut?: () => void | Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [uploads, setUploads] = useState<UploadProgressState[]>([]);
  const [urlImports, setUrlImports] = useState<UrlImportDto[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importSubmitting, setImportSubmitting] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<"package" | "file">("package");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canUpload = props.package.status === "open";

  async function loadUrlImports() {
    if (!props.ownerMode) return;
    const response = await fetchJson<UrlImportsResponse>(`/api/packages/${props.package.id}/imports`);
    setUrlImports(response.imports);
  }

  useEffect(() => {
    const hasActiveUploads = uploads.some((u) => ["pending", "uploading", "processing"].includes(u.status));
    const hasActiveImports = urlImports.some(isActiveImport);
    const hasServerSideProcessing = props.package.files.some(
      (f) => f.status === "processing" || f.previewStatus === "queued" || f.previewStatus === "processing"
    );
    if (!hasActiveUploads && !hasActiveImports && !hasServerSideProcessing) return;
    void props.onRefresh();
    const id = window.setInterval(() => {
      void props.onRefresh();
      void loadUrlImports().catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(id);
  }, [props.onRefresh, props.package.files, uploads, urlImports]);

  useEffect(() => {
    void loadUrlImports().catch(() => undefined);
  }, [props.package.id, props.ownerMode]);

  useEffect(() => {
    if (!selectedFileId) return;
    if (!props.package.files.some((f) => f.id === selectedFileId)) {
      setSelectedFileId(null);
      setInfoTab("package");
    }
  }, [props.package.files, selectedFileId]);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    if (!canUpload) {
      toast.error("This package is closed to new uploads.");
      return;
    }
    await uploadFiles(props.package.id, fileList, props.recipientToken, setUploads);
    await props.onRefresh();
  }

  async function importFromUrl() {
    if (!importUrl.trim()) return;
    if (!canUpload) {
      toast.error("This package is closed to new imports.");
      return;
    }
    setImportSubmitting(true);
    try {
      const response = await fetchJson<UrlImportStartResponse>(
        `/api/packages/${props.package.id}/import-url`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: importUrl.trim(), fileName: importFileName.trim() || undefined }),
        }
      );
      setUrlImports((current) => [response.import, ...current]);
      setImportUrl("");
      setImportFileName("");
      setImportModalOpen(false);
      toast.success("URL import queued");
      await props.onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImportSubmitting(false);
    }
  }

  async function deleteFile(file: FileRow) {
    try {
      await fetchJson(`/api/files/${file.id}`, { method: "DELETE" });
      await props.onRefresh();
      toast.success(`Deleted ${file.displayName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  }

  async function closePackage() {
    try {
      await fetchJson(`/api/packages/${props.package.id}/close`, { method: "POST" });
      await props.onRefresh();
      toast.success("Package closed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to close package");
    }
  }

  async function deletePackage() {
    if (!window.confirm(`Delete "${props.package.title}" and all files in it?`)) return;
    try {
      await fetchJson(`/api/packages/${props.package.id}`, { method: "DELETE" });
      window.location.assign("/app");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete package");
    }
  }

  async function rotateLink() {
    try {
      const response = await fetchJson<{ package: PackageSummaryDto }>(
        `/api/packages/${props.package.id}/rotate-link`,
        { method: "POST" }
      );
      await copyText(response.package.recipientLink);
      await props.onRefresh();
      toast.success("Recipient link rotated and copied");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to rotate link");
    }
  }

  async function copyShareLink(file: FileRow) {
    try {
      const shareUrl = new URL(`/api/files/${file.id}/share-link`, window.location.origin);
      if (props.recipientToken) shareUrl.searchParams.set("recipientToken", props.recipientToken);
      const response = await fetchJson<FileShareLinkResponse>(shareUrl.pathname + shareUrl.search, {
        method: "POST",
      });
      await copyText(response.url);
      toast.success("Share link copied");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create share link");
    }
  }

  async function copyRecipientLink() {
    await copyText(props.package.recipientLink);
    toast.success("Recipient link copied");
  }

  function handleDragState(event: React.DragEvent<HTMLElement>, active: boolean) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = canUpload ? "copy" : "none";
    setDragActive(canUpload && active);
  }

  async function handleDroppedFiles(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragActive(false);
    await handleFiles(event.dataTransfer.files);
  }

  function openFilePicker() {
    if (!canUpload) {
      toast.error("This package is closed to new uploads.");
      return;
    }
    fileInputRef.current?.click();
  }

  function selectFile(id: string) {
    setSelectedFileId(id);
    setInfoTab("file");
    setInfoOpen(true);
  }

  const visibleFiles = props.package.files.filter((f) => {
    if (!searchTerm.trim()) return true;
    const q = searchTerm.trim().toLowerCase();
    return [f.displayName, f.mimeType, f.extension].some((v) => v.toLowerCase().includes(q));
  });
  const selectedFile = props.package.files.find((f) => f.id === selectedFileId) ?? null;
  const totalStorageBytes = props.package.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const latestFileActivity = props.package.files.reduce(
    (latest, f) => Math.max(latest, f.createdAt),
    props.package.createdAt
  );
  const activeImports = urlImports.filter(isActiveImport);
  const allVisibleSelected = visibleFiles.length > 0 && visibleFiles.every((f) => selectedIds.has(f.id));

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleSelectAll() {
    setSelectedIds((current) => {
      if (visibleFiles.every((f) => current.has(f.id))) {
        const next = new Set(current);
        visibleFiles.forEach((f) => next.delete(f.id));
        return next;
      }
      return new Set([...current, ...visibleFiles.map((f) => f.id)]);
    });
  }

  return (
    <div className="jt flex flex-1 flex-col bg-background text-foreground">
      <Toaster richColors position="bottom-right" closeButton />

      {/* Header */}
      <header className="sticky top-0 z-20 flex flex-col gap-3 border-b bg-background/95 px-5 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 items-center gap-1.5 text-sm">
            <a href="/app" className="text-muted-foreground transition-colors hover:text-foreground">
              Packages
            </a>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
            <span className="truncate font-semibold text-foreground">{props.package.title}</span>
            {packageStatusBadge(props.package.status)}
            {expiryBadge(props.package)}
          </div>

          <div className="relative ml-auto hidden w-64 md:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Search in ${props.package.title}…`}
              className="pl-8"
            />
          </div>

          <div className="flex items-center gap-1">
            {canUpload ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="icon" onClick={openFilePicker}>
                    <Upload className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Add files</TooltipContent>
              </Tooltip>
            ) : null}
            {canUpload && props.ownerMode ? (
              <Button variant="outline" size="sm" onClick={() => setImportModalOpen(true)}>
                <Link2 className="size-4" /> Import URL
              </Button>
            ) : null}
            {props.ownerMode ? (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="outline" size="icon" onClick={() => void copyRecipientLink()}>
                      <Copy className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Copy recipient link</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="outline" size="icon" onClick={() => void rotateLink()}>
                      <RotateCw className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Rotate link</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button asChild variant="outline" size="icon">
                      <a href={`/api/packages/${props.package.id}/download.zip`}>
                        <Download className="size-4" />
                      </a>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download package as ZIP</TooltipContent>
                </Tooltip>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon">
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>Package</DropdownMenuLabel>
                    {props.package.status === "open" ? (
                      <DropdownMenuItem onClick={() => void closePackage()}>
                        <Check className="size-4" /> Close package
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => void deletePackage()}>
                      <Trash2 className="size-4" /> Delete package
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={infoOpen ? "secondary" : "outline"}
                  size="icon"
                  onClick={() => setInfoOpen((v) => !v)}
                >
                  <PanelRightOpen className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{infoOpen ? "Hide details" : "Show details"}</TooltipContent>
            </Tooltip>
            <Separator orientation="vertical" className="mx-1 h-6" />
            {props.ownerMode && props.onSignOut ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                    aria-label="Account"
                  >
                    {initials(props.viewerLabel)}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{props.viewerLabel}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => void props.onSignOut?.()}
                    className="text-destructive focus:text-destructive"
                  >
                    <LogOut className="size-4" /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {initials(props.viewerLabel)}
                </span>
                <span className="hidden text-xs text-muted-foreground lg:inline">Recipient access</span>
              </div>
            )}
          </div>
        </div>

        {/* Upload + import progress strips */}
        {uploads.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {uploads.map((u) => (
              <div
                key={u.key}
                className={cn(
                  "flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs shadow-sm transition-opacity",
                  u.fading && "opacity-50"
                )}
              >
                {u.status === "failed" ? (
                  <AlertCircle className="size-3.5 text-destructive" />
                ) : u.status === "done" ? (
                  <Check className="size-3.5 text-success" />
                ) : (
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                )}
                <span className="max-w-[12rem] truncate font-medium">{u.fileName}</span>
                <span className="text-muted-foreground">{formatBytes(u.sizeBytes)}</span>
                {u.status === "uploading" || u.status === "processing" ? (
                  <span className="text-muted-foreground">{Math.round(u.progress * 100)}%</span>
                ) : null}
                {u.error ? <span className="text-destructive">{u.error}</span> : null}
              </div>
            ))}
          </div>
        ) : null}

        {props.ownerMode && activeImports.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-primary/20 bg-accent/40 p-2.5">
            {activeImports.map((imp) => {
              const pct = imp.totalParts > 0 ? Math.min(100, Math.round((imp.importedBytes / imp.sizeBytes) * 100)) : 0;
              return (
                <div key={imp.id} className="flex items-center gap-2.5 text-xs">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  <span className="max-w-[16rem] truncate font-medium">{imp.displayName}</span>
                  <span className="text-muted-foreground">{imp.sourceHost}</span>
                  <div className="ml-auto flex items-center gap-2">
                    <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-muted sm:block">
                      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-muted-foreground">
                      {formatBytes(imp.importedBytes)} / {formatBytes(imp.sizeBytes)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </header>

      {/* Stage */}
      <section
        className="relative flex-1 p-5"
        onDragEnter={(e) => handleDragState(e, true)}
        onDragOver={(e) => handleDragState(e, true)}
        onDragLeave={(e) => {
          e.preventDefault();
          const next = e.relatedTarget;
          if (next instanceof Node && e.currentTarget.contains(next)) return;
          setDragActive(false);
        }}
        onDrop={(e) => void handleDroppedFiles(e).catch((err) => toast.error(err instanceof Error ? err.message : "Upload failed"))}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          disabled={!canUpload}
          onChange={(e) => void handleFiles(e.target.files).catch((err) => toast.error(err instanceof Error ? err.message : "Upload failed"))}
        />

        {dragActive ? (
          <div className="pointer-events-none absolute inset-4 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/50 bg-primary/5">
            <div className="flex flex-col items-center gap-2 text-primary">
              <Upload className="size-7" />
              <span className="font-medium">Drop files to upload into this package</span>
            </div>
          </div>
        ) : null}

        <div className="flex items-center gap-3 pb-3">
          <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FolderOpen className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold">All files</div>
            <p className="text-xs text-muted-foreground">
              {props.package.files.length} items · {formatBytes(totalStorageBytes)} · Updated {formatRelativeTime(latestFileActivity)}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {selectedIds.size > 0 ? (
              <div className="flex items-center gap-2 rounded-lg border bg-card px-2.5 py-1 text-xs shadow-sm">
                <span className="font-medium">{selectedIds.size} selected</span>
                <button
                  className="text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </button>
              </div>
            ) : null}
            <div className="flex items-center rounded-lg border p-0.5">
              <button
                type="button"
                aria-label="List view"
                onClick={() => setViewMode("list")}
                className={cn(
                  "flex size-7 items-center justify-center rounded-md transition-colors",
                  viewMode === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <List className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode("grid")}
                className={cn(
                  "flex size-7 items-center justify-center rounded-md transition-colors",
                  viewMode === "grid" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <LayoutGrid className="size-4" />
              </button>
            </div>
            {canUpload ? (
              <Button size="sm" onClick={openFilePicker}>
                <Plus className="size-4" /> Add files
              </Button>
            ) : null}
          </div>
        </div>

        {visibleFiles.length === 0 ? (
          canUpload ? (
            <button
              type="button"
              onClick={openFilePicker}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-16 text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/40"
            >
              <Upload className="size-7" />
              <span className="font-medium text-foreground">No files yet</span>
              <span className="text-xs">Drop files here or click to upload into the package.</span>
            </button>
          ) : (
            <p className="py-16 text-center text-sm text-muted-foreground">This package is closed and has no files.</p>
          )
        ) : viewMode === "list" ? (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-9 pl-3">
                    <Checkbox checked={allVisibleSelected} onCheckedChange={toggleSelectAll} aria-label="Select all" />
                  </TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="w-24 text-right">Size</TableHead>
                  <TableHead className="w-28">Status</TableHead>
                  <TableHead className="w-28">Added</TableHead>
                  <TableHead className="w-32 text-right pr-3">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleFiles.map((file) => {
                  const selected = selectedIds.has(file.id);
                  return (
                    <TableRow
                      key={file.id}
                      data-state={selected ? "selected" : undefined}
                      className="group cursor-pointer"
                      onClick={() => selectFile(file.id)}
                    >
                      <TableCell className="pl-3" onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selected} onCheckedChange={() => toggleSelected(file.id)} aria-label={`Select ${file.displayName}`} />
                      </TableCell>
                      <TableCell className="min-w-0">
                        <div className="flex items-center gap-3">
                          <FileThumb file={file} className="size-9 shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-sm">{file.displayName}</div>
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="font-mono">{file.extension || file.mimeType || "file"}</span>
                              <span>·</span>
                              <span>{file.actorRole === (props.ownerMode ? "owner" : "recipient") ? "You" : "Received"}</span>
                              {file.archiveEntries.length > 0 ? (
                                <>
                                  <span>·</span>
                                  <span>{file.archiveEntries.length} entries</span>
                                </>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs text-muted-foreground">{formatBytes(file.sizeBytes)}</TableCell>
                      <TableCell>{fileStatusBadge(file)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{formatShortDate(file.createdAt)}</TableCell>
                      <TableCell className="pr-3" onClick={(e) => e.stopPropagation()}>
                        <RowActions
                          file={file}
                          ownerMode={props.ownerMode}
                          recipientToken={props.recipientToken}
                          onShare={(f) => void copyShareLink(f)}
                          onDelete={(f) => void deleteFile(f)}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {visibleFiles.map((file) => (
              <button
                key={file.id}
                type="button"
                onClick={() => selectFile(file.id)}
                className="group flex flex-col overflow-hidden rounded-xl border bg-card text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="relative aspect-[4/3] bg-muted/40">
                  <FileThumb file={file} className="size-full rounded-none" />
                  <div className="absolute right-2 top-2">{fileStatusBadge(file)}</div>
                  {file.actorRole !== (props.ownerMode ? "owner" : "recipient") ? (
                    <div className="absolute left-2 top-2">
                      <Badge variant="secondary" className="gap-1 bg-background/90">
                        <span className="size-1.5 rounded-full bg-success" /> Received
                      </Badge>
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-col gap-1 p-3">
                  <div className="truncate text-sm font-medium">{file.displayName}</div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-mono">{formatBytes(file.sizeBytes)}</span>
                    <span>{formatShortDate(file.createdAt)}</span>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 border-t px-2 py-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <RowActions
                    file={file}
                    ownerMode={props.ownerMode}
                    recipientToken={props.recipientToken}
                    onShare={(f) => void copyShareLink(f)}
                    onDelete={(f) => void deleteFile(f)}
                  />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Details sheet */}
      <Sheet open={infoOpen} onOpenChange={setInfoOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b px-6 pt-6">
            <SheetTitle>Details</SheetTitle>
            <SheetDescription>Package and file metadata</SheetDescription>
          </SheetHeader>
          <Tabs value={infoTab} onValueChange={(v) => setInfoTab(v as "package" | "file")} className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b px-4 pt-2">
              <TabsList>
                <TabsTrigger value="package">Package</TabsTrigger>
                <TabsTrigger value="file" disabled={!selectedFile}>File</TabsTrigger>
              </TabsList>
            </div>
            <ScrollArea className="flex-1">
              <TabsContent value="package" className="m-0 p-6">
                <div className="flex flex-col gap-1.5">
                  <span className="font-mono text-xs text-muted-foreground">{props.package.id}</span>
                  <h3 className="text-lg font-semibold leading-tight">{props.package.title}</h3>
                  <div className="flex items-center gap-2 pt-1">
                    {packageStatusBadge(props.package.status)}
                    {expiryBadge(props.package)}
                  </div>
                </div>

                {props.ownerMode ? (
                  <div className="mt-6 flex flex-col gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recipient link</span>
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">{props.package.recipientLink}</span>
                      <Button variant="outline" size="icon" className="size-7" onClick={() => void copyRecipientLink()}>
                        <Copy className="size-3.5" />
                      </Button>
                      <Button variant="outline" size="icon" className="size-7" onClick={() => void rotateLink()}>
                        <RotateCw className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="mt-6 flex flex-col gap-3">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Details</span>
                  <MetaRow label="Files" value={`${props.package.files.length} items`} mono />
                  <MetaRow label="Created" value={formatDate(props.package.createdAt)} />
                  <MetaRow label="Expires" value={formatDate(props.package.expiresAt)} />
                  <MetaRow label="Storage" value={formatBytes(totalStorageBytes)} mono />
                </div>
              </TabsContent>

              <TabsContent value="file" className="m-0 p-6">
                {selectedFile ? (
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center gap-3">
                      <FileThumb file={selectedFile} className="size-12 shrink-0" />
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-semibold leading-tight">{selectedFile.displayName}</h3>
                        <span className="font-mono text-xs text-muted-foreground">{selectedFile.id}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {fileStatusBadge(selectedFile)}
                      {selectedFile.actorRole !== (props.ownerMode ? "owner" : "recipient") ? (
                        <Badge variant="secondary" className="gap-1">
                          <span className="size-1.5 rounded-full bg-success" /> Received
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-3">
                      <MetaRow label="Size" value={formatBytes(selectedFile.sizeBytes)} mono />
                      <MetaRow label="Type" value={selectedFile.mimeType || selectedFile.extension || "file"} mono />
                      <MetaRow label="Kind" value={selectedFile.fileKind === "archive" ? "Archive" : "File"} />
                      <MetaRow label="Added" value={formatDate(selectedFile.createdAt)} />
                    </div>
                    <Separator />
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm" variant="outline">
                        <a
                          href={(() => {
                            const url = new URL(selectedFile.downloadUrl, window.location.origin);
                            if (props.recipientToken) url.searchParams.set("recipientToken", props.recipientToken);
                            return url.toString();
                          })()}
                          download
                        >
                          <Download className="size-4" /> Download
                        </a>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void copyShareLink(selectedFile)}>
                        <Share2 className="size-4" /> Copy share link
                      </Button>
                      {props.ownerMode ? (
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => void deleteFile(selectedFile)}>
                          <Trash2 className="size-4" /> Delete
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Select a file to see its details.</p>
                )}
              </TabsContent>
            </ScrollArea>
          </Tabs>
        </SheetContent>
      </Sheet>

      {/* Import URL dialog */}
      <Dialog open={importModalOpen} onOpenChange={setImportModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import from URL</DialogTitle>
            <DialogDescription>
              The worker fetches the URL and streams it into this package. Large files require HTTP byte-range support.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void importFromUrl();
            }}
            className="flex flex-col gap-3"
          >
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Source URL</span>
              <Input
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="https://example.com/file.safetensors"
                autoFocus
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">File name (optional)</span>
              <Input
                value={importFileName}
                onChange={(e) => setImportFileName(e.target.value)}
                placeholder="custom-name.safetensors"
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setImportModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={importSubmitting}>
                {importSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
                {importSubmitting ? "Importing…" : "Start import"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("text-right font-medium text-foreground", mono && "font-mono text-xs")}>{value}</span>
    </div>
  );
}
