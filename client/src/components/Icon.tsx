// Iconos SVG de la interfaz (Lucide, licencia ISC; solo se empaquetan los que se usan).
//
// 100% personalizables desde tu Custom CSS:
//   :root { --sc-icon-size: 1.15em; --sc-icon-stroke: 2; --sc-icon-color: currentColor; }
//   .sc-icon            → todos los iconos
//   .sc-icon-send       → un icono concreto (sc-icon-<nombre>, ver ICONS abajo)
//   .sidebar .sc-icon   → los de un área
// Heredan el color del texto (currentColor), así que se ven bien en cualquier tema.
import type { ReactNode } from "react";
import {
  AlarmClock, ArrowLeft, Ban, BarChart3, Bell, BellOff, BookOpen, Bot, Brain, CalendarDays, Camera, Check, ChevronDown, ChevronUp, CircleHelp, Clipboard, Clock,
  Cloud, Code2, Copy, Crown, Download, Eye, EyeOff, FileText, FlaskConical, Forward, Frame, Gamepad2, Ghost, Globe, Hand, Hash, Heart, Image, Info, KeyRound,
  Laptop, LayoutGrid, Lightbulb, LifeBuoy, Link, ListChecks, Lock, LockOpen, LogOut, Mail, MessageCircle, Mic, Monitor, MoreVertical, Music, NotebookPen,
  Package, Palette, Paperclip, PartyPopper, Pencil, Phone, Pin, Plus, Puzzle, RefreshCw, Reply, Rocket, RotateCcw, Save, Search, SendHorizontal, Settings,
  Shield, ShieldCheck, SlidersHorizontal, Smartphone, Smile, Sparkles, Star, Sticker, Tag, Trash2, TriangleAlert, Type, Undo2, Unplug, Upload, User,
  UserPlus, Users, Video, Volume2, Waypoints, Wand2, WifiOff, X, Zap, MicOff, Headphones, HeadphoneOff, PhoneOff, PhoneIncoming, VideoOff,
  ScreenShare, ScreenShareOff, Maximize2, Minimize2, Signal, VolumeX, Keyboard, CheckCheck, ChevronsDown, Disc, Square, FolderOpen, Play, PhoneMissed, Ticket, Trophy, Medal, Flame, Clapperboard, type LucideIcon,
} from "lucide-react";

export const ICONS = {
  chat: MessageCircle, friends: Users, users: Users, wall: LayoutGrid, calendar: CalendarDays, apps: Smartphone, settings: Settings, admin: Shield,
  search: Search, sync: RefreshCw, bell: Bell, "bell-off": BellOff, lock: Lock, unlock: LockOpen, attach: Paperclip, edit: Pencil, reply: Reply,
  trash: Trash2, pin: Pin, emoji: Smile, send: SendHorizontal, mic: Mic, bot: Bot, warning: TriangleAlert, offline: WifiOff, note: NotebookPen,
  link: Link, palette: Palette, zap: Zap, download: Download, upload: Upload, save: Save, lab: FlaskConical, brain: Brain, sparkles: Sparkles,
  ghost: Ghost, tag: Tag, book: BookOpen, alarm: AlarmClock, music: Music, wave: Hand, undo: RotateCcw, check: Check, close: X, plus: Plus,
  bridge: Waypoints, crown: Crown, globe: Globe, key: KeyRound, package: Package, eye: Eye, "eye-off": EyeOff, puzzle: Puzzle, lifebuoy: LifeBuoy,
  logout: LogOut, camera: Camera, monitor: Monitor, phone: Smartphone, laptop: Laptop, stats: BarChart3, file: FileText, user: User, clipboard: Clipboard,
  clock: Clock, ban: Ban, party: PartyPopper, idea: Lightbulb, shield: ShieldCheck, back: ArrowLeft, up: ChevronUp, down: ChevronDown, more: MoreVertical,
  copy: Copy, forward: Forward, star: Star, image: Image, hash: Hash, sound: Volume2, game: Gamepad2, "user-plus": UserPlus, magic: Wand2, code: Code2,
  revert: Undo2, sliders: SlidersHorizontal, frame: Frame, text: Type, sticker: Sticker, info: Info, help: CircleHelp, unplug: Unplug, call: Phone,
  video: Video, mail: Mail, cloud: Cloud, list: ListChecks, rocket: Rocket, heart: Heart,
  "mic-off": MicOff, headphones: Headphones, deaf: HeadphoneOff, hangup: PhoneOff, incoming: PhoneIncoming, "video-off": VideoOff,
  screen: ScreenShare, "screen-off": ScreenShareOff, maximize: Maximize2, minimize: Minimize2, signal: Signal, "sound-off": VolumeX, keyboard: Keyboard, "check-all": CheckCheck, "jump-down": ChevronsDown,
  rec: Disc, stop: Square, folder: FolderOpen, play: Play, missed: PhoneMissed, ticket: Ticket, trophy: Trophy, medal: Medal, flame: Flame, cinema: Clapperboard,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "", label, spin }: { name: IconName; className?: string; label?: string; spin?: boolean }) {
  const C = ICONS[name];
  return <C className={`sc-icon sc-icon-${name} ${spin ? "animate-spin" : ""} ${className}`} aria-hidden={label ? undefined : true} aria-label={label} role={label ? "img" : undefined} />;
}

