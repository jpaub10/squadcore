import { wsUrl } from "./api";

type Handler = (ev: any) => void;

export class Socket {
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private retry = 0;
  private closed = false;
  private pingTimer: number | undefined;
  public connected = false;
  public onStatus: ((c: boolean) => void) | null = null;

  connect() {
    this.closed = false;
    const ws = new WebSocket(wsUrl());
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.connected = true;
      this.onStatus?.(true);
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.send({ type: "ping" }), 30000);
    };
    ws.onmessage = (e) => {
      try {
        const ev = JSON.parse(e.data);
        this.handlers.forEach((h) => h(ev));
      } catch {
        /* ignorar */
      }
    };
    ws.onclose = () => {
      this.connected = false;
      this.onStatus?.(false);
      window.clearInterval(this.pingTimer);
      if (this.closed) return;
      const delay = Math.min(15000, 500 * 2 ** this.retry++) + Math.random() * 400;
      window.setTimeout(() => !this.closed && this.connect(), delay);
    };
    ws.onerror = () => ws.close();
  }

  close() {
    this.closed = true;
    window.clearInterval(this.pingTimer);
    this.ws?.close();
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
