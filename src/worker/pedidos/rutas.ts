import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import { cobrar, cuentaAbierta, cuentasAbiertas, moverCuenta, quienCobro } from '../cuentas/cuentas.ts';
import { esquemaPagos } from '../cuentas/pagos.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import type { Base } from '../db/conexion.ts';
import { categorias, configuracion, pedidos, postos, productos } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { cajaDePosto } from '../../compartido/postos.ts';
import type { Imagenes } from '../carta/imagenes.ts';
import { agotados, controlaStock } from '../stock/stock.ts';
import { anular, atender, cancelar, crearPedido, esquemaPedido, ticketsPendientes } from './pedidos.ts';
import { misPostos } from './zonas.ts';

export const idDe = (v: string | undefined) => z.coerce.number().int().positive().max(2147483647).parse(v);
export const numeroDe = (v: string | undefined) => z.coerce.number().int().min(1).max(520).parse(v);
const esquemaCobro = z.object({
  totalEsperado: z.int().min(0),
  /** Caja en la que entra la plata; sin ella vale si hay una sola abierta. */
  cajaId: z.int().positive().optional(),
  // Con total 0 (todo cancelado) no hace falta ningun pago.
  pagos: esquemaPagos,
});

/** La carta que ve el mozo: solo productos activos, con foto y si estan agotados. */
export function carta(db: Base, imagenes: Imagenes) {
  const cats = db.select().from(categorias).orderBy(asc(categorias.orden), asc(categorias.id)).all();
  const prods = db.select().from(productos).where(eq(productos.activo, true)).orderBy(asc(productos.nombre)).all();
  // Sin control de stock se puede pedir todo: nada figura agotado.
  const sin = controlaStock(db) ? agotados(db) : new Set<number>();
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
  const { husoHorario: _h, ultimoRespaldo: _u, ...c } = db.select().from(configuracion).get()!;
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

  // ---- Carga de pedidos: el mozo para cualquier Posto; el cajero solo para el Posto de una caja
  app.get('/api/mozo/carta', (c) => {
    exigirRol(db, c, 'mozo', 'cajero');
    return c.json({ categorias: laCarta() });
  });

  app.get('/api/mozo/postos', (c) => c.json(misPostos(db, exigirRol(db, c, 'mozo').id)));

  app.post('/api/postos/:numero/pedidos', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'cajero');
    const numero = numeroDe(c.req.param('numero'));
    if (u.rol === 'cajero' && !cajaDePosto(numero)) throw new ErrorNegocio(403, 'sin_permiso', 'En la caja solo se cargan pedidos en el Posto de la caja.');
    const p = buscarPosto(numero);
    const r = crearPedido(db, { mozoId: u.id, postoId: p.id }, esquemaPedido.parse(datos));
    if (!r.repetido) { avisos.emitir('tickets'); avisos.emitir('stock'); }
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ id: r.id });
  });

  // ---- Barra, cocina, mozo y cajero (que tambien entrega y cobra)
  app.get('/api/tickets', (c) => {
    exigirRol(db, c, 'barra', 'cocina', 'mozo', 'cajero', 'admin', 'gerencia');
    const { sector } = z.object({ sector: z.enum(['barra', 'cocina']).optional() }).parse(c.req.query());
    return c.json(cache.obtener(`tickets:${sector ?? ''}`, () => ticketsPendientes(db, sector, cache.items)));
  });

  app.get('/api/cuentas', (c) => {
    exigirRol(db, c, 'mozo', 'cajero', 'admin');
    return c.json(cache.obtener('cuentas', () => cuentasAbiertas(db)));
  });

  // La pantalla lo pide cuando la cuenta que tenia abierta desaparece: otro la cobro (o se movio, y devuelve null).
  app.get('/api/cuentas/:id/cobro', (c) => {
    exigirRol(db, c, 'mozo', 'cajero', 'admin');
    return c.json(quienCobro(db, idDe(c.req.param('id'))));
  });

  app.get('/api/postos/:numero/cuenta', (c) => {
    exigirRol(db, c, 'mozo', 'cajero', 'admin');
    const numero = numeroDe(c.req.param('numero'));
    return c.json({ posto: numero, cuenta: cuentaAbierta(db, buscarPosto(numero).id) });
  });

  // Mozo o encargado: el grupo se cambia de mesa (mover) o se juntan dos mesas (unir).
  app.post('/api/postos/:numero/mover', async (c) => {
    const datos = await cuerpo(c);
    exigirRol(db, c, 'mozo', 'admin');
    const { destino } = z.object({ destino: z.int().min(1).max(520) }).parse(datos);
    const r = moverCuenta(db, numeroDe(c.req.param('numero')), destino);
    avisos.emitir('tickets');
    return c.json({ unida: r.unida });
  });

  app.post('/api/pedidos/:id/atender', (c) => {
    const u = exigirRol(db, c, 'mozo', 'cajero');
    const r = atender(db, idDe(c.req.param('id')), u.id);
    if (!r.repetido) avisos.emitir('tickets');
    return c.json({ repetido: r.repetido });
  });

  app.post('/api/pedidos/:id/cobrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'cajero');
    const id = idDe(c.req.param('id'));
    const { totalEsperado, pagos, cajaId } = esquemaCobro.parse(datos);
    const p = db.select({ cuentaId: pedidos.cuentaId }).from(pedidos).where(eq(pedidos.id, id)).get();
    if (!p) throw new ErrorNegocio(404, 'no_existe', 'Ese pedido no existe.');
    const r = cobrar(db, p.cuentaId, u.id, totalEsperado, pagos, { pedidoId: id, cajaId });
    if (!r.repetido) avisos.emitir('tickets');
    return c.json(r);
  });

  app.post('/api/cuentas/:id/cobrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'cajero');
    const x = esquemaCobro.parse(datos);
    const r = cobrar(db, idDe(c.req.param('id')), u.id, x.totalEsperado, x.pagos, { cajaId: x.cajaId });
    if (!r.repetido) avisos.emitir('tickets');
    return c.json(r);
  });

  // Mozo y cajero (solo pedidos sin entregar; el cajero, solo en el Posto de una caja) o encargado (mientras la cuenta este abierta).
  app.post('/api/pedidos/:id/anular', async (c) => {
    const body = await cuerpo(c);
    const u = exigirRol(db, c, 'mozo', 'cajero', 'admin');
    const datos = z.object({
      itemId: z.int().positive(), unidades: z.int().min(1).max(50),
      motivo: z.string().trim().min(3, 'Escribí el motivo.').max(300),
    }).parse(body);
    const pedidoId = idDe(c.req.param('id'));
    cache.olvidarItems(pedidoId);
    const r = anular(db, pedidoId, datos, u);
    avisos.emitir('tickets');
    avisos.emitir('stock');
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ cancelado: r.cancelado });
  });

  app.post('/api/pedidos/:id/cancelar', async (c) => {
    const body = await cuerpo(c);
    const u = exigirRol(db, c, 'admin');
    const { motivo } = z.object({ motivo: z.string().trim().min(3, 'Escribí el motivo.').max(300) }).parse(body);
    const r = cancelar(db, idDe(c.req.param('id')), u.id, motivo);
    if (!r.repetido) { avisos.emitir('tickets'); avisos.emitir('stock'); }
    if (r.cambioCarta) avisos.emitir('carta');
    return c.json({ repetido: r.repetido });
  });
}
