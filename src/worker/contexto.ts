import type { Context, Hono } from 'hono';
import type { Base } from './db/conexion.ts';
import { ErrorNegocio } from './errores.ts';
import type { Avisos } from './eventos/avisos.ts';
import type { Cache } from './cache.ts';
import type { Consumo } from './consumo.ts';

export type Env = {
  BAR: DurableObjectNamespace;
  ASSETS?: Fetcher;
  /** Direccion publica: queda anotada en los respaldos. */
  PUBLIC_URL: string;
  /** Clave del usuario admin que se crea la primera vez (secreto). */
  ADMIN_CLAVE_INICIAL?: string;
};

/** Lo que comparten todas las rutas del bar. */
export type Bar = { db: Base; avisos: Avisos; cache: Cache; consumo: Consumo; env: Env };
export type App = Hono;
export type C = Context;

const LIMITE_CUERPO = 64 * 1024;

/** JSON del cuerpo; vacio = {}. */
export async function cuerpo(c: C): Promise<unknown> {
  const texto = await c.req.text();
  if (texto.length > LIMITE_CUERPO) throw new ErrorNegocio(413, 'pedido_invalido', 'Solicitud demasiado grande.');
  if (!texto) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErrorNegocio(400, 'pedido_invalido', 'Solicitud inválida.');
  }
}

export const ipDe = (c: C) => c.req.header('cf-connecting-ip') ?? 'local';
