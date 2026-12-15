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
}

export interface Attachment {
  url: string;
  kind: "gif" | "image";
  width?: number | null;
  height?: number | null;
}

export interface ReminderCard {
  type: "reminder";
  reminder_id: string;
  title: string;
  notes: string;
  due_at: number;
  alert: number;
  of: number;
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
  card: ReminderCard | null;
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
}

export interface WallItem {
  id: string;
  kind: "gif" | "image" | "text" | "song" | "mood" | "counter" | "topfriends" | "guestbook" | "sticker" | "marquee";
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
}

export interface Wall {
  user_id: string;
  background: { kind: "color" | "gradient" | "gif"; value: string };
  items: WallItem[];
  visits: number;
  song: string;
  top_friends: string[];
  updated_at: number;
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
