import { useEffect, useState } from "react";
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
import { bootstrap, getState, setState, toast, useApp, wallBack } from "./lib/store";
import { applyToDom, computeEffective, onThemeChange, toggleSafeMode, isSafeMode } from "./lib/theme-engine";
import Unlock from "./components/Unlock";
import ThemeStudio from "./components/ThemeStudio";
import TopNav from "./components/TopNav";
import { Logo } from "./components/Login";
import { Icon } from "./components/Icon";
import { UpdateBanner } from "./components/UpdateBanner";
import { NotifyPrompt } from "./components/NotifyPrompt";
import { ChangelogModal } from "./components/Changelog";
import { IncomingCall } from "./components/Voice";
import { recoverRecordings } from "./lib/recorder";
import { initPresence } from "./lib/presence";
import { initCallBackground } from "./lib/callbg";
import { CallBubble } from "./components/CallBubble";
import { RemoteLayer } from "./components/RemoteDesktop";
import { AndroidCallsPrompt } from "./components/AndroidCalls";
import { ShareTargetModal } from "./components/ShareTarget";
import { UserLayer } from "./components/UserCard";
import { ChatLockLayer } from "./components/ChatLockLayer";
import { DiscoHost } from "./components/Disco";
import { ProfileEditorLayer } from "./components/ProfileEditor";

function useThemeEngine() {
  const prefs = useApp((s) => s.prefs);
  const view = useApp((s) => s.view);
  const room = useApp((s) => (s.activeRoom ? s.rooms[s.activeRoom] : null));
  const users = useApp((s) => s.users);
  const meId = useApp((s) => s.me?.id);
  const [rev, setRev] = useState(0);
  useEffect(() => onThemeChange(() => setRev((r) => r + 1)), []);
  useEffect(() => void recoverRecordings(), []);
  useEffect(() => {
    if (meId) {
      initPresence();
      initCallBackground();
    }
  }, [meId]);
  const ctxRoom = view === "chat" ? room : null;
  const peerId = ctxRoom?.kind === "dm" ? ctxRoom.members.find((u) => u !== meId) : undefined;
  const peer = peerId ? users[peerId] : null;
  useEffect(() => {
    const ctx = { room: ctxRoom, peer };
    const eff = computeEffective(prefs, ctx);
    applyToDom(eff, ctx);
    setState({ ui: eff.ui, themeErrors: eff.errors });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, ctxRoom?.id, peer?.id, rev]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setState((s) => ({ paletteOpen: !s.paletteOpen }));
      } else if (e.ctrlKey && e.shiftKey && e.key === "Backspace") {
        // modo seguro: desactiva tu CSS/JSON personalizado si un tema rompe la interfaz
        e.preventDefault();
        toggleSafeMode();
        toast(isSafeMode() ? "🛟 Modo seguro: CSS/JSON personalizado desactivado" : "🎨 Tema personalizado reactivado");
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
    case "studio":
      return <ThemeStudio />;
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
  const side = useApp((s) => s.ui.sidebar);
  const locked = useApp((s) => s.locked);
  const [drawer, setDrawer] = useState(false);
  const mobileMain = useApp((s) => s.mobileMain);
  const palette = useApp((s) => s.paletteOpen);
  useThemeEngine();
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
    const onPop = () => {
      // «atrás» del sistema en un muro abierto desde un chat → vuelve a ese chat
      if (wallBack()) {
        history.pushState({ sc: 1 }, "");
        return;
      }
      setState({ mobileMain: false });
    };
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
  if (locked) return <Unlock />;

  // Layout configurable desde el JSON: left | right | top | floating (en móvil siempre una columna)
  const top = side === "top";
  const floating = side === "floating";
  return (
    <div className={`sc-layout app-shell app-h flex overflow-hidden bg-bg ${top ? "md:flex-col" : side === "right" ? "flex-row-reverse" : ""}`}>
      {top && (
        <div className="hidden md:block">
          <TopNav />
        </div>
      )}
      <aside
        className={`sc-sidebar sidebar ${mobileMain ? "hidden" : "flex"} w-full flex-col border-line bg-panel md:w-80 lg:w-96 ${
          top || floating ? "md:hidden" : "md:flex"
        } ${side === "right" ? "md:border-l" : "md:border-r"}`}
      >
        <Sidebar />
      </aside>
      {floating && drawer && (
        <div className="fixed inset-0 z-30 hidden bg-black/40 md:block" onClick={() => setDrawer(false)}>
          <aside className="pop absolute top-3 bottom-3 left-3 flex w-80 flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl lg:w-96" onClick={(e) => e.stopPropagation()}>
            <Sidebar />
          </aside>
        </div>
      )}
      {floating && (
        <button
          className="sc-fab fixed bottom-24 left-4 z-30 hidden h-12 w-12 items-center justify-center rounded-full bg-accent text-xl text-onaccent shadow-xl md:flex"
          onClick={() => setDrawer(!drawer)}
          title="Chats"
        >
          <Icon name="chat" />
        </button>
      )}
      <main className={`sc-main main-area ${mobileMain ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col md:flex`}>
        <Main />
      </main>
      {palette && <Palette />}
      <Toast />
      <UpdateBanner />
      <NotifyPrompt />
      <ChangelogModal />
      <IncomingCall />
      <CallBubble />
      <RemoteLayer />
      <AndroidCallsPrompt />
      <ShareTargetModal />
      <UserLayer />
      <ProfileEditorLayer />
      <ChatLockLayer />
      <DiscoHost />
    </div>
  );
}
