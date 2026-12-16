import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { api, connect, setToken, IS_DEMO } from "./api";
import Setup, { type ProfileData } from "./Setup";
import Today from "./Today";
import Applications from "./Applications";
import SettingsScreen from "./Settings";
import Stats from "./Stats";
import Profile from "./Profile";
import { applyTheme, setTheme } from "./theme";
import { PauseButton } from "./Pause";
import { AccountSwitch, DemoBanner } from "./Account";
import { RestartButton } from "./Restart";
import { CodeBox } from "./Gmail";
import { PhoneApp, isPhoneView } from "./Phone";
import Assistant, { type Screen } from "./Assistant";

// Demo website only (npm run build:demo); not in the real app's build
const DemoLayer = import.meta.env.VITE_DEMO === "1"
  ? lazy(() => import("./demo/DemoLayer").then(m => ({ default: m.DemoLayer })))
  : () => null;

// Simple line icons (24px grid)
const ICON = {
  today: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  applications: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  more: "M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  sun: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"
};
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

const TABS = [
  { id: "today", label: "Today" },
  { id: "applications", label: "Applications" },
  { id: "more", label: "More" }
] as const;

// Inside "More"
const MORE = [
  { id: "profile", label: "Profile" },
  { id: "stats", label: "Stats" },
  { id: "settings", label: "Settings" }
] as const;

type Tab = typeof TABS[number]["id"];

export default function App() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("today");
  const [name, setName] = useState("");
  const [theme, setThemeState] = useState(() => applyTheme());
  const [needYou, setNeedYou] = useState(0);
  const [more, setMore] = useState<typeof MORE[number]["id"]>("profile");
  const [draft, setDraft] = useState("");
  // A new copy shows the Set up screen first
  const [setup, setSetup] = useState<ProfileData | null>(null);
  const [account, setAccount] = useState<"me" | "demo">("me");

  useEffect(() => { connect().then(setReady); }, []);
  useEffect(() => {
    if (!ready) return;
    api<ProfileData>("/profile").then(p => {
      setSetup(p.setupNeeded ? p : null);
      setName(String(p.sections.personal?.firstName ?? ""));
      setAccount(p.account === "demo" ? "demo" : "me");
    }).catch(() => {});
  }, [ready]);
  const onLoggedOut = useCallback(() => setReady(false), []);
  // "Needs you" count on the Applications tab
  useEffect(() => {
    if (!ready) return;
    let current = true;
    api<{ count: number }>("/needs-you").then(t => { if (current) setNeedYou(t.count); }).catch(() => {});
    return () => { current = false; };
  }, [ready, tab]);

  const screen: Screen = tab === "more" ? more : tab;
  const openScreen = (s: Screen) => {
    if (s === "today" || s === "applications") setTab(s);
    else { setTab("more"); setMore(s); }
  };

  if (ready === null) return <div className="center muted">Loading…</div>;

  if (!ready) {
    return (
      <div className="center">
        <div className="card login">
          <h1>Welcome to CS Basher</h1>
          <p className="muted">Paste your app key once (EXTENSION_TOKEN in backend/.env). With the Chrome extension set up, this step is skipped.</p>
          <input type="password" value={draft} onChange={e => setDraft(e.target.value)} placeholder="App key" />
          <button className="primary" onClick={() => { setToken(draft); setReady(true); }}>Start</button>
        </div>
      </div>
    );
  }

  // Phone: notifications and stats only (applying needs the PC)
  if (isPhoneView()) return <PhoneApp />;

  if (setup) {
    return (
      <div className="app">
        <header className="side"><div className="logo">CS<span>Basher</span></div></header>
        <main><Setup start={setup} onDone={() => { setSetup(null); setTab("today"); }} /></main>
        <Assistant screen="settings" onOpen={() => {}} />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="side">
        <div className="logo">CS<span>Basher</span></div>
        <nav>
          {TABS.map(t => (
            <button key={t.id} className={tab === t.id ? "tab active" : "tab"} onClick={() => setTab(t.id)}>
              <Icon d={ICON[t.id]} />
              <span>{t.label}</span>
              {t.id === "applications" && needYou > 0 && <em className="count">{needYou}</em>}
            </button>
          ))}
        </nav>
        <PauseButton />
        {!IS_DEMO && <AccountSwitch account={account} />}
        {account === "me" && !IS_DEMO && <RestartButton />}
        <button className="theme-switch" onClick={() => setThemeState(setTheme(theme === "dark" ? "light" : "dark"))}>
          <Icon d={theme === "dark" ? ICON.sun : ICON.moon} />
          <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
        </button>
      </header>
      <main>
        {account === "demo" && <DemoBanner />}
        {IS_DEMO ? <Suspense fallback={null}><DemoLayer go={p => openScreen(p)} /></Suspense> : <CodeBox />}
        {tab === "today" && <Today name={name} onLoggedOut={onLoggedOut} onApplications={() => setTab("applications")} onSettings={() => { setTab("more"); setMore("settings"); }} />}
        {tab === "applications" && <Applications />}
        {tab === "more" && (
          <>
            <div className="chips segmented">
              {MORE.map(m => (
                <button key={m.id} className={more === m.id ? "chip active" : "chip"} onClick={() => setMore(m.id)}>{m.label}</button>
              ))}
            </div>
            {more === "profile" && <Profile />}
            {more === "stats" && <Stats />}
            {more === "settings" && <SettingsScreen />}
          </>
        )}
      </main>
      {!IS_DEMO && <Assistant screen={screen} onOpen={openScreen} />}
    </div>
  );
}
