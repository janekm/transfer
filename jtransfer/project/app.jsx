// Main app: switches between Dashboard/Workspace and between 4 options.

function App() {
  const [screen, setScreen] = React.useState("dashboard");
  const [opt, setOpt] = React.useState("a");

  const optInfo = {
    a: { name: "Calibrate", desc: "The existing system, tightened. Softer shadows, consistent radii, quieter hero, stronger file-card hierarchy." },
    b: { name: "Serif lede", desc: "Same palette. Instrument Serif does more work — headlines and stat numbers become editorial, the hero breathes." },
    c: { name: "Structured", desc: "Keyline-led: 1px borders replace shadows, monospace labels everywhere, denser 5-up file grid, square status tags." },
    d: { name: "Warm signal", desc: "Paper-white bg; the existing gold becomes a real secondary voice. Blue stays for primary CTA." },
  };

  return (
    <div>
      <div className="view-chrome">
        <div className="view-chrome__brand">
          <span style={{
            width: 28, height: 28, borderRadius: 7,
            background: "linear-gradient(135deg, #4977f4, #3c69dd 50%, #d6b86a)",
            color: "#fff", display: "grid", placeItems: "center",
            fontFamily: '"Instrument Serif", serif', fontStyle: "italic", fontSize: 18,
          }}>J</span>
          <span>
            <b>JTransfer</b>
            <small style={{ marginLeft: 8 }}>· design refinement</small>
          </span>
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
          <div className="tabs">
            <button className={screen === "dashboard" ? "on" : ""} onClick={() => setScreen("dashboard")}>Dashboard (index)</button>
            <button className={screen === "workspace" ? "on" : ""} onClick={() => setScreen("workspace")}>Workspace</button>
          </div>
          <div className="subtabs">
            {["a","b","c","d"].map((k) => (
              <button key={k} className={opt === k ? "on" : ""} onClick={() => setOpt(k)}>
                {k.toUpperCase()} · {optInfo[k].name}
              </button>
            ))}
          </div>
        </div>
        <div className="view-chrome__right">
          <span>Option <b style={{ color: "#0f1520" }}>{opt.toUpperCase()}</b></span>
          <span className="kbd">1-4</span>
        </div>
      </div>

      <div className="stage">
        <div className="stage__caption">
          <h2>{optInfo[opt].name} <span>Option {opt.toUpperCase()} · {screen === "dashboard" ? "Dashboard" : "Workspace"}</span></h2>
          <p>{optInfo[opt].desc}</p>
        </div>
        <div className={`frame opt opt-${opt}`}>
          <div className="shell">
            <Sidebar current={screen === "dashboard" ? "home" : "package"} />
            <div className="main">
              {screen === "dashboard" ? (
                <>
                  <Topbar crumbs={[{ label: "Home", bold: true }]} />
                  <Dashboard variant={opt} />
                </>
              ) : (
                <Workspace variant={opt} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

React.useEffect = React.useEffect || (() => {});
ReactDOM.createRoot(document.getElementById("root")).render(<App />);

// Keyboard shortcuts: 1-4 picks option, D/W picks screen.
window.addEventListener("keydown", (e) => {
  const map = { "1": "a", "2": "b", "3": "c", "4": "d" };
  if (map[e.key]) {
    document.querySelectorAll(".subtabs button")[Object.keys(map).indexOf(e.key)]?.click();
  }
});
