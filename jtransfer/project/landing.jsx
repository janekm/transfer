// Landing (signed-out index) + magic-link auth flow.
// Two variations share the same auth modal; they differ only in layout/type scale.
// Warm-signal palette is inherited from .opt-d on the outer frame.

/* -------- Auth modal ----------
   States: "email" | "sent" | "error" | "success"
   When open, covers the landing. Closable by backdrop click or X.
*/
function AuthModal({ open, onClose, presetEmail = "" }) {
  const [step, setStep] = React.useState("email");
  const [email, setEmail] = React.useState(presetEmail);
  const [code, setCode] = React.useState(["", "", "", "", "", ""]);
  const [err, setErr] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const codeRefs = React.useRef([]);

  React.useEffect(() => {
    if (!open) {
      // reset state a beat after close so animation stays clean
      const t = setTimeout(() => { setStep("email"); setCode(["","","","","",""]); setErr(""); }, 260);
      return () => clearTimeout(t);
    }
    if (presetEmail) setEmail(presetEmail);
  }, [open, presetEmail]);

  if (!open) return null;

  const submitEmail = (e) => {
    e?.preventDefault();
    if (!email || !email.includes("@")) { setErr("Enter a valid email"); return; }
    setErr(""); setSending(true);
    setTimeout(() => { setSending(false); setStep("sent"); setTimeout(() => codeRefs.current[0]?.focus(), 80); }, 420);
  };

  const handleCodeChange = (i, v) => {
    const ch = v.replace(/\D/g, "").slice(-1);
    const next = [...code]; next[i] = ch; setCode(next);
    if (ch && i < 5) codeRefs.current[i + 1]?.focus();
    if (next.every((c) => c !== "")) {
      // simulate verify
      const full = next.join("");
      if (full === "000000") { setStep("error"); setErr("That code is invalid or expired."); return; }
      setStep("success");
    }
  };
  const handleCodeKey = (i, e) => {
    if (e.key === "Backspace" && !code[i] && i > 0) codeRefs.current[i - 1]?.focus();
    if (e.key === "ArrowLeft" && i > 0) codeRefs.current[i - 1]?.focus();
    if (e.key === "ArrowRight" && i < 5) codeRefs.current[i + 1]?.focus();
  };
  const handleCodePaste = (e) => {
    const paste = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6);
    if (!paste) return;
    e.preventDefault();
    const next = paste.padEnd(6, "").split("").slice(0, 6);
    while (next.length < 6) next.push("");
    setCode(next);
    codeRefs.current[Math.min(paste.length, 5)]?.focus();
    if (paste.length === 6) {
      if (paste === "000000") { setStep("error"); setErr("That code is invalid or expired."); return; }
      setStep("success");
    }
  };

  return (
    <div className="auth-backdrop" onClick={(e) => { if (e.target.classList.contains("auth-backdrop")) onClose?.(); }}>
      <div className={`auth-modal step-${step}`} role="dialog" aria-modal="true">
        <button className="auth-modal__x" onClick={onClose} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>

        {step === "email" && (
          <>
            <div className="auth-eyebrow"><span className="dot" /> Sign in</div>
            <h2 className="auth-h">Welcome to <em>JTransfer</em>.</h2>
            <p className="auth-sub">We'll send a six-digit code to your email. No password.</p>
            <form onSubmit={submitEmail} className="auth-form">
              <label className="auth-field">
                <span>Email</span>
                <input
                  type="email" autoFocus
                  value={email} onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@studio.com"
                />
              </label>
              {err && <div className="auth-err">{err}</div>}
              <button type="submit" className="btn btn--primary auth-submit" disabled={sending}>
                {sending ? "Sending…" : "Send code →"}
              </button>
              <div className="auth-foot">
                By continuing you agree to the <a>terms</a> and <a>privacy policy</a>.
              </div>
            </form>
          </>
        )}

        {(step === "sent" || step === "error") && (
          <>
            <div className="auth-eyebrow"><span className="dot" /> Check your inbox</div>
            <h2 className="auth-h">Enter the <em>code</em>.</h2>
            <p className="auth-sub">
              We sent a six-digit code to <b>{email}</b>. It expires in 15 minutes.
            </p>
            <div className={`code-row ${step === "error" ? "is-err" : ""}`} onPaste={handleCodePaste}>
              {code.map((ch, i) => (
                <input
                  key={i}
                  ref={(el) => (codeRefs.current[i] = el)}
                  value={ch}
                  onChange={(e) => handleCodeChange(i, e.target.value)}
                  onKeyDown={(e) => handleCodeKey(i, e)}
                  inputMode="numeric" maxLength={1}
                  aria-label={`Digit ${i + 1}`}
                />
              ))}
            </div>
            {err && <div className="auth-err">{err}</div>}
            <div className="auth-foot" style={{ marginTop: 18, display: "flex", justifyContent: "space-between" }}>
              <button className="btn btn--ghost" onClick={() => { setStep("email"); setErr(""); }}>
                ← Use different email
              </button>
              <button className="btn btn--ghost">Resend code</button>
            </div>
          </>
        )}

        {step === "success" && (
          <>
            <div className="auth-success">
              <div className="auth-success__ring">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12 5 5L20 7" />
                </svg>
              </div>
              <div className="auth-eyebrow" style={{ justifyContent: "center", marginTop: 14 }}><span className="dot" /> Signed in</div>
              <h2 className="auth-h" style={{ textAlign: "center" }}>Welcome back, <em>Jane</em>.</h2>
              <p className="auth-sub" style={{ textAlign: "center" }}>Taking you to your workspace…</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* -------- Landing: Quieter (centered) -------- */
function LandingQuiet({ onStart }) {
  const [email, setEmail] = React.useState("");
  return (
    <div className="land land--quiet">
      <header className="land__nav">
        <div className="land__mark">
          <span className="land__mark-j">J</span>
          <span className="land__mark-name">JTransfer</span>
        </div>
        <nav className="land__nav-right">
          <a>Pricing</a>
          <a>Docs</a>
          <button className="btn" onClick={() => onStart("")}>Sign in</button>
        </nav>
      </header>

      <main className="land__main">
        <div className="land__eyebrow"><span className="dot" /> File handoffs, paperwork-free</div>
        <h1 className="land__h">
          Simpler file transfers <em>that actually work.</em>
        </h1>
        <p className="land__sub">
          Titled packages, recipient links, clean exchange history — for both sides.
        </p>

        <form className="land__auth" onSubmit={(e) => { e.preventDefault(); onStart(email); }}>
          <div className="land__field">
            <span className="land__field-label">Email</span>
            <input
              type="email" placeholder="you@studio.com"
              value={email} onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn--primary">Continue →</button>
        </form>
        <div className="land__note">Six-digit code, no password.</div>

        <figure className="land__preview">
          <div className="land__preview-chrome">
            <span /><span /><span />
            <div className="land__preview-url">jtransfer.app/p/q2-campaign-review</div>
          </div>
          <MockPreview variant="quiet" />
        </figure>
      </main>

      <footer className="land__foot">
        <span>© 2026 JTransfer</span>
        <span className="sep">·</span>
        <a>status</a>
        <a>changelog</a>
        <a>security</a>
      </footer>
    </div>
  );
}

/* -------- Landing: Bolder (split) -------- */
function LandingBold({ onStart }) {
  const [email, setEmail] = React.useState("");
  return (
    <div className="land land--bold">
      <header className="land__nav">
        <div className="land__mark">
          <span className="land__mark-j">J</span>
          <span className="land__mark-name">JTransfer</span>
        </div>
        <nav className="land__nav-right">
          <a>Pricing</a>
          <a>Docs</a>
          <button className="btn" onClick={() => onStart("")}>Sign in</button>
        </nav>
      </header>

      <main className="land__split">
        <section className="land__left">
          <div className="land__eyebrow"><span className="dot" /> The exchange ledger</div>
          <h1 className="land__h">
            Simpler <em>file transfers</em><br />that actually work.
          </h1>
          <p className="land__sub">
            One titled package, one recipient link, one exchange history. No "did you get my file?" ever again.
          </p>

          <form className="land__auth" onSubmit={(e) => { e.preventDefault(); onStart(email); }}>
            <div className="land__field">
              <span className="land__field-label">Email</span>
              <input
                type="email" placeholder="you@studio.com"
                value={email} onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn--primary">Continue →</button>
          </form>
          <div className="land__note">Six-digit code · no password · free to start</div>

          <dl className="land__feats">
            <div><dt>Multipart uploads</dt><dd>multi-GB files, resume on disconnect</dd></div>
            <div><dt>Recipient links</dt><dd>no account required for them</dd></div>
            <div><dt>Expiring & rotatable</dt><dd>you stay in control of access</dd></div>
          </dl>
        </section>

        <section className="land__right">
          <figure className="land__preview land__preview--tall">
            <div className="land__preview-chrome">
              <span /><span /><span />
              <div className="land__preview-url">jtransfer.app/p/q2-campaign-review</div>
            </div>
            <MockPreview variant="bold" />
          </figure>
        </section>
      </main>

      <footer className="land__foot">
        <span>© 2026 JTransfer</span>
        <span className="sep">·</span>
        <a>status</a>
        <a>changelog</a>
        <a>security</a>
      </footer>
    </div>
  );
}

/* -------- Mock app preview used on landing figures -------- */
function MockPreview({ variant = "quiet" }) {
  const files = MOCK_FILES.slice(0, 6);
  return (
    <div className="mpv">
      <div className="mpv__bar">
        <div className="mpv__crumbs">
          Packages <span className="sep">/</span>
          <b>Q2 <em>campaign</em> review</b>
          <span className="chip chip--ok"><span className="dot" /> Open</span>
        </div>
        <div className="mpv__bar-right">
          <span className="mpv__ic" /><span className="mpv__ic" /><span className="mpv__ic" /><span className="mpv__ic" />
        </div>
      </div>
      <div className="mpv__grid">
        {files.map((f) => (
          <div key={f.id} className="mpv__card">
            <div className="mpv__thumb" style={{ aspectRatio: "4 / 3" }}>
              <Placeholder label={f.ext} ext="" tone="warm" />
              <span className={`mpv__role ${f.role === "them" ? "rec" : ""}`}>{f.role === "you" ? "You" : "Them"}</span>
            </div>
            <div className="mpv__body">
              <div className="mpv__name">{f.name}</div>
              <div className="mpv__meta">{f.ext} · {formatBytes(f.size)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

Object.assign(window, { AuthModal, LandingQuiet, LandingBold });
