// Mock data + shared helpers. Uses the existing system's tokens.

const MOCK_PACKAGES = [
  { id: "pkg_3f8a", title: "Q2 campaign review", status: "open", files: 14, bytes: 842 * 1024 * 1024, createdAt: "Apr 16", recipient: "holly@fieldnotes.studio", activity: "Holly uploaded 4 files", when: "8m ago", tone: "live" },
  { id: "pkg_21c7", title: "Branded masters — Kelvin", status: "open", files: 31, bytes: 2.3 * 1024 * 1024 * 1024, createdAt: "Apr 14", recipient: "kelvin.park@outside.studio", activity: "3 previews queued", when: "22m ago", tone: "processing" },
  { id: "pkg_9a04", title: "Legal redline 04 — counsel", status: "open", files: 3, bytes: 18.4 * 1024 * 1024, createdAt: "Apr 12", recipient: "counsel@mercer-doyle.law", activity: "Downloaded by counsel", when: "3h ago", tone: "live" },
  { id: "pkg_b170", title: "Podcast S2E07 raw tape", status: "open", files: 9, bytes: 4.1 * 1024 * 1024 * 1024, createdAt: "Apr 09", recipient: "post@stillroom.fm", activity: "You shared the link", when: "yesterday", tone: "idle" },
  { id: "pkg_ed32", title: "Investor deck v8 final", status: "closed", files: 4, bytes: 62 * 1024 * 1024, createdAt: "Apr 02", recipient: "s.mira@northfield.vc", activity: "Package closed", when: "Apr 07", tone: "closed" },
  { id: "pkg_4b09", title: "Wedding RAW handoff — Nava", status: "expired", files: 221, bytes: 38.7 * 1024 * 1024 * 1024, createdAt: "Mar 24", recipient: "nava@helios.photo", activity: "Expired", when: "12d ago", tone: "expired" },
];

const MOCK_FILES = [
  { id: "f1", name: "cover-hero.R01.tif", kind: "image", size: 84.2 * 1024 * 1024, status: "ready", role: "you", added: "just now", ext: "TIF", meta: "5400 × 3600" },
  { id: "f2", name: "spring-24.final.psd", kind: "image", size: 412 * 1024 * 1024, status: "processing", role: "you", added: "2m ago", ext: "PSD", meta: "building preview" },
  { id: "f3", name: "campaign-brief.v4.pdf", kind: "doc", size: 2.1 * 1024 * 1024, status: "ready", role: "them", added: "18m ago", ext: "PDF", meta: "24 pages" },
  { id: "f4", name: "outdoor-plate-03.raw", kind: "image", size: 128 * 1024 * 1024, status: "ready", role: "them", added: "24m ago", ext: "RAW", meta: "7952 × 5304" },
  { id: "f5", name: "voiceover_mix_v2.wav", kind: "audio", size: 38 * 1024 * 1024, status: "ready", role: "you", added: "1h ago", ext: "WAV", meta: "04:12" },
  { id: "f6", name: "motion_boards.zip", kind: "archive", size: 624 * 1024 * 1024, status: "ready", role: "you", added: "3h ago", ext: "ZIP", meta: "48 items" },
  { id: "f7", name: "feedback-round-02.docx", kind: "doc", size: 112 * 1024, status: "ready", role: "them", added: "yesterday", ext: "DOCX", meta: "6 pages" },
  { id: "f8", name: "logo-mark-final.svg", kind: "image", size: 24 * 1024, status: "ready", role: "you", added: "yesterday", ext: "SVG", meta: "vector" },
];

function formatBytes(value) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// Striped placeholder for file previews — matches the existing preview-fallback vibe.
function Placeholder({ label = "image", ext = "", tone = "cool" }) {
  const palettes = {
    cool: { a: "#dde6f2", b: "#ccd8e9", stripe: "rgba(15,21,32,0.04)", fg: "rgba(24,37,58,0.42)" },
    warm: { a: "#efe8dc", b: "#e4d8c4", stripe: "rgba(60,40,20,0.05)", fg: "rgba(80,55,30,0.48)" },
    neutral: { a: "#e8ebf0", b: "#dde1e8", stripe: "rgba(15,21,32,0.04)", fg: "rgba(24,37,58,0.42)" },
  };
  const p = palettes[tone] || palettes.cool;
  return (
    <div style={{
      position: "absolute", inset: 0,
      background: `repeating-linear-gradient(135deg, ${p.a} 0 14px, ${p.b} 14px 15px, ${p.a} 15px 16px)`,
      display: "grid", placeItems: "center",
      fontFamily: '"Geist Mono", "JetBrains Mono", ui-monospace, monospace',
      fontSize: 10, letterSpacing: "0.14em",
      color: p.fg, textTransform: "uppercase",
    }}>
      <div style={{ textAlign: "center", lineHeight: 1.6 }}>
        <div style={{ fontSize: 9, opacity: 0.65 }}>preview</div>
        <div style={{ marginTop: 2 }}>{label}{ext ? ` · ${ext}` : ""}</div>
      </div>
    </div>
  );
}

// Icon set — stroke-based to match the existing lucide-react usage.
function Icon({ name, size = 16, strokeWidth = 1.9 }) {
  const P = {
    search: <><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/></>,
    download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></>,
    copy: <><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
    rotate: <><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v5h-5"/></>,
    lock: <><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></>,
    trash: <><path d="M3 6h18"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></>,
    chevron: <><path d="m6 9 6 6 6-6"/></>,
    chevronRight: <><path d="m9 6 6 6-6 6"/></>,
    home: <><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-5H10v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></>,
    folder: <><path d="M4 4h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></>,
    archive: <><rect x="3" y="3" width="18" height="5"/><path d="M5 8v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/></>,
    clock: <><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></>,
    link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>,
    more: <><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/></>,
    inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></>,
    sparkle: <><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      {P[name]}
    </svg>
  );
}

Object.assign(window, { MOCK_PACKAGES, MOCK_FILES, formatBytes, Placeholder, Icon });
