import type { Room, User } from "./types";

/** Apodos que el usuario puso a sus contactos (Personalizar chat). */
let aliases: Record<string, string> = {};
export function setAliases(a: Record<string, string> | undefined) {
  aliases = a || {};
}
export function displayName(u: User | undefined | null): string {
  return (u && aliases[u.id]) || u?.display_name || "";
}
export function roomTitle(r: Room, users: Record<string, User>, meId?: string): string {
  if (r.kind === "dm") {
    const other = r.members.find((m) => m !== meId);
    return (other && (aliases[other] || users[other]?.display_name)) || "Chat directo";
  }
  if (r.kind === "group") return `#${r.name}`;
  return r.name;
}

export function roomIcon(r: Room, users: Record<string, User>, meId?: string): { emoji?: string; user?: User } {
  if (r.kind === "dm") {
    const other = r.members.find((m) => m !== meId);
    return { user: other ? users[other] : undefined };
  }
  return { emoji: r.icon || (r.kind === "group" ? "#" : "📝") };
}

export function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function fmtDay(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Hoy";
  if (d.toDateString() === y.toDateString()) return "Ayer";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

export function fmtRelative(ts: number) {
  if (!ts) return "nunca";
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "hace un momento";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return new Date(ts).toLocaleDateString();
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function hashColor(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(h) % 360} 65% 55%)`;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function urlB64ToUint8Array(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export const QUICK_EMOJIS = ["👍", "😂", "❤️", "🔥", "😮", "😢", "🙏", "🎉"];
