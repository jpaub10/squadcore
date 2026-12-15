// Evaluación del motor local del gemelo (client/src/lib/twin-engine.ts).
// Uso:  cd client && npx tsx ../scripts/twin-eval.ts
//
// 1. Entrena con un corpus sintético de un usuario ficticio ("Juan") hablando con 3 amigos.
// 2. Le hace mensajes NUEVOS (paráfrasis, faltas, jerga) y comprueba que la respuesta sea
//    coherente: acto esperado (afirmar, saludar, reír…) o palabra clave esperada.
// 3. Comprueba que CALLE (null) ante mensajes que nunca aprendió a responder.
// 4. Mide velocidad de aprendizaje y respuesta.
import { TwinEngine, actOf, type Act } from "../client/src/lib/twin-engine";

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;

// [prompts posibles, respuestas típicas de Juan]
const PATTERNS: [string[], string[]][] = [
  [["hola", "holaa", "ey", "buenas", "que mas", "quiubo parce", "hola juan", "epa"], ["que mas parce", "quiubo", "ey que mas", "buenas buenas"]],
  [["como estas", "como vas?", "todo bien?", "como te fue hoy", "q tal todo"], ["bien bien y tu?", "ahi vamos, bien", "todo bien parce, y tu?", "melo, y vos?"]],
  [["jajaja", "jajajaja no puedo", "xd", "jsjsjs", "😂😂"], ["jajajaja", "jajaja literal", "jaja muerto", "😂😂"]],
  [["gracias!", "mil gracias parce", "gracias por la ayuda", "te pasaste, gracias"], ["de nada parce", "con gusto", "a la orden", "tranqui"]],
  [["chao", "me voy a dormir", "nos vemos", "hablamos mañana", "buenas noches"], ["chao parce", "dale hablamos", "buenas noches", "nos vemos"]],
  [["jugamos hoy?", "jugamos fifa?", "te animas a jugar?", "caes a jugar un rato", "partida esta noche?"], ["de una", "dale, a que hora?", "melo, de una", "hagale"]],
  [["salimos el viernes?", "vamos a cine?", "parche el sabado?", "te apuntas a salir"], ["de una, quienes van?", "dale", "me parece", "puede ser, toca ver"]],
  [["a las 8 te sirve?", "nos vemos a las 8?", "quedamos a las 8"], ["dale a las 8", "listo a las 8", "8 esta bien"]],
  [["donde nos vemos?", "en que parte quedamos", "donde es?"], ["en el centro comercial", "donde siempre", "en mi casa"]],
  [["me prestas el cargador?", "me pasas los apuntes?", "me ayudas con la tarea?"], ["claro", "si, ya te paso", "de una, mañana te lo llevo"]],
  [["viste el partido?", "ya viste lo de messi?", "mira esto https://x.com/a"], ["jajaja si, que golazo", "nooo todavia no", "uff si, increible"]],
  [["estoy aburrido", "estoy muy cansado", "me siento mal"], ["uy que mal parce", "animo", "descansa parce"]],
  [["sabes de programacion?", "como instalo node?"], ["eso se baja de la pagina oficial", "con npm parce, facil"]],
  [["tienes tarea de calculo?", "hiciste el taller?"], ["no todavia nada", "si, ya lo hice", "no se ni que es"]],
  [["perdon por no contestar", "sorry, estaba ocupado"], ["tranqui", "nada parce, tranqui"]],
];

// amigos: cada uno con su sesgo
const PEERS = ["crespo", "lil_t", "mafe"];
const engine = new TwinEngine();
const t0 = performance.now();
let n = 0;
const start = Date.UTC(2026, 10, 1);
for (let k = 0; k < 6; k++)
  for (const [qs, as] of PATTERNS)
    for (const q of qs) {
      const peer = pick(PEERS);
      engine.learn(q, pick(as), peer, start + n * 600_000);
      n++;
    }
const tLearn = performance.now() - t0;

