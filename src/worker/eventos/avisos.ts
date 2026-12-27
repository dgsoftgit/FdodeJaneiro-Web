import { getCookie } from 'hono/cookie';
import { usuarioDe } from '../auth/rutas.ts';
import type { App, Bar, C } from '../contexto.ts';
import { ErrorNegocio } from '../errores.ts';
import type { Cache } from '../cache.ts';

export type Tema = 'tickets' | 'carta' | 'stock' | 'config' | 'caja';
const PERSONAL = 'personal';

/**
 * Avisos de "esto cambio, volve a pedirlo" por WebSocket. No llevan datos.
 * Con la API de hibernacion: el objeto puede dormirse con las conexiones abiertas y no gasta.
 */
export class Avisos {
  private ctx: DurableObjectState;
  private cache: Cache;
  constructor(ctx: DurableObjectState, cache: Cache) {
    this.ctx = ctx;
    this.cache = cache;
  }

  /** `canal`: 'personal' para las pantallas, o el de una PC con impresora. */
  conectar(canal = PERSONAL) {
    const par = new WebSocketPair();
    this.ctx.acceptWebSocket(par[1], [canal]);
    return new Response(null, { status: 101, webSocket: par[0] });
  }

  /** A todas las pantallas del personal. */
  emitir(tema: Tema) {
    this.cache.invalidar(tema);
    this.mandar(PERSONAL, tema);
  }

  mandar(canal: string, mensaje: string) {
    for (const ws of this.ctx.getWebSockets(canal)) {
      try { ws.send(mensaje); } catch { /* ya cerrado */ }
    }
  }

  conectados(canal: string) {
    return this.ctx.getWebSockets(canal).some((ws) => ws.readyState === WebSocket.OPEN);
  }

  /** Sin canal, corta a todos. */
  cortar(canal?: string) {
    for (const ws of this.ctx.getWebSockets(canal)) {
      try { ws.close(1000, 'fin'); } catch { /* ya cerrado */ }
    }
  }

  cantidad() {
    return this.ctx.getWebSockets().length;
  }
}

export function rutasEventos(app: App, { db, avisos }: Bar) {
  const pedirUpgrade = (c: C) => {
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new ErrorNegocio(426, 'websocket', 'Se necesita WebSocket.');
  };
  app.get('/api/eventos', (c) => {
    // Sin sesion se responde antes del upgrade: el navegador lo ve como error y reintenta.
    if (!usuarioDe(db, getCookie(c, 'personal'))) throw new ErrorNegocio(401, 'sin_sesion', 'Iniciá sesión para continuar.');
    pedirUpgrade(c);
    return avisos.conectar();
  });
}