/** Emojis de interfaz → icono (para títulos y etiquetas escritos con emoji al inicio). */
export const EMOJI_ICON: Record<string, IconName> = {
  "💬": "chat", "👥": "users", "🖼️": "wall", "🖼": "wall", "📅": "calendar", "🗓️": "calendar", "📲": "apps", "📱": "phone", "⚙️": "settings", "⚙": "settings",
  "🛡️": "admin", "🛡": "admin", "🔎": "search", "🔍": "search", "🔄": "sync", "🔔": "bell", "🔕": "bell-off", "🔒": "lock", "🔐": "shield", "🔓": "unlock",
  "📎": "attach", "✏️": "edit", "✏": "edit", "↩": "reply", "↩️": "reply", "🗑️": "trash", "🗑": "trash", "📌": "pin", "🤖": "bot", "⚠️": "warning", "⚠": "warning",
  "🔴": "offline", "📼": "rec", "🎟️": "ticket", "🏅": "medal", "🏆": "trophy", "📝": "note", "🔗": "link", "🎨": "palette", "⚡": "zap", "📥": "download", "📤": "upload", "💾": "save", "🧪": "lab", "🧠": "brain",
  "✨": "sparkles", "👻": "ghost", "🏷️": "tag", "📚": "book", "📖": "book", "⏰": "alarm", "🎵": "music", "🎶": "music", "👋": "wave", "↺": "undo", "🌉": "bridge",
  "👑": "crown", "🌐": "globe", "🔑": "key", "📦": "package", "👀": "eye", "🕶️": "eye-off", "🧩": "puzzle", "🛟": "lifebuoy", "🚪": "logout", "📷": "camera",
  "🖥️": "monitor", "💻": "laptop", "📊": "stats", "👤": "user", "📋": "clipboard", "🕐": "clock", "⏳": "clock", "🚫": "ban", "🎉": "party", "💡": "idea",
  "📄": "file", "🪄": "magic", "🎮": "game", "🔊": "sound", "📣": "sound", "➕": "plus", "⭐": "star", "🌟": "star", "📨": "mail", "☁️": "cloud", "✅": "check",
  "🔌": "unplug", "🚀": "rocket", "🏠": "wall", "🧷": "pin", "📢": "sound", "🎁": "party", "🎯": "star", "🧭": "globe", "🗂️": "list", "📌️": "pin",
};

const LEAD = /^(\p{Extended_Pictographic}️?|[↩↺])\s*/u;

/** "🔔 Notificaciones" → [icono campana] Notificaciones. Deja intacto lo que no esté en el mapa. */
export function withIcon(label: ReactNode): ReactNode {
  if (typeof label !== "string") return label;
  const m = label.match(LEAD);
  const name = m && (EMOJI_ICON[m[1]!] || EMOJI_ICON[m[1]!.replace("️", "")]);
  if (!m || !name) return label;
  return (
    <span className="sc-label inline-flex items-center gap-1.5">
      <Icon name={name} />
      {label.slice(m[0].length)}
    </span>
  );
}
