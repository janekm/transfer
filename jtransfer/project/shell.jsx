// Shared structural components. Each option wraps these and layers its CSS overrides.

function Sidebar({ current = "home", sessionEmail = "jane@jtransfer.app", extraLabel }) {
  return (
    <aside className="side">
      <div className="side__brand">
        <div className="side__logo">J</div>
        <div className="side__name">
          JTransfer
          <small>{extraLabel || "transfer ledger"}</small>
        </div>
      </div>

      <div className="side__ws">
        <div className="side__ws-left">
          <div className="ws-sq">J</div>
          <div className="side__ws-name">Owner workspace</div>
        </div>
        <span className="side__ws-ch"><Icon name="chevron" size={14} /></span>
      </div>

      <div className="side__group">
        <div className="side__label">Workspace</div>
        <a className={`side__item ${current === "home" ? "is-current" : ""}`}>
          <Icon name="home" size={15} /> Home
        </a>
        <a className={`side__item ${current === "package" ? "is-current" : ""}`}>
          <Icon name="folder" size={15} /> Packages
          <span style={{ marginLeft: "auto", fontFamily: '"Geist Mono", monospace', fontSize: 11, color: "var(--text-3)" }}>6</span>
        </a>
        <a className="side__item">
          <Icon name="inbox" size={15} /> Inbox
        </a>
        <a className="side__item">
          <Icon name="clock" size={15} /> Activity
        </a>
      </div>

      <div className="side__group">
        <div className="side__label">Recent</div>
        {MOCK_PACKAGES.slice(0, 3).map((p) => (
          <a key={p.id} className="side__item" style={{ fontWeight: 400 }}>
            <span style={{
              width: 7, height: 7, borderRadius: "50%",
              background: p.tone === "live" ? "var(--success)" : p.tone === "processing" ? "var(--warn)" : "var(--text-4)"
            }} />
            <span style={{
              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              fontSize: 12.5,
            }}>{p.title}</span>
          </a>
        ))}
      </div>

      <div className="side__bottom">
        <div className="side__user">
          <div className="side__avatar">JM</div>
          <div className="side__user-meta">
            Jane Mercer
            <small>{sessionEmail}</small>
          </div>
        </div>
      </div>
    </aside>
  );
}

function Topbar({ crumbs = [{ label: "Home" }] }) {
  return (
    <div className="topbar">
      <div className="crumbs">
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <span className="sep">/</span> : null}
            {c.bold ? <b>{c.label}</b> : <span>{c.label}</span>}
          </React.Fragment>
        ))}
      </div>
      <div className="topbar__actions">
        <div className="search">
          <Icon name="search" size={15} />
          <input placeholder="Search packages, files, recipients…" />
          <span className="kbd">⌘K</span>
        </div>
        <button className="btn"><Icon name="sparkle" size={14} /> What's new</button>
      </div>
    </div>
  );
}

