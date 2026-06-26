import type { PackageDetailDto } from "../../lib/shared";

export function fetchJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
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

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value < 1024 * 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(value / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function formatDate(value: number): string {
  return new Date(value).toLocaleString();
}

export function formatShortDate(value: number): string {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatRelativeTime(value: number): string {
  const diffMs = value - Date.now();
  const absMs = Math.abs(diffMs);
  if (absMs < 60_000) return "just now";
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  for (const [unit, size] of units) {
    if (absMs >= size || unit === "minute") {
      return formatter.format(Math.round(diffMs / size), unit);
    }
  }
  return "just now";
}

export function fileTypeLabel(file: PackageDetailDto["files"][number]): string {
  if (file.extension) return file.extension.toUpperCase();
  if (file.mimeType) {
    const [, subtype = file.mimeType] = file.mimeType.split("/");
    return subtype.toUpperCase();
  }
  return file.fileKind === "archive" ? "ZIP" : "FILE";
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {}
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  textarea.style.inset = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    if (document.execCommand("copy")) return;
  } catch {}
  finally {
    document.body.removeChild(textarea);
  }
  window.prompt("Copy this link", text);
}

export function initials(value?: string): string {
  const words = (value || "JT")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2);
  return words.map((word) => word[0]?.toUpperCase() ?? "").join("") || "JT";
}
