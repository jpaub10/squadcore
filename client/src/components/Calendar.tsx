import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { errMsg, loadReminders, openRoom, toast, useApp } from "../lib/store";
import type { Reminder } from "../lib/types";
import { roomTitle } from "../lib/util";
import { sealReminder } from "../lib/e2ee";
import { Panel, Section } from "./Panel";
import { Icon, withIcon } from "./Icon";

const LEADS = [
  [0, "En el momento"],
  [5, "5 min antes"],
  [15, "15 min antes"],
  [30, "30 min antes"],
  [60, "1 h antes"],
  [180, "3 h antes"],
  [1440, "1 día antes"],
  [10080, "1 semana antes"],
] as const;
const REPEATS = [
  [0, "Sin repetir"],
  [5, "Cada 5 min"],
  [15, "Cada 15 min"],
  [30, "Cada 30 min"],
  [60, "Cada hora"],
  [180, "Cada 3 h"],
  [1440, "Cada día"],
  [10080, "Cada semana"],
] as const;
const WEEK = ["L", "M", "X", "J", "V", "S", "D"];

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const minToTime = (m: number | null) => (m == null ? "" : `${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
const timeToMin = (t: string) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);

interface Form {
  id?: string;
  title: string;
  notes: string;
  room_id: string;
  when: string;
  lead_minutes: number;
  repeat_minutes: number;
  max_alerts: number;
  dnd_start: string;
  dnd_end: string;
}

export default function Calendar() {
  const reminders = useApp((s) => s.reminders);
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me)!;
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [form, setForm] = useState<Form | null>(null);

  const roomList = useMemo(
    () => Object.values(rooms).sort((a, b) => (a.kind === b.kind ? roomTitle(a, users, me.id).localeCompare(roomTitle(b, users, me.id)) : a.kind.localeCompare(b.kind))),
    [rooms, users, me.id],
  );
  const selfRoom = roomList.find((r) => r.kind === "self");

  const days = useMemo(() => {
    const first = new Date(cursor);
    const offset = (first.getDay() + 6) % 7; // lunes primero
    const start = new Date(first);
    start.setDate(1 - offset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const byDay = useMemo(() => {
    const m = new Map<string, Reminder[]>();
    for (const r of reminders) {
      const k = new Date(r.due_at).toDateString();
      m.set(k, [...(m.get(k) || []), r]);
    }
    return m;
  }, [reminders]);

  function newForm(date?: Date) {
    const d = date ? new Date(date) : new Date();
    if (date) d.setHours(new Date().getHours() + 1, 0, 0, 0);
    else d.setMinutes(d.getMinutes() + 60, 0, 0);
    setForm({
      title: "",
      notes: "",
      room_id: selfRoom?.id || roomList[0]?.id || "",
      when: toLocalInput(d.getTime()),
      lead_minutes: 0,
      repeat_minutes: 0,
      max_alerts: 1,
      dnd_start: "",
      dnd_end: "",
    });
  }

  function editForm(r: Reminder) {
    setForm({
      id: r.id,
      title: r.title,
      notes: r.notes,
      room_id: r.room_id,
      when: toLocalInput(r.due_at),
      lead_minutes: r.lead_minutes,
      repeat_minutes: r.repeat_minutes,
      max_alerts: r.max_alerts,
      dnd_start: minToTime(r.dnd_start),
      dnd_end: minToTime(r.dnd_end),
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const body = {
      // título y notas se cifran con la llave E2EE de la sala destino: el servidor solo ve la hora
      title: "",
      notes: "",
      enc: undefined as unknown,
      room_id: form.room_id,
      due_at: new Date(form.when).getTime(),
      lead_minutes: form.lead_minutes,
      repeat_minutes: form.repeat_minutes,
      max_alerts: form.repeat_minutes > 0 ? form.max_alerts : 1,
      dnd_start: timeToMin(form.dnd_start),
      dnd_end: timeToMin(form.dnd_end),
      tz_offset_min: -new Date().getTimezoneOffset(),
    };
    try {
      body.enc = await sealReminder(form.room_id, form.title.trim(), form.notes.trim());
      if (form.id) await api(`/api/reminders/${form.id}`, { method: "PUT", body });
      else await api("/api/reminders", { body });
      setForm(null);
      await loadReminders();
      toast("⏰ Recordatorio guardado");
    } catch (er) {
      toast(errMsg(er));
    }
  }

  async function act(r: Reminder, what: "complete" | "snooze" | "delete") {
    try {
      if (what === "delete") {
        if (!confirm(`¿Eliminar "${r.title}"?`)) return;
        await api(`/api/reminders/${r.id}`, { method: "DELETE" });
      } else await api(`/api/reminders/${r.id}/${what}`, { body: what === "snooze" ? { minutes: 10 } : {} });
      await loadReminders();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  const today = new Date().toDateString();
  const upcoming = [...reminders].filter((r) => !r.done).sort((a, b) => a.due_at - b.due_at);
  const done = reminders.filter((r) => r.done);

  return (
    <Panel
      title="📅 Calendario"
      wide
      actions={
        <button className="sc-btn btn btn-accent" onClick={() => newForm()}>
          + Recordatorio
        </button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="sc-card card p-3">
          <div className="mb-2 flex items-center gap-2">
            <button className="sc-btn btn btn-ghost px-2" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
              ‹
            </button>
            <h3 className="flex-1 text-center font-semibold capitalize">{cursor.toLocaleDateString([], { month: "long", year: "numeric" })}</h3>
            <button className="sc-btn btn btn-ghost px-2" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
              ›
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-mute">
            {WEEK.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {days.map((d) => {
              const list = byDay.get(d.toDateString()) || [];
              const other = d.getMonth() !== cursor.getMonth();
              return (
                <button
                  key={d.toISOString()}
                  onClick={() => newForm(d)}
                  className={`flex min-h-16 flex-col items-stretch rounded-md border p-1 text-left text-xs transition hover:border-accent md:min-h-20 ${
                    d.toDateString() === today ? "border-accent" : "border-line"
                  } ${other ? "opacity-40" : ""}`}
                >
                  <span className="font-semibold">{d.getDate()}</span>
                  {list.slice(0, 3).map((r) => (
                    <span
                      key={r.id}
                      onClick={(e) => (e.stopPropagation(), editForm(r))}
                      className={`mt-0.5 truncate rounded px-1 text-[10px] ${r.done ? "bg-panel2 line-through opacity-60" : "bg-accent text-onaccent"}`}
                    >
                      {new Date(r.due_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} {r.title}
                    </span>
                  ))}
                  {list.length > 3 && <span className="text-[10px] text-mute">+{list.length - 3}</span>}
                </button>
              );
            })}
          </div>
        </section>

        <div className="space-y-4">
          {form && (
            <Section title={form.id ? "Editar recordatorio" : "Nuevo recordatorio"}>
              <form onSubmit={submit} className="space-y-2 text-sm">
                <input className="sc-input input" placeholder="¿Qué te recuerdo?" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required maxLength={120} autoFocus />
                <textarea className="sc-input input" rows={2} placeholder="Notas (opcional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                <label className="block text-xs text-mute">
                  Fecha y hora
                  <input type="datetime-local" className="sc-input input mt-1" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} required />
                </label>
                <label className="block text-xs text-mute">
                  Chat destino
                  <select className="sc-input input mt-1" value={form.room_id} onChange={(e) => setForm({ ...form, room_id: e.target.value })}>
                    {roomList.map((r) => (
                      <option key={r.id} value={r.id}>
                        {withIcon(r.kind === "self" ? "📝 Yo a Yo: " : r.kind === "dm" ? "💬 " : "")}
                        {roomTitle(r, users, me.id)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs text-mute">
                    Anticipación
                    <select className="sc-input input mt-1" value={form.lead_minutes} onChange={(e) => setForm({ ...form, lead_minutes: Number(e.target.value) })}>
                      {LEADS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-mute">
                    Frecuencia (cada tanto)
                    <select className="sc-input input mt-1" value={form.repeat_minutes} onChange={(e) => setForm({ ...form, repeat_minutes: Number(e.target.value), max_alerts: Math.max(form.max_alerts, Number(e.target.value) ? 3 : 1) })}>
                      {REPEATS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {form.repeat_minutes > 0 && (
                  <label className="block text-xs text-mute">
                    Máximo de avisos
                    <input type="number" min={1} max={100} className="sc-input input mt-1" value={form.max_alerts} onChange={(e) => setForm({ ...form, max_alerts: Number(e.target.value) || 1 })} />
                  </label>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs text-mute">
                    🌙 No molestar desde
                    <input type="time" className="sc-input input mt-1" value={form.dnd_start} onChange={(e) => setForm({ ...form, dnd_start: e.target.value })} />
                  </label>
                  <label className="block text-xs text-mute">
                    hasta
                    <input type="time" className="sc-input input mt-1" value={form.dnd_end} onChange={(e) => setForm({ ...form, dnd_end: e.target.value })} />
                  </label>
                </div>
                <div className="flex gap-2 pt-1">
                  <button className="sc-btn btn btn-accent flex-1">Guardar</button>
                  <button type="button" className="sc-btn btn btn-ghost" onClick={() => setForm(null)}>
                    Cancelar
                  </button>
                </div>
              </form>
            </Section>
          )}

          <Section title={`Próximos (${upcoming.length})`}>
            {upcoming.length === 0 && <p className="text-sm text-mute">Nada pendiente 🎉</p>}
            <ul className="space-y-2">
              {upcoming.map((r) => (
                <ReminderRow key={r.id} r={r} roomName={rooms[r.room_id] ? roomTitle(rooms[r.room_id]!, users, me.id) : "—"} onAct={act} onEdit={editForm} />
              ))}
            </ul>
          </Section>
          {done.length > 0 && (
            <Section title={`Completados (${done.length})`}>
              <ul className="space-y-2 opacity-70">
                {done.map((r) => (
                  <ReminderRow key={r.id} r={r} roomName={rooms[r.room_id] ? roomTitle(rooms[r.room_id]!, users, me.id) : "—"} onAct={act} onEdit={editForm} />
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </Panel>
  );
}

function ReminderRow({ r, roomName, onAct, onEdit }: { r: Reminder; roomName: string; onAct: (r: Reminder, w: "complete" | "snooze" | "delete") => void; onEdit: (r: Reminder) => void }) {
  return (
    <li className="rounded-md border border-line p-2 text-sm">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className={`font-medium ${r.done ? "line-through" : ""}`}>
            {withIcon(r.sec === "e2ee" && <span title="🔒 E2EE Verificado"><Icon name="lock" /></span>)}
            {r.title}
          </div>
          <div className="text-xs text-mute">
            {new Date(r.due_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} ·{" "}
            <button className="underline" onClick={() => openRoom(r.room_id)}>
              {roomName}
            </button>
            {r.repeat_minutes > 0 && ` · 🔁 ${r.sent_count}/${r.max_alerts}`}
            {r.dnd_start != null && " · 🌙"}
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <button className="sc-btn btn btn-accent px-2 py-0.5 text-xs" onClick={() => onAct(r, "complete")}>
          {withIcon(r.done ? "↺ Reabrir" : "✓ Completado")}
        </button>
        {!r.done && (
          <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => onAct(r, "snooze")}>
            <Icon name="alarm" className="sc-lead" /> Posponer 10m
          </button>
        )}
        <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => onEdit(r)}>
          <Icon name="edit" />
        </button>
        <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => onAct(r, "delete")}>
          <Icon name="trash" />
        </button>
      </div>
    </li>
  );
}
