import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { exigirCliente, exigirRol } from '../auth/rutas.ts';
import { cobrar, cuentaAbierta, cuentasAbiertas, moverCuenta } from '../cuentas/cuentas.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import type { Base } from '../db/conexion.ts';
import { categorias, configuracion, pedidos, postos, productos } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import type { Imagenes } from '../carta/imagenes.ts';
import { agotados } from '../stock/stock.ts';
import { anular, atender, cancelar, crearPedido, esquemaPedido, ticketsPendientes } from './pedidos.ts';

export const idDe = (v: string | undefined) => z.coerce.number().int().positive().max(2147483647).parse(v);
export const numeroDe = (v: string | undefined) => z.coerce.number().int().min(1).max(520).parse(v);
const esquemaCobro = z.object({
  totalEsperado: z.int().min(0),
  // Montos en centavos, como los precios. Con total 0 (todo cancelado) no hace falta ningun pago.
  pagos: z.array(z.object({
    forma: z.enum(['efectivo', 'debito', 'credito', 'transferencia', 'qr']),
    monto: z.int().positive(),
    recibido: z.int().positive().optional(),
  }).refine((p) => p.recibido === undefined || (p.forma === 'efectivo' && p.recibido >= p.monto),
    'Lo recibido en efectivo no puede ser menos que el monto.')).max(10),
});

/** La carta que ven el cliente y el mozo: solo productos activos, con foto y si estan agotados. */
export function carta(db: Base, imagenes: Imagenes) {
  const cats = db.select().from(categorias).orderBy(asc(categorias.orden), asc(categorias.id)).all();
  const prods = db.select().from(productos).where(eq(productos.activo, true)).orderBy(asc(productos.nombre)).all();
  const sin = agotados(db);
  const foto = imagenes.porNombre();
  return cats.map((c) => ({
    id: c.id, nombre: c.nombre,
    productos: prods.filter((p) => p.categoriaId === c.id).map((p) => ({
      id: p.id, nombre: p.nombre, descripcion: p.descripcion, precioCentavos: p.precioCentavos, agotado: sin.has(p.id),
      imagen: foto(p.nombre),
    })),
  })).filter((c) => c.productos.length);
}

export const leerConfig = (db: Base) => {
  const { husoHorario: _, ...c } = db.select().from(configuracion).get()!;
  return c;
};

