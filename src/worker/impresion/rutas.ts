import { and, asc, eq, gt, lt } from 'drizzle-orm';
import { z } from 'zod';
import { hashToken, nuevoToken } from '../auth/claves.ts';
import { exigirRol } from '../auth/rutas.ts';
import { cajaAbierta } from '../caja/caja.ts';
import { cuerpo, type App, type Bar, type C } from '../contexto.ts';
import { totalCuenta } from '../cuentas/resumen.ts';
import type { Base } from '../db/conexion.ts';
import { cajas, configuracion, cuentas, impresiones, pcs, postos } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { pedidosDeCuenta } from '../pedidos/pedidos.ts';
import { idDe } from '../pedidos/rutas.ts';
import { crearPostoDeCaja } from '../db/seed.ts';
import { nombrePosto } from '../../compartido/postos.ts';
import { programaPara } from './programa.ts';
import { ticketCuenta, ticketPrueba } from './ticket.ts';

/** Un ticket que no salio en este tiempo ya no se imprime: nadie espera una cuenta vieja al prender la PC. */
const VENCE_MS = 60_000;
const canal = (pcId: number) => `pc:${pcId}`;

/** Se llama cada hora: los tickets impresos no se guardan. */
export const borrarImpresiones = (db: Base) => db.delete(impresiones).where(lt(impresiones.creadoEn, new Date(Date.now() - 24 * 3600_000))).run();

