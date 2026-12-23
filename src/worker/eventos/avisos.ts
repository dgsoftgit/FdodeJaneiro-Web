import { getCookie } from 'hono/cookie';
import { clienteDe, usuarioDe } from '../auth/rutas.ts';
import type { App, Bar, C } from '../contexto.ts';
import { ErrorNegocio } from '../errores.ts';
import type { Cache } from '../cache.ts';

export type Tema = 'tickets' | 'carta' | 'stock' | 'config' | 'caja' | 'llamados';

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

  /** `postoId` null: personal, recibe todo. */
  conectar(postoId: number | null) {
    const par = new WebSocketPair();
    this.ctx.acceptWebSocket(par[1], [postoId === null ? 'personal' : `posto:${postoId}`]);
    return new Response(null, { status: 101, webSocket: par[0] });
  }

  /** Un celular solo recibe lo de su Posto, la carta y la configuracion. */
  emitir(tema: Tema, postoId?: number) {
    this.cache.invalidar(tema);
    const destino = tema === 'carta' || tema === 'config' ? this.ctx.getWebSockets()
      : [...this.ctx.getWebSockets('personal'),
        ...((tema === 'tickets' || tema === 'llamados') && postoId !== undefined ? this.ctx.getWebSockets(`posto:${postoId}`) : [])];
    for (const ws of destino) {
      try { ws.send(tema); } catch { /* ya cerrado */ }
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
    return avisos.conectar(null);
  });
  app.get('/api/cliente/eventos', (c) => {
    const s = clienteDe(db, getCookie(c, 'cliente'));
    if (!s) throw new ErrorNegocio(401, 'reescanear', 'Escaneá el código QR de tu Posto para continuar.');
    pedirUpgrade(c);
    return avisos.conectar(s.postoId);
  });
}
