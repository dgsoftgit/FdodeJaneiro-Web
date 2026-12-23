import { and, eq, gt, lt } from 'drizzle-orm';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { cuerpo, ipDe, type App, type Bar, type C } from '../contexto.ts';
import type { Base } from '../db/conexion.ts';
import { postos, sesiones, sesionesCliente, usuarios } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { claveCorrecta, hashClave, hashToken, nuevoToken } from './claves.ts';
import { Limite } from './limite.ts';

export type Rol = 'admin' | 'gerencia' | 'mozo' | 'barra' | 'cocina' | 'cajero';
export type Usuario = { id: number; usuario: string; nombre: string; rol: Rol };

const HORAS_PERSONAL = 18;
const HORAS_CLIENTE = 12;
const enHoras = (h: number) => new Date(Date.now() + h * 3600_000);
const opcionesCookie = (path: string, horas: number) => ({ path, httpOnly: true, secure: true, sameSite: 'Lax' as const, maxAge: horas * 3600 });

/** Usuario de la sesion del personal, a partir de la cookie (o de una cookie ya leida). */
export function usuarioDe(db: Base, token: string | undefined): Usuario | null {
  if (!token) return null;
  return db.select({ id: usuarios.id, usuario: usuarios.usuario, nombre: usuarios.nombre, rol: usuarios.rol })
    .from(sesiones).innerJoin(usuarios, eq(usuarios.id, sesiones.usuarioId))
    .where(and(eq(sesiones.tokenHash, hashToken(token)), gt(sesiones.venceEn, new Date()), eq(usuarios.activo, true))).get() ?? null;
}

/** Devuelve el usuario si tiene uno de los roles; si no, corta con 401 o 403. */
export function exigirRol(db: Base, c: C, ...roles: Rol[]): Usuario {
  const u = usuarioDe(db, getCookie(c, 'personal'));
  if (!u) throw new ErrorNegocio(401, 'sin_sesion', 'Iniciá sesión para continuar.');
  if (!roles.includes(u.rol)) throw new ErrorNegocio(403, 'sin_permiso', 'Tu usuario no tiene permiso para esto.');
  return u;
}

export type SesionCliente = { tokenHash: string; postoId: number; numero: number };

export const errorReescanear = () =>
  new ErrorNegocio(401, 'reescanear', 'Escaneá el código QR de tu Posto para continuar.');

export function clienteDe(db: Base, token: string | undefined): SesionCliente | null {
  if (!token) return null;
  return db.select({ tokenHash: sesionesCliente.tokenHash, postoId: postos.id, numero: postos.numero })
    .from(sesionesCliente).innerJoin(postos, eq(postos.id, sesionesCliente.postoId))
    .where(and(eq(sesionesCliente.tokenHash, hashToken(token)), gt(sesionesCliente.venceEn, new Date()), eq(postos.activo, true))).get() ?? null;
}

export function exigirCliente(db: Base, c: C): SesionCliente {
  const s = clienteDe(db, getCookie(c, 'cliente'));
  if (!s) throw errorReescanear();
  return s;
}

export function borrarVencidas(db: Base) {
  db.delete(sesiones).where(lt(sesiones.venceEn, new Date())).run();
  db.delete(sesionesCliente).where(lt(sesionesCliente.venceEn, new Date())).run();
}

export function rutasAuth(app: App, { db }: Bar) {
  // Por IP y usuario, para que alguien no pueda bloquear a un mozo desde otro lado...
  const porIpUsuario = new Limite(db, 'login-ip-usuario', 5, 5 * 60_000);
  const porIp = new Limite(db, 'login-ip', 30, 5 * 60_000);
  // ...y ademas, como esta en internet, un tope de fallos por usuario desde cualquier lado.
  const fallosUsuario = new Limite(db, 'login-usuario', 10, 15 * 60_000);
  const qrInvalidos = new Limite(db, 'qr-ip', 30, 60_000);
  let hashFalso: Promise<string> | null = null;

  app.post('/api/login', async (c) => {
    const d = z.object({ usuario: z.string().trim().toLowerCase().min(1).max(50), clave: z.string().min(1).max(200) }).parse(await cuerpo(c));
    const ip = ipDe(c);
    const k = `${ip}|${d.usuario}`;
    if (!porIp.permitir(ip) || !porIpUsuario.permitir(k) || !fallosUsuario.hayLugar(d.usuario)) {
      throw new ErrorNegocio(429, 'demasiados_intentos', 'Demasiados intentos. Esperá unos minutos.');
    }
    const u = db.select().from(usuarios).where(eq(usuarios.usuario, d.usuario)).get();
    // Se calcula siempre, para que el tiempo no revele si el usuario existe.
    const ok = await claveCorrecta(d.clave, u?.claveHash ?? (await (hashFalso ??= hashClave('no-existe'))));
    if (!u || !u.activo || !ok) {
      fallosUsuario.permitir(d.usuario);
      throw new ErrorNegocio(401, 'credenciales', 'Usuario o contraseña incorrectos.');
    }
    porIpUsuario.olvidar(k);
    fallosUsuario.olvidar(d.usuario);
    const token = nuevoToken();
    db.insert(sesiones).values({ tokenHash: hashToken(token), usuarioId: u.id, venceEn: enHoras(HORAS_PERSONAL) }).run();
    setCookie(c, 'personal', token, opcionesCookie('/api', HORAS_PERSONAL));
    return c.json({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol });
  });

  app.post('/api/logout', (c) => {
    const t = getCookie(c, 'personal');
    if (t) db.delete(sesiones).where(eq(sesiones.tokenHash, hashToken(t))).run();
    deleteCookie(c, 'personal', { path: '/api', secure: true });
    return c.json({ ok: true });
  });

  app.get('/api/yo', (c) => c.json({ usuario: usuarioDe(db, getCookie(c, 'personal')) }));

  app.post('/api/cliente/entrar', async (c) => {
    const { token } = z.object({ token: z.string().min(1).max(100) }).parse(await cuerpo(c));
    const p = db.select().from(postos).where(and(eq(postos.token, token), eq(postos.activo, true))).get();
    if (!p) {
      if (!qrInvalidos.permitir(ipDe(c))) throw new ErrorNegocio(429, 'demasiados_intentos', 'Esperá un minuto y volvé a escanear.');
      throw new ErrorNegocio(404, 'qr_invalido', 'Este código QR ya no es válido. Avisá a un mozo.');
    }
    const sesion = nuevoToken();
    db.insert(sesionesCliente).values({ tokenHash: hashToken(sesion), postoId: p.id, venceEn: enHoras(HORAS_CLIENTE) }).run();
    setCookie(c, 'cliente', sesion, opcionesCookie('/api/cliente', HORAS_CLIENTE));
    return c.json({ numero: p.numero });
  });
}