export function rutasPedidos(app: App, bar: Bar & { imagenes: Imagenes }) {
  const { db, avisos, cache, imagenes } = bar;
  const laCarta = () => cache.obtener('carta', () => carta(db, imagenes));
  const buscarPosto = (numero: number) => {
    const p = db.select().from(postos).where(eq(postos.numero, numero)).get();
    if (!p) throw new ErrorNegocio(404, 'no_existe', 'Ese Posto no existe.');
    return p;
  };

  app.get('/api/config', (c) => c.json(cache.obtener('config', () => leerConfig(db))));

  // ---- Cliente
  app.get('/api/cliente/carta', (c) => {
    const s = exigirCliente(db, c);
    return c.json({ posto: s.numero, categorias: laCarta() });
  });

  app.get('/api/cliente/cuenta', (c) => {
    const s = exigirCliente(db, c);
    return c.json({ posto: s.numero, cuenta: cuentaAbierta(db, s.postoId) });
  });

  app.post('/api/cliente/pedidos', async (c) => {
    const datos = await cuerpo(c);
    const s = exigirCliente(db, c);
    const r = crearPedido(db, { cliente: s }, esquemaPedido.parse(datos));
    if (!r.repetido) { avisos.emitir('tickets', s.postoId); avisos.emitir('stock'); }
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ id: r.id });
  });

  // ---- Mozo: carga pedidos para una mesa o un Posto de mostrador
  app.get('/api/mozo/carta', (c) => {
    exigirRol(db, c, 'mozo');
    return c.json({ categorias: laCarta() });
  });

  app.post('/api/postos/:numero/pedidos', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo');
    const p = buscarPosto(numeroDe(c.req.param('numero')));
    const r = crearPedido(db, { mozoId: u.id, postoId: p.id }, esquemaPedido.parse(datos));
    if (!r.repetido) { avisos.emitir('tickets', p.id); avisos.emitir('stock'); }
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ id: r.id });
  });

  // ---- Barra, cocina y mozo
  app.get('/api/tickets', (c) => {
    exigirRol(db, c, 'barra', 'cocina', 'mozo', 'admin', 'gerencia');
    const { sector } = z.object({ sector: z.enum(['barra', 'cocina']).optional() }).parse(c.req.query());
    return c.json(cache.obtener(`tickets:${sector ?? ''}`, () => ticketsPendientes(db, sector, cache.items)));
  });

  app.get('/api/cuentas', (c) => {
    exigirRol(db, c, 'mozo', 'admin');
    return c.json(cache.obtener('cuentas', () => cuentasAbiertas(db)));
  });

  app.get('/api/postos/:numero/cuenta', (c) => {
    exigirRol(db, c, 'mozo', 'admin');
    const numero = numeroDe(c.req.param('numero'));
    return c.json({ posto: numero, cuenta: cuentaAbierta(db, buscarPosto(numero).id) });
  });

  // Mozo o encargado: el grupo se cambia de mesa (mover) o se juntan dos mesas (unir).
  app.post('/api/postos/:numero/mover', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'admin');
    const { destino } = z.object({ destino: z.int().min(1).max(520) }).parse(datos);
    const r = moverCuenta(db, numeroDe(c.req.param('numero')), destino, u.id);
    avisos.emitir('tickets', r.origenId);
    avisos.emitir('llamados', r.origenId);
    avisos.emitir('tickets', r.destinoId);
    return c.json({ unida: r.unida });
  });

  app.post('/api/pedidos/:id/atender', (c) => {
    const u = exigirRol(db, c, 'mozo');
    const r = atender(db, idDe(c.req.param('id')), u.id);
    if (!r.repetido) avisos.emitir('tickets', r.postoId);
    return c.json({ repetido: r.repetido });
  });

  app.post('/api/pedidos/:id/cobrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo');
    const id = idDe(c.req.param('id'));
    const { totalEsperado, pagos } = esquemaCobro.parse(datos);
    const p = db.select({ cuentaId: pedidos.cuentaId }).from(pedidos).where(eq(pedidos.id, id)).get();
    if (!p) throw new ErrorNegocio(404, 'no_existe', 'Ese pedido no existe.');
    const r = cobrar(db, p.cuentaId, u.id, totalEsperado, pagos, id);
    if (!r.repetido) { avisos.emitir('tickets', r.postoId); avisos.emitir('llamados', r.postoId); }
    return c.json({ repetido: r.repetido });
  });

  app.post('/api/cuentas/:id/cobrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo');
    const x = esquemaCobro.parse(datos);
    const r = cobrar(db, idDe(c.req.param('id')), u.id, x.totalEsperado, x.pagos);
    if (!r.repetido) { avisos.emitir('tickets', r.postoId); avisos.emitir('llamados', r.postoId); }
    return c.json({ repetido: r.repetido });
  });

  // Mozo (solo pedidos sin entregar) o encargado (mientras la cuenta este abierta).
  app.post('/api/pedidos/:id/anular', async (c) => {
    const body = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'admin');
    const datos = z.object({
      itemId: z.int().positive(), unidades: z.int().min(1).max(50),
      motivo: z.string().trim().min(3, 'Escribí el motivo.').max(300),
    }).parse(body);
    const pedidoId = idDe(c.req.param('id'));
    cache.olvidarItems(pedidoId);
    const r = anular(db, pedidoId, datos, u);
    avisos.emitir('tickets', r.postoId);
    avisos.emitir('stock');
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ cancelado: r.cancelado });
  });

  app.post('/api/pedidos/:id/cancelar', async (c) => {
    const body = await cuerpo(c);
    const u = exigirRol(db, c, 'admin');
    const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribí el motivo.').max(300) }).parse(body);
    const r = cancelar(db, idDe(c.req.param('id')), u.id, motivo);
    if (!r.repetido) { avisos.emitir('tickets', r.postoId); avisos.emitir('stock'); }
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ repetido: r.repetido });
  });
}
