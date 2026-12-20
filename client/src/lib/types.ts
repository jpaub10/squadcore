import type { WallBg } from "./wall-bg";
export type Role = "admin" | "member";
export type Status = "pending" | "active" | "suspended";

export interface User {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string;
  mood: string;
  friend_code: string;
  role: Role;
  status: Status;
  clone_enabled: boolean;
  online: boolean;
  last_seen: number;
  /** llaves públicas E2EE (X25519 + Ed25519) */
  keys?: { x: string; ed: string; at: number } | null;
  key_history?: { x: string; ed: string; at: number }[];
  /** descubrimiento restringido (solo sus conexiones) */
  restricted?: boolean;
  /** gemelo en modo fantasma discreto (sin 🤖 por mensaje) */
  clone_ghost?: boolean;
  /** 🔐 llave pública de mensajes con clave (y, solo en mi perfil, mi bóveda cifrada) */
  lock_pub?: string | null;
  lock_vault?: string | null;
  /** estado elegido (online / idle / dnd / invisible, con nombre/emoji/color propios) */
  presence?: Presence;
  /** 🎮 jugando / 🎵 escuchando */
  activity?: Activity | null;
}

export type PresenceKind = "online" | "idle" | "dnd" | "invisible";
export interface Presence {
  kind: PresenceKind | "";
  label: string;
  emoji: string;
  color: string;
  text: string;
}
export interface Activity {
  kind: "game" | "music" | "custom";
  name: string;
  details: string;
  since: number;
  source?: string;
}

export interface EncBlob {
  v: 1;
  e: number;
  n: string;
  c: string;
  s: string;
}

export type RoomKind = "group" | "dm" | "self";

export interface Room {
  id: string;
  kind: RoomKind;
  name: string;
  icon: string;
  topic: string;
  members: string[];
  owner: string | null;
  created_at: number;
  last_msg_at: number;
  last_preview: string;
  seq: number;
  reads: Record<string, number>;
  position: number;
  unread: number;
  e2ee?: boolean;
  key_epoch?: number;
  rekey?: boolean;
  /** grupo privado: solo los incluidos (members) lo ven */
  private?: boolean;
  /** canal de voz (estilo Discord): al entrar te unes a la llamada */
  voice?: boolean;
  last_msg?: { id: string; author_id: string; enc: EncBlob; bot: boolean } | null;
}

export interface Attachment {
  url: string;
  kind: "gif" | "image";
  width?: number | null;
  height?: number | null;
  /** adjunto cifrado E2EE: llave/nonce/mime viajan dentro del mensaje cifrado */
  enc?: { k: string; n: string; mime: string; h?: string; t?: string };
}

export interface ReminderCard {
  type: "reminder";
  reminder_id: string;
  title: string;
  notes: string;
  due_at: number;
  alert: number;
  of: number;
  enc?: EncBlob | null;
}

/** 🎟️ Rifa (título y premio cifrados E2EE por quien la crea). */
export interface RaffleCard {
  type: "raffle";
  by: string;
  enc?: EncBlob | null;
  winners: number;
  ends_at: number | null;
  entrants: string[];
  status: "open" | "drawn" | "cancelled";
  picked: string[];
  commit: string;
  seed: string | null;
  drawn_at: number | null;
  /** descifrado en el dispositivo */
  title?: string;
  prize?: string;
}
export interface RaffleResultCard {
  type: "raffle_result";
  raffle: string;
  by: string;
  enc?: EncBlob | null;
  picked: string[];
  title?: string;
  prize?: string;
}

/** 🏅 Amistad entre dos personas (cifras del servidor; medallas en la app). */
export interface Bond {
  id: string;
  a: string;
  b: string;
  msgs: number;
  msgs_a: number;
  msgs_b: number;
  days: number;
  streak: number;
  best_streak: number;
  last_both_day: number;
  calls: number;
  call_ms: number;
  first_ts: number;
  last_ts: number;
}

/** Registro de una llamada (lo publica el servidor al terminar). */
export interface CallCard {
  type: "call";
  video: boolean;
  started: number;
  ended: number;
  duration_ms: number;
  by: string;
  participants: string[];
  missed: boolean;
  declined: boolean;
  recorded: boolean;
}

export interface Message {
  id: string;
  room_id: string;
  author_id: string;
  text: string;
  reply_to: { id: string; author_id: string; excerpt: string } | null;
  reactions: Record<string, string[]>;
  attachments: Attachment[];
  ts: number;
  seq: number;
  edited_at: number | null;
  deleted: boolean;
  bot: boolean;
  card: ReminderCard | CallCard | RaffleCard | RaffleResultCard | null;
  enc?: EncBlob | null;
  /** texto original (markdown) tras descifrar */
  raw?: string;
  /** 🔐 contenido de un mensaje con clave (se abre con la clave personal) */
  lock?: string;
  /** estado de seguridad: e2ee verificado, en claro (antiguo), sin llave o inválido */
  sec?: "e2ee" | "plain" | "nokey" | "bad";
}

export interface Reminder {
  id: string;
  owner_id: string;
  title: string;
  notes: string;
  room_id: string;
  due_at: number;
  lead_minutes: number;
  repeat_minutes: number;
  max_alerts: number;
  sent_count: number;
  dnd_start: number | null;
  dnd_end: number | null;
  tz_offset_min: number;
  next_fire_at: number;
  done: boolean;
  created_at: number;
  enc?: EncBlob | null;
  sec?: "e2ee" | "plain" | "nokey" | "bad";
}

