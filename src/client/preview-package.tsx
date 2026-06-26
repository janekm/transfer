import React from "react";
import ReactDOM from "react-dom/client";
import { PackageView } from "./views/package-view";
import type { PackageDetailDto } from "../lib/shared";
import "./index.css";

const now = Date.now();
const mockPackage: PackageDetailDto = {
  id: "pkg_demo_001",
  title: "Krea2 paired style LoRAs — handoff",
  status: "open",
  expiresAt: now + 3 * 86_400_000,
  closedAt: null,
  createdAt: now - 2 * 86_400_000,
  actorRole: "owner",
  recipientLink: "https://jtransfer.uk/u/pkg_demo_001.1.abc123.def456",
  files: [
    {
      id: "file_1", actorRole: "owner", displayName: "krea2_style_pair_mixes_400.safetensors",
      mimeType: "binary/octet-stream", extension: "safetensors", sizeBytes: 2_621_458_944,
      fileKind: "file", status: "ready", previewStatus: "none", previewKind: "none",
      downloadUrl: "#download-1", shareUrl: null, previewUrl: null, textPreview: null, archiveEntries: [],
      createdAt: now - 2 * 86_400_000,
    },
    {
      id: "file_2", actorRole: "recipient", displayName: "reference-board-final.png",
      mimeType: "image/png", extension: "png", sizeBytes: 4_821_000,
      fileKind: "file", status: "ready", previewStatus: "ready", previewKind: "image",
      downloadUrl: "#download-2", shareUrl: null,
      previewUrl: "https://images.unsplash.com/photo-1518770660439-4636190af475?w=400&q=80",
      textPreview: null, archiveEntries: [], createdAt: now - 86_400_000,
    },
    {
      id: "file_3", actorRole: "owner", displayName: "training-checkpoints.zip",
      mimeType: "application/zip", extension: "zip", sizeBytes: 158_510_605,
      fileKind: "archive", status: "processing", previewStatus: "processing", previewKind: "archive_listing",
      downloadUrl: "#download-3", shareUrl: null, previewUrl: null, textPreview: null,
      archiveEntries: Array.from({ length: 12 }, (_, i) => ({
        id: `e${i}`, entryPath: `ckpt/${i}.bin`, mimeType: "application/octet-stream",
        extension: "bin", compressedSize: 1_000_000, uncompressedSize: 4_000_000,
        isDir: false, isEncrypted: false, previewStatus: "none" as const, previewKind: "none" as const,
        previewUrl: null, textPreview: null, errorCode: null,
      })), createdAt: now - 3_600_000,
    },
    {
      id: "file_4", actorRole: "owner", displayName: "run-card.pdf",
      mimeType: "application/pdf", extension: "pdf", sizeBytes: 246_318,
      fileKind: "file", status: "ready", previewStatus: "none", previewKind: "none",
      downloadUrl: "#download-4", shareUrl: null, previewUrl: null, textPreview: null, archiveEntries: [],
      createdAt: now - 7_200_000,
    },
    {
      id: "file_5", actorRole: "recipient", displayName: "screen-capture.mp4",
      mimeType: "video/mp4", extension: "mp4", sizeBytes: 88_102_400,
      fileKind: "file", status: "uploading", previewStatus: "none", previewKind: "none",
      downloadUrl: "#download-5", shareUrl: null, previewUrl: null, textPreview: null, archiveEntries: [],
      createdAt: now - 60_000,
    },
    {
      id: "file_6", actorRole: "owner", displayName: "config.yaml",
      mimeType: "text/yaml", extension: "yaml", sizeBytes: 1_840,
      fileKind: "file", status: "failed", previewStatus: "failed", previewKind: "none",
      downloadUrl: "#download-6", shareUrl: null, previewUrl: null, textPreview: null, archiveEntries: [],
      createdAt: now - 120_000,
    },
  ],
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <div className="jt min-h-screen bg-background">
      <PackageView
        package={mockPackage}
        recipientToken={null}
        ownerMode
        viewerLabel="janekm@gmail.com"
        onRefresh={async () => undefined}
        onSignOut={async () => undefined}
      />
    </div>
  </React.StrictMode>
);
