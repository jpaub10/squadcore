// 🤖 Panel del gemelo digital: motor, memoria por interlocutor y simulador en vivo.
import { useMemo, useState } from "react";
import { DEFAULT_MODEL, generateReply, knownPeers, peerKey, peerStats, resetClone, resetLearning, saveSettings, settings, stats, styleProfile, testProvider, type Ctx, type Provider, type StyleProfile } from "../lib/clone";
import { cloneContext, errMsg, learnFromHistory, toast, useApp } from "../lib/store";
import { roomTitle } from "../lib/util";
import { Icon, withIcon } from "./Icon";

export function CloneStudio({ enabled, onToggle, ghost, onGhost }: { enabled: boolean; onToggle: (v: boolean) => void; ghost: boolean; onGhost: (v: boolean) => void }) {
  const me = useApp((s) => s.me)!;
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const [cfg, setCfg] = useState(settings());
  const [st, setSt] = useState(stats());
  const [learning, setLearning] = useState<string>("");
  const [sim, setSim] = useState<{ room: string; q: string; a: string; parts: string[]; engine: string; thread: string; busy: boolean }>({ room: "", q: "oye, ¿qué haces hoy?", a: "", parts: [], engine: "", thread: "", busy: false });
  const [open, setOpen] = useState<string>("");

  const chats = useMemo(
    () =>
      Object.values(rooms)
        .filter((r) => r.kind !== "self")
        .sort((a, b) => b.last_msg_at - a.last_msg_at),
    [rooms],
  );
  const peers = useMemo(() => {
    const keys = new Set([...knownPeers(), ...chats.map((r) => peerKey(r, me.id))]);
    return [...keys].map((k) => {
      const room = chats.find((r) => peerKey(r, me.id) === k);
      return { key: k, label: room ? roomTitle(room, users, me.id) : k.startsWith("room:") ? "Sala" : users[k]?.display_name || "Contacto", stats: peerStats(k), profile: styleProfile(k) };
    });
  }, [chats, users, me.id, st]);

  const update = (p: Partial<typeof cfg>) => {
    const next = { ...cfg, ...p };
    setCfg(next);
    saveSettings(p);
  };

  async function learn(fresh = false) {
    if (fresh) {
      if (!confirm("¿Re-entrenar desde cero con el historial actual de tus chats? (se conservan motor, key y notas)")) return;
      resetLearning();
    }
    setLearning("Leyendo tus chats…");
    try {
      const n = await learnFromHistory((d, t) => setLearning(`Analizando chats ${d}/${t}…`));
      setSt(stats());
      toast(`📚 Aprendí de ${n} mensajes tuyos`);
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setLearning("");
    }
  }

  async function simulate() {
    const roomId = sim.room || chats[0]?.id;
    let ctx: Ctx | null = roomId ? cloneContext(roomId, sim.q) : null;
    if (!ctx) ctx = { me: { id: me.id, name: me.display_name, handle: me.handle }, peer: "", peerName: "Amigo", roomName: "", isGroup: false, history: [], incoming: sim.q };
    ctx.history = [...ctx.history, { author: ctx.peerName || "Amigo", mine: false, text: sim.q }];
    setSim((s) => ({ ...s, busy: true, a: "" }));
    const t0 = performance.now();
    try {
      const r = await generateReply(ctx);
      const ms = Math.round(performance.now() - t0);
      const how =
        r.engine === "llm"
          ? cfg.provider
          : r.text
            ? `motor local · ${r.via === "memoria" ? "de memoria" : r.via === "markov" ? "generado con tus frases (Markov)" : "por patrón"} · confianza ${Math.round((r.conf || 0) * 100)}%${r.from ? ` · aprendido de “${r.from.slice(0, 50)}”` : ""}`
            : `motor local · aún no sabe qué responderías a esto (${st.pairs} pares aprendidos) → el gemelo no contesta`;
      const th = r.thread;
      const thread = th
        ? [
            th.unanswered.length > 1 ? `responde a ${th.unanswered.length} mensajes seguidos` : "",
            th.pending.length ? `pregunta pendiente: “${th.pending.at(-1)!.slice(0, 50)}”` : "",
            th.plans.length ? `plan: ${th.plans.join(", ")}` : "",
            th.joking ? "broma en curso" : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : "";
      setSim((s) => ({ ...s, a: r.text || "∅ (no responde)", parts: r.parts, engine: `${how} · ${ms} ms`, thread, busy: false }));
    } catch (e) {
      setSim((s) => ({ ...s, a: errMsg(e), parts: [], busy: false }));
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-start gap-3">
        <p className="flex-1 text-mute">
          Cuando estás ausente (app en segundo plano o 3 min sin actividad), tu gemelo responde tus DMs{cfg.groups ? ` y las menciones @${me.handle}` : ""}{" "}
          <b>como tú</b>: lee los últimos 30 mensajes (preguntas pendientes, planes, bromas) e imita cómo escribes <b>con cada persona</b>: tus muletillas,
          largo, tildes, risas, emojis y si mandas varios mensajitos seguidos. Nunca contesta “no estoy”. Vive en tus dispositivos (con E2EE el servidor no
          puede leer nada).
        </p>
        <label className="flex shrink-0 cursor-pointer items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-[var(--sc-accent)]" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
          {enabled ? "ON" : "OFF"}
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        {[
          ["Mensajes aprendidos", `${st.messages_learned}${st.ready ? " ✅" : ""}`],
          ["Pares aprendidos", `${st.pairs}${st.pairs < 15 ? " (mín. 15)" : ""}`],
          ["Palabras / mensaje", st.avg_words.toFixed(1)],
          ["Emojis", st.emojis.join(" ") || "—"],
        ].map(([k, v]) => (
          <div key={k} className="sc-card card p-2">
            <div className="text-[11px] text-mute">{k}</div>
            <div className="truncate font-bold">{v}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="sc-btn btn btn-accent" disabled={!!learning} onClick={() => learn()}>
          {withIcon(learning || "📚 Aprender de mis chats")}
        </button>
        <button className="sc-btn btn btn-ghost" disabled={!!learning} onClick={() => learn(true)} title="Borra lo aprendido y vuelve a aprender del historial actual">
          🔄 Re-entrenar con historial actual
        </button>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={cfg.groups} onChange={(e) => update({ groups: e.target.checked })} />
          Responder también cuando me mencionan en salas
        </label>
      </div>

      <div className="space-y-2 rounded-lg border border-line p-3">
        <b><Icon name="tag" className="sc-lead" /> Etiqueta</b>
        <div className="flex flex-wrap gap-2">
          <button className={`sc-btn btn px-3 text-xs ${!ghost ? "btn-accent" : "btn-ghost"}`} onClick={() => onGhost(false)}>
            <Icon name="bot" className="sc-lead" /> Etiqueta visible para todos
          </button>
          <button
            className={`sc-btn btn px-3 text-xs ${ghost && cfg.selfTag ? "btn-accent" : "btn-ghost"}`}
            onClick={() => {
              update({ selfTag: true });
              onGhost(true);
            }}
          >
            <Icon name="eye" className="sc-lead" /> Etiqueta discreta solo para mí
          </button>
          <button
            className={`sc-btn btn px-3 text-xs ${ghost && !cfg.selfTag ? "btn-accent" : "btn-ghost"}`}
            onClick={() => {
              update({ selfTag: false });
              onGhost(true);
            }}
          >
            <Icon name="ghost" className="sc-lead" /> Camuflaje total
          </button>
        </div>
        <p className="text-[11px] text-mute">
          {!ghost
            ? "Cada respuesta lleva un 🤖 pequeño junto a la hora, para todos."
            : cfg.selfTag
              ? "👁️ Para los demás sus mensajes se ven como los tuyos; solo TÚ ves la 🤖 para saber qué contestó el clon."
              : "👻 Sus mensajes se ven como los tuyos, sin 🤖 (tampoco para ti)."}{" "}
          {ghost && "Tus amigos siguen viendo “🤖 Gemelo activo” en la cabecera mientras estás desconectado, y si alguien le pregunta en serio si es un bot, lo admite."}
        </p>
      </div>

      <div className="space-y-2 rounded-lg border border-line p-3">
        <b><Icon name="settings" className="sc-lead" /> Motor</b>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["local", "🧠 Local (sin internet extra)"],
              ["groq", "⚡ Groq (gratis)"],
              ["gemini", "✨ Gemini Flash (gratis)"],
              ["openrouter", "🔀 OpenRouter (modelos :free)"],
            ] as [Provider, string][]
          ).map(([id, label]) => (
            <button key={id} className={`sc-btn btn px-3 text-xs ${cfg.provider === id ? "btn-accent" : "btn-ghost"}`} onClick={() => update({ provider: id })}>
              {label}
            </button>
          ))}
        </div>
        {cfg.provider !== "local" && (
          <div className="space-y-2">
            <input
              className="sc-input input font-mono text-xs"
              type="password"
              autoComplete="off"
              placeholder={cfg.provider === "groq" ? "API key de console.groq.com (gsk_…)" : cfg.provider === "openrouter" ? "API key de openrouter.ai (sk-or-…), sin tarjeta" : "API key de aistudio.google.com"}
              value={cfg.apiKey}
              onChange={(e) => update({ apiKey: e.target.value.trim() })}
            />
            <input className="sc-input input text-xs" placeholder={`Modelo (por defecto ${DEFAULT_MODEL[cfg.provider]})`} value={cfg.model} onChange={(e) => update({ model: e.target.value })} />
            <div className="flex items-center gap-2">
              <button
                className="sc-btn btn btn-ghost px-3 text-xs"
                onClick={() =>
                  testProvider()
                    .then((r) => toast(`✅ Funciona: “${r.slice(0, 60)}”`))
                    .catch((e) => toast(`❌ ${errMsg(e)} — se usará el motor local`))
                }
              >
                Probar key
              </button>
              <span className="text-[11px] text-mute">
                La key se guarda cifrada con tu llave personal y solo viaja de tu dispositivo al proveedor. Se le envían los últimos 30 mensajes del chat, tu
                perfil de estilo y 25 mensajes tuyos de ese chat como ejemplo. Si falla, responde el motor local.
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-lg border border-line p-3">
        <b><Icon name="users" className="sc-lead" /> Memoria por interlocutor</b>
        <p className="text-[11px] text-mute">Lo que aprendió de cómo escribes en cada chat + una nota opcional de relación/tono (p. ej. “es mi hermano, nos tratamos de loco, mucho sarcasmo”).</p>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {peers.map((p) => (
            <div key={p.key} className="rounded-md bg-panel2 p-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <b className="text-sm">{p.label}</b>
                {p.stats ? (
                  <span className="text-mute">
                    {p.stats.messages} msgs · {p.stats.avg_words.toFixed(1)} pal. · {p.stats.lowercase > 0.85 ? "minúsculas" : "Mayúsculas"} {p.stats.openers.length ? `· “${p.stats.openers.join("”, “")}”` : ""}{" "}
                    {p.stats.emojis.join("")} {p.stats.laughs.join(" ")}
                  </span>
                ) : (
                  <span className="text-mute">sin datos aún (usa tu estilo general)</span>
                )}
                <button className="ml-auto text-[11px] underline" onClick={() => setOpen(open === p.key ? "" : p.key)}>
                  {open === p.key ? "ocultar" : "ver estilo"}
                </button>
              </div>
              {open === p.key && <StyleSummary sp={p.profile} />}
              <input
                className="sc-input input mt-1 text-xs"
                placeholder="Nota de relación / tono (opcional)"
                value={cfg.notes[p.key] || ""}
                maxLength={300}
                onChange={(e) => update({ notes: { ...cfg.notes, [p.key]: e.target.value } })}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-line p-3">
        <b><Icon name="lab" className="sc-lead" /> Simulador de prueba en vivo</b>
        <p className="text-[11px] text-mute">Escribe como si fueras tu amigo en ese chat: verás qué respondería tu gemelo (no se envía nada).</p>
        <div className="flex flex-wrap gap-2">
          <select className="sc-input input w-auto text-xs" value={sim.room} onChange={(e) => setSim({ ...sim, room: e.target.value })}>
            {chats.map((r) => (
              <option key={r.id} value={r.id}>
                {roomTitle(r, users, me.id)}
              </option>
            ))}
          </select>
          <input className="sc-input input min-w-0 flex-1" value={sim.q} onChange={(e) => setSim({ ...sim, q: e.target.value })} onKeyDown={(e) => e.key === "Enter" && simulate()} />
          <button className="sc-btn btn btn-accent shrink-0" disabled={sim.busy || !sim.q.trim()} onClick={simulate}>
            {sim.busy ? "Pensando…" : "Probar"}
          </button>
        </div>
        {sim.a && (
          <div className="space-y-1">
            {(sim.parts.length ? sim.parts : [sim.a]).map((t, i) => (
              <div key={i} className="w-fit max-w-full rounded-lg bg-mine p-2">
                <span className="mr-1 text-[10px] opacity-60"><Icon name="bot" /></span>
                {t}
              </div>
            ))}
            <div className="text-[10px] text-mute">
              {sim.parts.length > 1 ? `${sim.parts.length} mensajitos seguidos · ` : ""}
              {sim.engine}
              {sim.thread ? ` · contexto: ${sim.thread}` : ""}
            </div>
          </div>
        )}
      </div>

      <button
        className="sc-btn btn btn-ghost text-xs"
        onClick={async () => {
          if (confirm("¿Borrar todo lo que el gemelo aprendió? (se conservan motor, key y notas)")) {
            await resetClone();
            setSt(stats());
          }
        }}
      >
        Olvidar entrenamiento
      </button>
    </div>
  );
}

/** Resumen legible de lo que el gemelo aprendió de cómo escribes en un chat. */
function StyleSummary({ sp }: { sp: StyleProfile }) {
  const pctTxt = (x: number) => `${Math.round(x * 100)}%`;
  const rows: [string, string][] = [
    ["Muletillas / jerga", sp.fillers.length ? sp.fillers.map((f) => `“${f}”`).join(", ") : "aún no detecta"],
    ["Largo", `${sp.minWords}–${sp.maxWords} palabras (promedio ${sp.avgWords.toFixed(1)})`],
    ["Ritmo", sp.burst >= 0.3 ? `varios mensajitos seguidos (${pctTxt(sp.burst)})` : `un mensaje a la vez (ráfagas ${pctTxt(sp.burst)})`],
    ["Ortografía", `${sp.lowercase > 0.85 ? "minúsculas" : "mayúsculas normales"} · tildes ${pctTxt(sp.accents)} · ${sp.invertedQ === null ? "sin preguntas aún" : `¿ en ${pctTxt(sp.invertedQ)} de preguntas`} · letras estiradas ${pctTxt(sp.stretch)}`],
    ["Risa", sp.laughs.join(", ") || "—"],
    ["Emojis top", sp.emojis.join(" ") || "—"],
    ["Empieza con", sp.openers.join(", ") || "—"],
  ];
  return (
    <div className="mt-2 space-y-1 rounded-md border border-line p-2 text-[11px]">
      {sp.blended && <p className="text-mute">Pocos mensajes en este chat: se mezcla con tu estilo general.</p>}
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2">
          <span className="w-28 shrink-0 text-mute">{k}</span>
          <span className="min-w-0 break-words">{v}</span>
        </div>
      ))}
      {sp.samples.length > 0 && (
        <details>
          <summary className="cursor-pointer text-mute">Frases de referencia ({sp.samples.length})</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {sp.samples.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
