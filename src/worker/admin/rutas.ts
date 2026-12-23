import { and, asc, between, desc, eq, inArray } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import { hashClave, nuevoToken } from '../auth/claves.ts';
import { exigirRol } from '../auth/rutas.ts';
import { cuerpo, type App, type Bar, type C } from '../contexto.ts';
import type { Tx } from '../db/conexion.ts';
import { enLotes } from '../db/lotes.ts';
import {
  categorias, configuracion, insumos, movimientosStock, postos, productos, recetas, sesiones, sesionesCliente, usuarios,
} from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import type { Imagenes } from '../carta/imagenes.ts';
import { idDe } from '../pedidos/rutas.ts';
import { agotados, moverStock } from '../stock/stock.ts';

const nombre = z.string().trim().min(1, 'Falta el nombre.').max(80);
const cantidad = z.number().min(0.001).max(99_999_999);
const esquemaCategoria = z.object({ nombre, orden: z.int().min(0).max(9999).default(0), sector: z.enum(['barra', 'cocina']).default('barra') });
const esquemaProducto = z.object({
  categoriaId: z.int().positive(), nombre, descripcion: z.string().trim().max(300).default(''),
  // El guarani no tiene centavos: se guarda x100 y solo se aceptan guaranies enteros.
  precioCentavos: z.int().min(0).max(1_000_000_000).multipleOf(100, 'El precio debe ser en guaraníes enteros.'), activo: z.boolean().default(true),
  /** Producto simple: se crea un insumo con su nombre y se descuenta 1 por unidad. */
  simple: z.boolean().default(false),
  receta: z.array(z.object({ insumoId: z.int().positive(), cantidad })).max(40).default([]),
});
const esquemaInsumo = z.object({ nombre, unidad: z.string().trim().min(1).max(20), minimo: z.number().min(0).max(99_999_999) });
const esquemaMovimiento = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.enum(['ingreso', 'merma']), cantidad, nota: z.string().trim().max(200).default('') }),
  // En un ajuste, `cantidad` es lo que se conto.
  z.object({ tipo: z.literal('ajuste'), cantidad: z.number().min(0).max(99_999_999), nota: z.string().trim().max(200).default('') }),
]);
const usuario = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,50}$/, 'Usá de 2 a 50 letras, números, punto o guion.');
const clave = z.string().min(8, 'La contraseña necesita al menos 8 caracteres.').max(200);
const rol = z.enum(['admin', 'gerencia', 'mozo', 'barra', 'cocina', 'cajero']);
const esquemaConfig = z.object({
  nombreBar: nombre, moneda: z.string().trim().min(1).max(5), minutosAmarillo: z.int().min(1).max(240),
  minutosRojo: z.int().min(1).max(480), horaJornada: z.int().min(0).max(23),
}).refine((c) => c.minutosRojo > c.minutosAmarillo, { message: 'El rojo tiene que ser mayor que el amarillo.' });

const noExiste = () => new ErrorNegocio(404, 'no_existe', 'Ya no existe.');
const mil = (x: number) => Math.round(x * 1000);