function Dashboard({ variant = "a" }) {
  const total = MOCK_PACKAGES.reduce((s, p) => s + p.bytes, 0);
  const openPkgs = MOCK_PACKAGES.filter((p) => p.status === "open");
  const processing = openPkgs.filter((p) => p.tone === "processing").length;

  return (
    <div className="page">
      <section className="hero">
        <div>
          <div className="hero__kicker">
            <span className="dot" /> Workspace overview
          </div>
          <h1>
            Move files through a <em>single</em> workspace.
          </h1>
          <p>
            Create a titled package, upload what you need, share the recipient link, and let both
            sides work in the same exchange history.
          </p>
          <div className="cta-row">
            <button className="btn btn--primary"><Icon name="plus" size={14} /> Create package</button>
            <button className="btn"><Icon name="link" size={14} /> Paste recipient link</button>
          </div>
        </div>
        <div className="hero__stat">
          <div className="stat">
            <div className="stat__label">Packages</div>
            <div className="stat__val">{MOCK_PACKAGES.length}</div>
            <div className="stat__change">{openPkgs.length} open · {processing} processing</div>
          </div>
          <div className="stat">
            <div className="stat__label">Storage</div>
            <div className="stat__val">{formatBytes(total)}</div>
            <div className="stat__change">across {MOCK_PACKAGES.length} packages</div>
          </div>
          <div className="stat">
            <div className="stat__label">Transferred 7d</div>
            <div className="stat__val">12.4<span style={{ fontSize: 18, color: "var(--text-3)" }}> GB</span></div>
            <div className="stat__change">+3 recipients active</div>
          </div>
          <div className="stat">
            <div className="stat__label">Latest</div>
            <div className="stat__val" style={{ fontSize: 18 }}>Q2 campaign review</div>
            <div className="stat__change">Apr 16 · 14 files</div>
          </div>
        </div>
      </section>

      <section className="panel" style={{ marginBottom: 20 }}>
        <div className="panel__head">
          <h3>Active packages <span className="count" style={{ marginLeft: 8, fontFamily: '"Geist Mono", monospace', fontSize: 12, color: "var(--text-3)", fontWeight: 400 }}>{openPkgs.length}</span></h3>
          <div style={{ display: "flex", gap: 8 }}>
            <div className="tabs">
              <button className="on">Open <span className="n">{openPkgs.length}</span></button>
              <button>Closed <span className="n">1</span></button>
              <button>Expired <span className="n">1</span></button>
            </div>
          </div>
        </div>
        {openPkgs.map((p) => (
          <div className="row" key={p.id}>
            <span className={`row__dot ${p.tone === "processing" ? "w" : p.tone === "idle" ? "c" : ""}`} />
            <div>
              <div className="row__title">{p.title}</div>
              <div className="row__meta">
                <span className="chip chip--neutral" style={{ marginRight: 8 }}>
                  <span style={{ fontFamily: '"Geist Mono", monospace' }}>{p.id}</span>
                </span>
                → {p.recipient} · {p.activity}
              </div>
            </div>
            <div style={{ textAlign: "right", fontFamily: '"Geist Mono", monospace', fontSize: 12, color: "var(--text-2)" }}>
              {p.files} files<br />
              <span style={{ color: "var(--text-3)", fontSize: 11 }}>{formatBytes(p.bytes)}</span>
            </div>
            <div className="row__time">{p.when}</div>
          </div>
        ))}
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 20 }}>
        <div className="panel">
          <div className="panel__head">
            <h3>Recent activity</h3>
            <span className="sub">live</span>
          </div>
          {[
            { tone: "ok", text: <><b>Holly Barlow</b> uploaded <b>4 files</b> to Q2 campaign review</>, when: "8m ago" },
            { tone: "ok", text: <>Preview ready for <b>cover-hero.R01.tif</b></>, when: "12m ago" },
            { tone: "w", text: <>3 previews queued on Branded masters — Kelvin</>, when: "22m ago" },
            { tone: "ok", text: <><b>counsel@mercer-doyle.law</b> downloaded Legal redline 04</>, when: "3h ago" },
            { tone: "c", text: <>Link rotated on Podcast S2E07 raw tape</>, when: "yesterday" },
          ].map((a, i) => (
            <div className="row" key={i}>
              <span className={`row__dot ${a.tone === "w" ? "w" : a.tone === "c" ? "c" : ""}`} />
              <div className="row__title" style={{ fontWeight: 400, color: "var(--text-2)" }}>{a.text}</div>
              <div />
              <div className="row__time">{a.when}</div>
            </div>
          ))}
        </div>

        <div className="panel">
          <div className="panel__head">
            <h3>Closed & expired</h3>
            <a className="btn btn--ghost" style={{ padding: "4px 8px", fontSize: 12 }}>View all</a>
          </div>
          {MOCK_PACKAGES.filter((p) => p.status !== "open").map((p) => (
            <div className="row" key={p.id}>
              <span className={`row__dot ${p.tone === "expired" ? "x" : "c"}`} />
              <div>
                <div className="row__title">{p.title}</div>
                <div className="row__meta">{p.recipient}</div>
              </div>
              <span className={`chip ${p.tone === "expired" ? "chip--crit" : "chip--neutral"}`}>
                {p.status}
              </span>
              <div className="row__time">{p.when}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Workspace({ variant = "a" }) {
  return (
    <div className="page page--package">
      <div className="workspace-header">
        <div className="search">
          <Icon name="search" size={15} />
          <input placeholder="Search in Q2 campaign review…" />
          <span className="kbd">⌘F</span>
        </div>
        <div className="workspace-header__actions">
          <span className="icon-action" title="Upload"><Icon name="upload" size={16} /></span>
          <span className="icon-action" title="Copy link"><Icon name="copy" size={16} /></span>
          <span className="icon-action" title="Rotate"><Icon name="rotate" size={16} /></span>
          <span className="icon-action" title="Download zip"><Icon name="download" size={16} /></span>
          <span className="icon-action is-danger" title="Close"><Icon name="lock" size={16} /></span>
          <div style={{ width: 1, height: 24, background: "var(--border)", margin: "0 4px" }} />
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <div style={{
              width: 30, height: 30, borderRadius: "50%",
              background: "linear-gradient(135deg, var(--accent), #7ca3ff)",
              color: "#fff", display: "grid", placeItems: "center",
              fontSize: 11, fontWeight: 700
            }}>JM</div>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>jane@jtransfer</span>
            <Icon name="chevron" size={14} />
          </div>
        </div>
      </div>

      <header className="pkg-hero">
        <div>
          <div className="pkg-hero__eyebrow">
            <a>Packages</a> <span>/</span> <span>pkg_3f8a</span>
          </div>
          <h1>Q2 <em className="serif">campaign</em> review</h1>
          <div className="pkg-hero__meta">
            <span className="chip chip--ok"><span className="dot" /> Open</span>
            <span className="sep">·</span>
            <span>created Apr 16 · expires in 9 days</span>
            <span className="sep">·</span>
            <span className="mono">14 files · 842.0 MB</span>
            <span className="sep">·</span>
            <span>with <b style={{ color: "var(--text)" }}>holly@fieldnotes.studio</b></span>
          </div>
        </div>
        <div className="pkg-hero__share">
          <div>
            <div className="label">Recipient link</div>
            <div className="url">jtransfer.app/u/k9P4-tQ8w-m2Xh</div>
          </div>
          <span className="icon-action" title="Copy"><Icon name="copy" size={15} /></span>
        </div>
      </header>

      <div className="upload-inline">
        <div className="upload-inline__ic"><Icon name="upload" size={18} /></div>
        <div className="upload-inline__text">
          <h4>Drop files to upload</h4>
          <p>or click to browse · max 25 MB per single upload, multipart above</p>
        </div>
        <div className="upload-inline__cta">
          <button className="btn btn--primary">Select files</button>
        </div>
      </div>

      <div className="files-head">
        <div>
          <h2 style={{ display: "inline" }}>Files <span className="count">{MOCK_FILES.length}</span></h2>
        </div>
        <div className="tabs">
          <button className="on">All <span className="n">{MOCK_FILES.length}</span></button>
          <button>From you <span className="n">{MOCK_FILES.filter((f) => f.role === "you").length}</span></button>
          <button>From them <span className="n">{MOCK_FILES.filter((f) => f.role === "them").length}</span></button>
          <button>Processing <span className="n">1</span></button>
        </div>
      </div>

      <div className="files-grid">
        {MOCK_FILES.map((f) => (
          <article key={f.id} className="fb-card">
            <div className="fb-thumb">
              <Placeholder label={f.ext} ext={f.meta.includes("×") ? f.meta : ""} tone={variant === "d" ? "warm" : "cool"} />
              <div className="fb-thumb__meta">
                <span className={`fb-role ${f.role === "them" ? "rec" : ""}`}>{f.role === "you" ? "You" : "Them"}</span>
              </div>
              <span className={`fb-status ${f.status === "ready" ? "ready" : "proc"}`}>
                <span className="dot" /> {f.status === "ready" ? "ready" : "processing"}
              </span>
            </div>
            <div className="fb-body">
              <h4>{f.name}</h4>
              <div className="meta">
                <span>{f.ext}</span>
                <span className="sep">·</span>
                <span>{formatBytes(f.size)}</span>
                <span className="sep">·</span>
                <span>{f.added}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

Object.assign(window, { Sidebar, Topbar, Dashboard, Workspace });
