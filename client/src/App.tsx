import { useEffect } from "react";
import Login from "./components/Login";
import Invite from "./components/Invite";
import Sidebar from "./components/Sidebar";
import ChatView from "./components/ChatView";
import Palette from "./components/Palette";
import Settings from "./components/Settings";
import Friends from "./components/Friends";
import WallView from "./components/Wall";
import Calendar from "./components/Calendar";
import Admin from "./components/Admin";
import Downloads from "./components/Downloads";
import { bootstrap, getState, setState, useApp } from "./lib/store";
import { safeCss } from "./lib/sanitize";
import { Logo } from "./components/Login";

function useTheme() {
  const prefs = useApp((s) => s.prefs);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = prefs.theme;
    const map: Record<string, string | undefined> = {
      "--sc-accent": prefs.custom.accent,
      "--sc-bg": prefs.custom.bg,
      "--sc-panel": prefs.custom.panel,
      "--sc-fg": prefs.custom.text,
      "--sc-mine": prefs.custom.mine,
    };
    for (const [k, v] of Object.entries(map)) {
      const c = safeCss(v);
      if (c) root.style.setProperty(k, c);
      else root.style.removeProperty(k);
    }
    const bg = getComputedStyle(root).getPropertyValue("--sc-bg").trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg || "#0b141a");
  }, [prefs.theme, prefs.custom]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setState((s) => ({ paletteOpen: !s.paletteOpen }));
      } else if (e.key === "Escape") {
        const s = getState();
        if (s.paletteOpen) setState({ paletteOpen: false });
        else if (s.replyTo) setState({ replyTo: null });
        else if (s.mobileMain && window.innerWidth < 768) setState({ mobileMain: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function Main() {
  const view = useApp((s) => s.view);
  switch (view) {
    case "settings":
      return <Settings />;
    case "friends":
      return <Friends />;
    case "wall":
      return <WallView />;
    case "calendar":
      return <Calendar />;
    case "admin":
      return <Admin />;
    case "downloads":
      return <Downloads />;
    default:
      return <ChatView />;
  }
}

function Toast() {
  const t = useApp((s) => s.toast);
  if (!t) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:bottom-6">
      <div className="pop card px-4 py-2 text-sm shadow-xl">{t.text}</div>
    </div>
  );
}

export default function App() {
  const booting = useApp((s) => s.booting);
  const me = useApp((s) => s.me);
  const side = useApp((s) => s.prefs.sidebar);
  const mobileMain = useApp((s) => s.mobileMain);
  const palette = useApp((s) => s.paletteOpen);
  useTheme();
  useShortcuts();

  const invite = location.pathname.match(/^\/invite\/([A-Za-z0-9_-]{20,})$/);

  useEffect(() => {
    if (!invite) bootstrap();
    else setState({ booting: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // botón "atrás" del sistema en móvil vuelve a la lista
  useEffect(() => {
    if (!mobileMain || window.innerWidth >= 768) return;
    history.pushState({ sc: 1 }, "");
    const onPop = () => setState({ mobileMain: false });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [mobileMain]);

  if (invite && !me) return <Invite token={invite[1]!} />;
  if (booting)
    return (
      <div className="app-h flex items-center justify-center">
        <div className="animate-pulse">
          <Logo size={72} />
        </div>
      </div>
    );
  if (!me) return <Login />;

  return (
    <div className={`app-h flex overflow-hidden bg-bg ${side === "right" ? "flex-row-reverse" : ""}`}>
      <aside
        className={`${mobileMain ? "hidden" : "flex"} w-full flex-col border-line bg-panel md:flex md:w-80 lg:w-96 ${
          side === "right" ? "md:border-l" : "md:border-r"
        }`}
      >
        <Sidebar />
      </aside>
      <main className={`${mobileMain ? "flex" : "hidden"} min-w-0 flex-1 flex-col md:flex`}>
        <Main />
      </main>
      {palette && <Palette />}
      <Toast />
    </div>
  );
}
