import { wsUrl } from "./api";

type Handler = (ev: any) => void;

const PING_MS = 20_000; // latido
const DEAD_MS = 45_000; // sin NADA del servidor en este tiempo = conexión zombi
const STALE_MS = 25_000; // al volver a primer plano, si lleva esto sin datos, se reconecta ya

/**
 * WebSocket con reconexión robusta. En el móvil la conexión puede "morir en silencio" (pantalla
 * apagada, cambio Wi-Fi↔datos, WebView en segundo plano) sin que se dispare onclose: por eso se
 * exige respuesta al latido (pong) y se fuerza la reconexión al volver la app o la red.
 */
export class Socket {
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private retry = 0;
  private closed = true;
  private pingTimer: number | undefined;
  private retryTimer: number | undefined;
  private lastSeen = 0;
  private wired = false;
  public connected = false;
  public onStatus: ((c: boolean) => void) | null = null;

  private wire() {
    if (this.wired) return;
    this.wired = true;
    const wake = () => {
      if (this.closed) return;
      if (!this.connected || Date.now() - this.lastSeen > STALE_MS) this.reconnectNow();
      else this.send({ type: "ping" });
    };
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && wake());
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", () => !this.closed && this.reconnectNow());
    window.addEventListener("offline", () => this.setConnected(false));
  }

  private setConnected(c: boolean) {
    if (this.connected === c) return;
    this.connected = c;
    this.onStatus?.(c);
  }

  /** Cierra la conexión actual (aunque esté zombi) y abre otra inmediatamente. */
  reconnectNow() {
    if (this.closed) return;
    window.clearTimeout(this.retryTimer);
    this.retry = 0;
    this.drop();
    this.open();
  }

  private drop() {
    window.clearInterval(this.pingTimer);
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      try {
        old.close();
      } catch {
        /* ya cerrada */
      }
    }
    this.setConnected(false);
  }

  connect() {
    this.closed = false;
    this.wire();
    if (!this.ws) this.open();
  }

  private open() {
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl());
    } catch {
      return this.schedule();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.lastSeen = Date.now();
      this.setConnected(true);
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (Date.now() - this.lastSeen > DEAD_MS) return this.reconnectNow();
        this.send({ type: "ping" });
      }, PING_MS);
    };
    ws.onmessage = (e) => {
      this.lastSeen = Date.now();
      try {
        const ev = JSON.parse(e.data);
        if (ev?.type === "pong") return;
        this.handlers.forEach((h) => h(ev));
      } catch {
        /* ignorar */
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      window.clearInterval(this.pingTimer);
      this.setConnected(false);
      this.schedule();
    };
    ws.onerror = () => ws.close();
  }

  private schedule() {
    if (this.closed) return;
    window.clearTimeout(this.retryTimer);
    const delay = Math.min(15000, 500 * 2 ** this.retry++) + Math.random() * 400;
    this.retryTimer = window.setTimeout(() => !this.closed && !this.ws && this.open(), delay);
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.retryTimer);
    this.drop();
  }

  send(ev: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(ev));
  }

  on(h: Handler) {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
}

export const socket = new Socket();