// mensajes de prueba NUEVOS (no están en el corpus) → actos/palabras aceptables
type Case = { q: string; ok: (Act | string)[]; ctx?: string };
const CASES: Case[] = [
  { q: "holaaaa", ok: ["greet"] },
  { q: "wenas parce", ok: ["greet"] },
  { q: "hey que mas", ok: ["greet"] },
  { q: "q mas pues", ok: ["greet"] },
  { q: "como andas?", ok: ["bien", "melo", "ahi vamos"] },
  { q: "todo bien parce?", ok: ["bien", "melo", "ahi vamos"] },
  { q: "jajajajajaja", ok: ["laugh"] },
  { q: "jsjsjsjsj", ok: ["laugh"] },
  { q: "graciaaas", ok: ["thanks_resp"] },
  { q: "gracias de verdad", ok: ["thanks_resp"] },
  { q: "chaooo", ok: ["farewell"] },
  { q: "bueno me voy, nos vemos", ok: ["farewell"] },
  { q: "jugams un rato?", ok: ["affirm"] },
  { q: "te animas a una partida?", ok: ["affirm"] },
  { q: "jugamos a las 9?", ok: ["affirm"] },
  { q: "a las 9 te sirve?", ok: ["9"] },
  { q: "salimos el sabado?", ok: ["affirm", "doubt", "dale", "quienes"] },
  { q: "me prestas tu calculadora?", ok: ["affirm", "claro", "si"] },
  { q: "estoy re cansado hoy", ok: ["mal", "animo", "descansa"] },
  { q: "perdon, no vi el mensaje", ok: ["tranqui"] },
  { q: "ya viste el partido de ayer?", ok: ["si", "golazo", "todavia", "increible"] },
  { q: "donde quedamos entonces?", ok: ["centro", "siempre", "casa"] },
];
// lote ciego: escrito después de ajustar el motor (no se tunea contra él)
CASES.push(
  { q: "buenos diaaas", ok: ["greet"] },
  { q: "epaa q hubo", ok: ["greet"] },
  { q: "como te fue en el examen?", ok: ["bien", "melo", "ahi vamos"] },
  { q: "JAJAJAJ que risa", ok: ["laugh"] },
  { q: "uff gracias parcero", ok: ["thanks_resp"] },
  { q: "bueno parce, hablamos luego", ok: ["farewell"] },
  { q: "caes al fifa esta noche?", ok: ["affirm"] },
  { q: "vamos a cine el domingo?", ok: ["affirm", "doubt", "dale", "quienes"] },
  { q: "me ayudas con un ejercicio?", ok: ["affirm", "claro", "si"] },
  { q: "me siento re mal hoy", ok: ["mal", "animo", "descansa"] },
  { q: "sorry no habia visto", ok: ["tranqui"] },
  { q: "hiciste el taller de fisica?", ok: ["todavia", "ya lo hice", "no se"] },
  { q: "nos vemos a las 7?", ok: ["7"] },
  { q: "donde es la fiesta?", ok: ["centro", "siempre", "casa"] },
);
const SILENT = ["cual es la capital de mongolia", "explicame la teoria de la relatividad", "que opinas del gobierno de noruega", "asdkjh qwe zxc", "cuanto cuesta un kilo de arroz", "recomiendame un libro de historia"];

let good = 0;
let answered = 0;
const tq = performance.now();
console.log("\n— Respuestas a mensajes nuevos —");
for (const c of CASES) {
  const r = engine.reply(c.q, "crespo", { random: rnd });
  const txt = r?.text ?? "∅ (calla)";
  const ACTS = ["laugh", "greet", "farewell", "thanks_resp", "reassure", "thanks", "support", "status", "deny", "doubt", "affirm", "question", "emote", "info"];
  const okAct = r && c.ok.some((o) => (ACTS.includes(o) ? o === r.act : r.text.toLowerCase().includes(o)));
  if (r) answered++;
  if (okAct) good++;
  console.log(`${okAct ? "✅" : "❌"} ${c.q.padEnd(32)} → ${txt.padEnd(30)} ${r ? `[${r.via} · ${r.act} · ${(r.conf * 100) | 0}%]` : ""}`);
}
console.log("\n— Debe callar (nunca aprendió a responder eso) —");
let silent = 0;
for (const q of SILENT) {
  const r = engine.reply(q, "crespo", { random: rnd });
  if (!r) silent++;
  console.log(`${r ? "❌" : "✅"} ${q.padEnd(40)} → ${r ? r.text + ` [${r.via} ${(r.conf * 100) | 0}%]` : "∅ (calla)"}`);
}
const tReply = (performance.now() - tq) / (CASES.length + SILENT.length);

// aprendizaje continuo: algo nuevo se aprende al instante
const before = engine.reply("vamos al gym?", "mafe", { random: rnd });
engine.learn("vamos al gym?", "hoy no puedo, mañana si", "mafe");
engine.learn("vamos al gimnasio hoy?", "hoy no puedo, mañana si", "mafe");
const after = engine.reply("vamos al gym hoy?", "mafe", { random: rnd });
console.log(`\n— Aprendizaje continuo —\nantes:   "vamos al gym hoy?" → ${before?.text ?? "∅"}\ndespués: "vamos al gym hoy?" → ${after?.text ?? "∅"}`);

// estrés: 1500 pares
const big = new TwinEngine();
const tb = performance.now();
for (let i = 0; i < 3000; i++) big.learn(pick(pick(PATTERNS)[0]) + " " + i, pick(pick(PATTERNS)[1]), pick(PEERS));
const tBig = performance.now() - tb;
const tr = performance.now();
for (let i = 0; i < 50; i++) big.reply(pick(CASES).q, "crespo", { random: rnd });
const tBigReply = (performance.now() - tr) / 50;

const coh = good / CASES.length;
console.log(`
📊 Resultados
  pares aprendidos:        ${engine.size} (${n} mensajes, ${tLearn.toFixed(1)} ms)
  coherencia:              ${good}/${CASES.length} (${(coh * 100).toFixed(0)}%) · respondió ${answered}/${CASES.length}
  calla cuando no sabe:    ${silent}/${SILENT.length}
  aprendizaje continuo:    ${after && /no puedo/.test(after.text) ? "OK" : "FALLA"}
  respuesta media:         ${tReply.toFixed(2)} ms
  estrés 3000 aprendizajes → ${big.size} pares (tope) en ${tBig.toFixed(0)} ms · respuesta ${tBigReply.toFixed(2)} ms
  actOf("dale a las 8") = ${actOf("dale a las 8")}
`);
const pass = coh >= 0.85 && silent >= SILENT.length - 1 && after && /no puedo/.test(after.text);
process.exit(pass ? 0 : 1);