export interface WallItem {
  id: string;
  kind: "gif" | "image" | "text" | "song" | "mood" | "counter" | "topfriends" | "guestbook" | "sticker" | "marquee" | "identity";
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  z: number;
  frame: string;
  font: string;
  color: string;
  bg: string;
  content: string;
  size: number;
  /** 🎛️ ajustes finos opcionales (opacidad, desenfoque, tono, borde, sombra…) */
  style?: ItemStyle | null;
}

export interface ItemStyle {
  opacity?: number;
  blur?: number;
  hue?: number;
  saturate?: number;
  brightness?: number;
  backdrop?: number;
  border_color?: string;
  border_width?: number;
  radius?: number;
  shadow_color?: string;
  shadow_blur?: number;
  text_shadow?: string;
  bg_opacity?: number;
}

/** "Muro 2": banner del perfil + mini-lienzo + horas de juego públicas. */
export interface WallProfile {
  banner?: WallBg | null;
  banner_items?: WallItem[];
  banner_h?: number;
  banner_opacity?: number | null;
  accent?: string;
  games?: GameStat[];
  /** 🎵 canción del perfil (YouTube) */
  song?: WallSong | null;
}
export interface WallSong {
  yt: string;
  title: string;
  author?: string;
  start?: number;
}
export interface GameStat {
  name: string;
  icon?: string;
  ms: number;
  last: number;
  sessions?: { start: number; end: number }[];
}

export interface Wall {
  user_id: string;
  background: WallBg;
  items: WallItem[];
  visits: number;
  song: string;
  top_friends: string[];
  updated_at: number;
  css?: string;
  profile?: WallProfile | null;
}

export interface GuestbookEntry {
  id: string;
  wall_owner: string;
  author_id: string;
  text: string;
  ts: number;
}

export type ThemeId = "wa-night" | "discord-nitro" | "amber-crt" | "cyber-y2k" | "paper";
export type BubbleStyle = "whatsapp" | "discord" | "capsule" | "terminal";
export type SectionId = "groups" | "dms" | "self" | "archived";

export interface Prefs {
  theme: ThemeId;
  bubble: BubbleStyle;
  sidebar: "left" | "right";
  custom: { accent?: string; bg?: string; panel?: string; text?: string; mine?: string };
  sections: SectionId[];
  roomOrder: string[];
  archived: string[];
  compact?: boolean;
  /** salas silenciadas (sin notificaciones push ni locales) */
  muted?: string[];
  /** detailed = muestra el texto · discreet = solo "Nuevo mensaje de X" · off = nada */
  notify?: "detailed" | "discreet" | "off";
  /** estados propios: los 4 base (renombrables) + los que cree el usuario */
  statuses?: StatusDef[];
  /** apodos que YO les pongo a mis contactos (solo los veo yo) */
  alias?: Record<string, string>;
  /** personalización por chat (sala → ajustes) */
  chat?: Record<string, ChatPrefs>;
  /** 🎬 animación al entrar a cada chat (sala → animación; "*" = la de todos) */
  chatTransitions?: Record<string, ChatTransition>;
  /** 🔐 clave de los chats bloqueados (solo el hash PBKDF2-SHA256, 200k) */
  chatLock?: { v: 1; salt: string; hash: string };
  /** salas que piden la clave para abrirse */
  lockedChats?: string[];
  /** 🪩 Discoteca: perfil de sonido elegido y los propios (creados a partir de otro) */
  discoProfile?: string;
  discoProfiles?: { id: string; name: string; emoji: string; music: number; voices: number; duck: number }[];
}

export type TransitionKind = "none" | "fade" | "slide" | "zoom" | "glitch" | "blur" | "typewriter" | "flash" | "custom" | "gif";
export interface ChatTransition {
  kind: TransitionKind;
  /** 150–1000 ms */
  ms?: number;
  easing?: string;
  /** keyframes propios (solo con kind = custom): "from {…} to {…}" */
  custom?: string;
  /** kind = gif: dirección del GIF (https://… o /media/…) que aparece en pantalla al entrar */
  gif?: string;
  /** cuánto se queda el GIF en pantalla: 500–8000 ms */
  gifMs?: number;
  /** cover = pantalla completa · contain = entero · center = tamaño propio en el centro */
  gifFit?: "cover" | "contain" | "center";
}

export interface ChatPrefs {
  /** sonido al llegar un mensaje: "" = predeterminado, "none", un sonido de la app o "custom:<id>" */
  sound?: string;
  /** tono de llamada de este contacto/chat */
  ring?: string;
  /** color de mis burbujas en este chat */
  mine?: string;
  /** color de las burbujas del otro */
  theirs?: string;
  /** ocultar el texto en las notificaciones de este chat */
  hidePreview?: boolean;
  /** reacción rápida (doble toque) */
  quick?: string;
  /** vibración propia (Android) */
  vibrate?: boolean;
}

export interface StatusDef {
  id: string;
  kind: PresenceKind;
  label: string;
  emoji: string;
  color: string;
}

export const DEFAULT_PREFS: Prefs = {
  theme: "wa-night",
  bubble: "whatsapp",
  sidebar: "left",
  custom: {},
  sections: ["groups", "dms", "self", "archived"],
  roomOrder: [],
  archived: [],
};