export function rutasImpresion(app: App, { db, avisos, env }: Bar) {
  const noExiste = () => new ErrorNegocio(404, 'no_existe', 'No existe.');

  /** Deja el ticket en espera y le avisa a la PC de esa caja. */
  function encargar(cajaId: number, usuarioId: number, armar: (x: { caja: string; pc: string; impresora: string; tildes: boolean; bar: typeof configuracion.$inferSelect }) => string) {
    const c = db.select({ nombre: cajas.nombre, impresora: cajas.impresora, tildes: cajas.tildes, pcId: cajas.pcId, pc: pcs.nombre })
      .from(cajas).leftJoin(pcs, eq(pcs.id, cajas.pcId)).where(eq(cajas.id, cajaId)).get();
    if (!c) throw noExiste();
    if (!c.pcId || !c.impresora) throw new ErrorNegocio(409, 'sin_impresora', `${c.nombre} no tiene impresora. El encargado la elige en Administración, Impresoras.`);
    if (!avisos.conectados(canal(c.pcId))) {
      throw new ErrorNegocio(409, 'pc_apagada', `No se puede imprimir en ${c.nombre}: la PC «${c.pc}» está apagada, sin internet o con el programa de impresión cerrado.`);
    }
    const contenido = armar({ caja: c.nombre, pc: c.pc!, impresora: c.impresora, tildes: c.tildes, bar: db.select().from(configuracion).get()! });
    const { id } = db.insert(impresiones).values({ cajaId, pcId: c.pcId, impresora: c.impresora, contenido, usuarioId }).returning({ id: impresiones.id }).get();
    avisos.mandar(canal(c.pcId), 'imprimir');
    return id;
  }

  app.post('/api/cuentas/:id/imprimir', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'cajero', 'admin');
    const { cajaId } = z.object({ cajaId: z.int().positive() }).parse(datos);
    const id = idDe(c.req.param('id'));
    const cuenta = db.select({ posto: postos.numero }).from(cuentas).innerJoin(postos, eq(postos.id, cuentas.postoId)).where(eq(cuentas.id, id)).get();
    if (!cuenta) throw noExiste();
    const items = pedidosDeCuenta(db, id).filter((p) => p.estado !== 'cancelado').reverse().flatMap((p) => p.items).filter((i) => i.cantidad > 0);
    if (!items.length) throw new ErrorNegocio(409, 'cuenta_vacia', 'Esa cuenta no tiene nada para cobrar.');
    return c.json({ id: encargar(cajaId, u.id, (x) => ticketCuenta(x.bar,
      { posto: nombrePosto(cuenta.posto), cuentaId: id, por: u.nombre, items, total: totalCuenta(db, id) }, x.tildes)) });
  });

  /** Como va un ticket: la pantalla lo pregunta hasta que sale o falla. */
  app.get('/api/impresiones/:id', (c) => {
    exigirRol(db, c, 'mozo', 'cajero', 'admin');
    const i = db.select({ estado: impresiones.estado, error: impresiones.error, creadoEn: impresiones.creadoEn }).from(impresiones)
      .where(eq(impresiones.id, idDe(c.req.param('id')))).get();
    if (!i) throw noExiste();
    return c.json({ estado: i.estado, error: i.error });
  });

  // ---- Administracion: cajas, PCs y que impresora usa cada caja
  const admin = (c: C) => exigirRol(db, c, 'admin');
  const nombre = z.string().trim().min(1, 'Escribí el nombre.').max(40);

  app.get('/api/admin/impresoras', (c) => {
    admin(c);
    return c.json({
      cajas: db.select().from(cajas).orderBy(asc(cajas.id)).all(),
      pcs: db.select({ id: pcs.id, nombre: pcs.nombre, impresoras: pcs.impresoras, instalada: pcs.instalada }).from(pcs).orderBy(asc(pcs.id)).all()
        .map((p) => ({ ...p, conectada: avisos.conectados(canal(p.id)) })),
    });
  });

  app.post('/api/admin/cajas', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    const nueva = z.object({ nombre }).parse(datos);
    const r = db.transaction((tx) => {
      const caja = tx.insert(cajas).values(nueva).returning({ id: cajas.id }).get();
      crearPostoDeCaja(tx, caja.id);
      return caja;
    });
    avisos.emitir('caja');
    return c.json(r);
  });

  app.put('/api/admin/cajas/:id', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    const id = idDe(c.req.param('id'));
    const d = z.object({
      nombre, activa: z.boolean(), pcId: z.int().positive().nullable(), impresora: z.string().max(200), tildes: z.boolean(),
    }).parse(datos);
    if (!d.activa && cajaAbierta(db, id)) throw new ErrorNegocio(409, 'caja_abierta', 'Esa caja está abierta: cerrala antes de desactivarla.');
    if (!db.update(cajas).set(d).where(eq(cajas.id, id)).returning({ id: cajas.id }).all().length) throw noExiste();
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  app.post('/api/admin/cajas/:id/prueba', async (c) => {
    await cuerpo(c);
    const u = admin(c);
    return c.json({ id: encargar(idDe(c.req.param('id')), u.id, (x) => ticketPrueba(x.bar, x, x.tildes)) });
  });

  app.post('/api/admin/pcs', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    return c.json(db.insert(pcs).values({ ...z.object({ nombre }).parse(datos), tokenHash: hashToken(nuevoToken()) }).returning({ id: pcs.id }).get());
  });

  // El programa lleva una clave propia de esa PC, que solo sirve para recibir sus tickets. Bajarlo de nuevo anula el anterior.
  app.post('/api/admin/pcs/:id/programa', async (c) => {
    await cuerpo(c);
    admin(c);
    const id = idDe(c.req.param('id'));
    const token = nuevoToken();
    const pc = db.update(pcs).set({ tokenHash: hashToken(token) }).where(eq(pcs.id, id)).returning({ nombre: pcs.nombre }).get();
    if (!pc) throw noExiste();
    avisos.cortar(canal(id));
    return c.json({ programa: programaPara({ url: env.PUBLIC_URL, token, nombre: pc.nombre }) });
  });

  app.delete('/api/admin/pcs/:id', (c) => {
    admin(c);
    const id = idDe(c.req.param('id'));
    db.transaction((tx) => {
      tx.update(cajas).set({ pcId: null, impresora: '' }).where(eq(cajas.pcId, id)).run();
      tx.delete(impresiones).where(eq(impresiones.pcId, id)).run();
      tx.delete(pcs).where(eq(pcs.id, id)).run();
    });
    avisos.cortar(canal(id));
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  // ---- Lo que usa el programa de cada PC (con su clave, sin usuario)
  const pcDe = (c: C) => {
    const token = c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const pc = token && db.select({ id: pcs.id }).from(pcs).where(eq(pcs.tokenHash, hashToken(token))).get();
    if (!pc) throw new ErrorNegocio(401, 'sin_sesion', 'Esta PC no está autorizada.');
    return pc.id;
  };

  app.get('/api/impresion/conectar', (c) => {
    const id = pcDe(c);
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new ErrorNegocio(426, 'websocket', 'Se necesita WebSocket.');
    return avisos.conectar(canal(id));
  });

  app.post('/api/impresion/impresoras', async (c) => {
    const datos = await cuerpo(c);
    const id = pcDe(c);
    const { impresoras } = z.object({ impresoras: z.array(z.string().max(200)).max(50) }).parse(datos);
    db.update(pcs).set({ impresoras, instalada: true }).where(eq(pcs.id, id)).run();
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  // Al entregarlos quedan tomados: si la PC se corta en el medio, el ticket no sale dos veces.
  app.post('/api/impresion/pendientes', async (c) => {
    await cuerpo(c);
    const id = pcDe(c);
    const tickets = db.update(impresiones).set({ estado: 'tomada' })
      .where(and(eq(impresiones.pcId, id), eq(impresiones.estado, 'pendiente'), gt(impresiones.creadoEn, new Date(Date.now() - VENCE_MS))))
      .returning({ id: impresiones.id, impresora: impresiones.impresora, contenido: impresiones.contenido }).all();
    return c.json({ tickets: tickets.sort((a, b) => a.id - b.id) });
  });

  app.post('/api/impresion/:id/resultado', async (c) => {
    const datos = await cuerpo(c);
    const pcId = pcDe(c);
    const { error } = z.object({ error: z.string().transform((x) => x.slice(0, 300)) }).parse(datos);
    db.update(impresiones).set({ estado: error ? 'error' : 'impresa', error })
      .where(and(eq(impresiones.id, idDe(c.req.param('id'))), eq(impresiones.pcId, pcId))).run();
    return c.json({ ok: true });
  });
}