export function rutasAdmin(app: App, { db, avisos, env, imagenes }: Bar & { imagenes: Imagenes }) {
  const admin = (c: C) => exigirRol(db, c, 'admin');

  function guardarReceta(tx: Tx, productoId: number, d: z.infer<typeof esquemaProducto>) {
    let receta = d.receta;
    if (d.simple) {
      const i = tx.insert(insumos).values({ nombre: d.nombre, unidad: 'unidad' }).returning().get();
      receta = [{ insumoId: i.id, cantidad: 1 }];
    }
    if (!receta.length) throw new ErrorNegocio(400, 'sin_receta', 'Indicá al menos un insumo, o marcá el producto como simple.');
    tx.delete(recetas).where(eq(recetas.productoId, productoId)).run();
    for (const lote of enLotes(receta, 30)) tx.insert(recetas).values(lote.map((r) => ({ ...r, productoId }))).run();
  }

  // ---- Carta
  app.get('/api/admin/carta', (c) => {
    admin(c);
    const prods = db.select().from(productos).orderBy(asc(productos.nombre)).all();
    const recs = db.select().from(recetas).all();
    const sin = agotados(db);
    const foto = imagenes.porNombre();
    return c.json({
      categorias: db.select().from(categorias).orderBy(asc(categorias.orden), asc(categorias.id)).all(),
      imagenesSinProducto: imagenes.sinProducto(prods.map((p) => p.nombre)),
      productos: prods.map((p) => ({
        ...p, agotado: sin.has(p.id), imagen: foto(p.nombre),
        receta: recs.filter((r) => r.productoId === p.id).map(({ insumoId, cantidad }) => ({ insumoId, cantidad })),
      })),
    });
  });
  app.post('/api/admin/categorias', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    return c.json(db.insert(categorias).values(esquemaCategoria.parse(datos)).returning().get());
  });
  app.put('/api/admin/categorias/:id', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    const r = db.update(categorias).set(esquemaCategoria.parse(datos)).where(eq(categorias.id, idDe(c.req.param('id')))).returning().get();
    if (!r) throw noExiste();
    avisos.emitir('carta');
    return c.json(r);
  });
  app.delete('/api/admin/categorias/:id', (c) => {
    admin(c);
    db.delete(categorias).where(eq(categorias.id, idDe(c.req.param('id')))).run();
    return c.json({ ok: true });
  });
  app.post('/api/admin/productos', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    const d = esquemaProducto.parse(body);
    const { simple: _s, receta: _r, ...datos } = d;
    const p = db.transaction((tx) => {
      const p = tx.insert(productos).values(datos).returning().get();
      guardarReceta(tx, p.id, d);
      return p;
    });
    avisos.emitir('carta');
    avisos.emitir('stock');
    return c.json(p);
  });
  app.put('/api/admin/productos/:id', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    const id = idDe(c.req.param('id'));
    const d = { ...esquemaProducto.parse(body), simple: false };
    const { simple: _s, receta: _r, ...datos } = d;
    db.transaction((tx) => {
      if (!tx.update(productos).set(datos).where(eq(productos.id, id)).returning().all().length) throw noExiste();
      guardarReceta(tx, id, d);
    });
    avisos.emitir('carta');
    return c.json({ ok: true });
  });

  // ---- Stock
  app.get('/api/admin/insumos', (c) => {
    admin(c);
    return c.json(db.select().from(insumos).orderBy(asc(insumos.nombre)).all());
  });
  app.post('/api/admin/insumos', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    const i = db.insert(insumos).values(esquemaInsumo.parse(datos)).returning().get();
    avisos.emitir('stock');
    return c.json(i);
  });
  app.put('/api/admin/insumos/:id', async (c) => {
    const datos = await cuerpo(c);
    admin(c);
    const i = db.update(insumos).set(esquemaInsumo.parse(datos)).where(eq(insumos.id, idDe(c.req.param('id')))).returning().get();
    if (!i) throw noExiste();
    avisos.emitir('stock');
    return c.json(i);
  });
  app.get('/api/admin/insumos/:id/movimientos', (c) => {
    admin(c);
    return c.json(db.select({
      id: movimientosStock.id, tipo: movimientosStock.tipo, cantidad: movimientosStock.cantidad, nota: movimientosStock.nota,
      pedidoId: movimientosStock.pedidoId, creadoEn: movimientosStock.creadoEn, usuario: usuarios.nombre,
    }).from(movimientosStock).leftJoin(usuarios, eq(usuarios.id, movimientosStock.usuarioId))
      .where(eq(movimientosStock.insumoId, idDe(c.req.param('id')))).orderBy(desc(movimientosStock.id)).limit(200).all());
  });
  app.post('/api/admin/insumos/:id/movimientos', async (c) => {
    const body = await cuerpo(c);
    const u = admin(c);
    const id = idDe(c.req.param('id'));
    const m = esquemaMovimiento.parse(body);
    const cambioCarta = db.transaction((tx) => {
      const i = tx.select().from(insumos).where(eq(insumos.id, id)).get();
      if (!i) throw noExiste();
      if (m.tipo === 'merma' && m.cantidad > i.cantidad) {
        throw new ErrorNegocio(409, 'sin_stock', `Solo hay ${i.cantidad} ${i.unidad}.`);
      }
      const delta = m.tipo === 'ingreso' ? mil(m.cantidad) : m.tipo === 'merma' ? -mil(m.cantidad) : mil(m.cantidad) - mil(i.cantidad);
      return moverStock(tx, [{ insumoId: id, delta }], { tipo: m.tipo, nota: m.nota, usuarioId: u.id });
    });
    avisos.emitir('stock');
    if (cambioCarta) avisos.emitir('carta');
    return c.json({ ok: true });
  });

  // ---- Usuarios
  app.get('/api/admin/usuarios', (c) => {
    admin(c);
    return c.json(db.select({ id: usuarios.id, usuario: usuarios.usuario, nombre: usuarios.nombre, rol: usuarios.rol, activo: usuarios.activo })
      .from(usuarios).orderBy(asc(usuarios.nombre)).all());
  });
  app.post('/api/admin/usuarios', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    const d = z.object({ usuario, nombre, rol, clave }).parse(body);
    const claveHash = await hashClave(d.clave);
    // Se vuelve a mirar la sesion: mientras se calculaba la clave pudo cerrarse.
    admin(c);
    return c.json(db.insert(usuarios).values({ usuario: d.usuario, nombre: d.nombre, rol: d.rol, claveHash }).returning({ id: usuarios.id }).get());
  });
  app.put('/api/admin/usuarios/:id', async (c) => {
    const body = await cuerpo(c);
    const yo = admin(c);
    const id = idDe(c.req.param('id'));
    const d = z.object({ nombre, rol, activo: z.boolean(), clave: clave.optional() }).parse(body);
    if (id === yo.id && (d.rol !== 'admin' || !d.activo)) {
      throw new ErrorNegocio(409, 'propio_usuario', 'No podés desactivarte ni quitarte el rol de administrador.');
    }
    const extra = d.clave ? { claveHash: await hashClave(d.clave) } : {};
    admin(c);
    const cambio = db.update(usuarios).set({ nombre: d.nombre, rol: d.rol, activo: d.activo, ...extra })
      .where(eq(usuarios.id, id)).returning({ id: usuarios.id }).all();
    if (!cambio.length) throw noExiste();
    if (!d.activo || (d.clave && id !== yo.id)) db.delete(sesiones).where(eq(sesiones.usuarioId, id)).run();
    return c.json({ ok: true });
  });

  // ---- Postos y QR
  app.get('/api/admin/postos', (c) => {
    admin(c);
    return c.json(db.select({ id: postos.id, numero: postos.numero, activo: postos.activo }).from(postos).orderBy(asc(postos.numero)).all());
  });
  app.put('/api/admin/postos/:id', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    const id = idDe(c.req.param('id'));
    const { activo } = z.object({ activo: z.boolean() }).parse(body);
    db.transaction((tx) => {
      if (!tx.update(postos).set({ activo }).where(eq(postos.id, id)).returning().all().length) throw noExiste();
      if (!activo) tx.delete(sesionesCliente).where(eq(sesionesCliente.postoId, id)).run();
    });
    avisos.emitir('tickets', id);
    return c.json({ ok: true });
  });
  app.post('/api/admin/postos/regenerar', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    const { ids } = z.object({ ids: z.array(z.int().positive()).min(1).max(520) }).parse(body);
    db.transaction((tx) => {
      for (const id of ids) tx.update(postos).set({ token: nuevoToken() }).where(eq(postos.id, id)).run();
      for (const lote of enLotes(ids, 90)) tx.delete(sesionesCliente).where(inArray(sesionesCliente.postoId, lote)).run();
    });
    for (const id of ids) avisos.emitir('tickets', id);
    return c.json({ ok: true });
  });
  app.get('/api/admin/qr', async (c) => {
    admin(c);
    const n = z.coerce.number().int().min(1).max(500);
    const { desde, hasta } = z.object({ desde: n, hasta: n }).parse(c.req.query());
    const filas = db.select().from(postos)
      .where(and(between(postos.numero, desde, hasta), eq(postos.activo, true))).orderBy(asc(postos.numero)).all();
    const base = env.PUBLIC_URL.replace(/\/$/, '');
    return c.json(await Promise.all(filas.map(async (p) => ({
      numero: p.numero,
      svg: await QRCode.toString(`${base}/p/${p.token}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
    }))));
  });

  // ---- Configuracion
  app.put('/api/admin/config', async (c) => {
    const body = await cuerpo(c);
    admin(c);
    db.update(configuracion).set(esquemaConfig.parse(body)).run();
    avisos.emitir('config');
    return c.json({ ok: true });
  });
}
