import { DurableObject } from 'cloudflare:workers';
import type { Hono } from 'hono';
import { crearApp } from './app.ts';
import { borrarIntentosVencidos } from './auth/limite.ts';
import { borrarVencidas } from './auth/rutas.ts';
import { Cache } from './cache.ts';
import { Consumo } from './consumo.ts';
import type { Env } from './contexto.ts';
import { abrirBase, migrar, type Base } from './db/conexion.ts';
import { crearAdminInicial, sembrar } from './db/seed.ts';
import { borrarImpresiones } from './impresion/rutas.ts';
import { Avisos } from './eventos/avisos.ts';

const LIMPIEZA_MS = 3600_000;

/**
 * Todo el bar en un solo objeto: base SQLite propia, API y avisos en vivo.
 * Atiende una operacion por vez y la base es sincronica: pedidos, cobros y cambios de mesa no se pisan.
 */
export class BarDO extends DurableObject<Env> {
  readonly db: Base;
  readonly avisos: Avisos;
  readonly cache = new Cache();
  readonly consumo = new Consumo();
  private app: Hono;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.consumo.medir(ctx.storage.sql);
    this.db = abrirBase(ctx.storage);
    this.avisos = new Avisos(ctx, this.cache);
    this.app = crearApp({ db: this.db, avisos: this.avisos, cache: this.cache, consumo: this.consumo, env });
    // El latido de las pantallas se contesta sin despertar al objeto.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      migrar(ctx.storage);
      sembrar(this.db);
      await crearAdminInicial(this.db, env.ADMIN_CLAVE_INICIAL);
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + LIMPIEZA_MS);
    });
  }

  /** SQL directo (respaldo y pruebas). */
  get sqlCrudo() {
    return this.ctx.storage.sql;
  }

  override fetch(request: Request) {
    this.consumo.pedidos++;
    this.consumo.websockets = this.ctx.getWebSockets().length;
    return this.app.fetch(request);
  }

  /** Cada hora: borra sesiones vencidas, intentos viejos y tickets ya impresos. */
  override async alarm() {
    borrarVencidas(this.db);
    borrarIntentosVencidos(this.db);
    borrarImpresiones(this.db);
    await this.ctx.storage.setAlarm(Date.now() + LIMPIEZA_MS);
  }

  override webSocketMessage() {
    // Las pantallas no mandan nada salvo el latido (que se contesta solo).
  }

  override webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 ? 1000 : code); } catch { /* ya cerrado */ }
  }
}
