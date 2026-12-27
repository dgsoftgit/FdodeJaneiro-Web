import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import { enLotes, filasPorLote } from '../db/lotes.ts';
import { categorias, configuracion, datosFiscales, insumos, movimientosStock, productos, recetas } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { SISTEMA } from '../../compartido/respaldo.ts';
import { costoRestaurar, restaurar } from './restaurar.ts';

/** Tablas que van en el respaldo. Las sesiones y los intentos de login no: se rehacen solos. */
export const TABLAS_RESPALDO = [
  'configuracion', 'datos_fiscales', 'usuarios', 'postos', 'mozo_postos', 'categorias', 'productos', 'insumos', 'recetas',
  'pcs', 'cajas', 'turnos_caja', 'retiros_caja', 'cuentas', 'pedidos', 'pedido_items', 'anulaciones', 'pagos', 'correcciones_cobro', 'llamados', 'movimientos_stock',
] as const;

const texto = z.string().max(300);
/** Carta exportada del sistema local (scripts/exportar-carta-local.ts). */
const esquemaCarta = z.object({
  categorias: z.array(z.object({
    id: z.int().positive(), nombre: texto, orden: z.int(), sector: z.enum(['barra', 'cocina']), iva: z.enum(['10', '5', 'exenta']),
  })).max(200),
  productos: z.array(z.object({
    id: z.int().positive(), categoriaId: z.int().positive(), nombre: texto, descripcion: texto, precioCentavos: z.int().min(0), activo: z.boolean(),
  })).max(2000),
  insumos: z.array(z.object({
    id: z.int().positive(), nombre: texto, unidad: z.string().max(20), cantidad: z.number().min(0), minimo: z.number().min(0),
  })).max(2000),
  recetas: z.array(z.object({ productoId: z.int().positive(), insumoId: z.int().positive(), cantidad: z.number().positive() })).max(10000),
  configuracion: z.object({
    nombreBar: texto, moneda: z.string().max(5), minutosAmarillo: z.int(), minutosRojo: z.int(), horaJornada: z.int().min(0).max(23),
  }),
  datosFiscales: z.record(z.string(), z.unknown()),
});

const LIMITE_ARCHIVO = 25 * 1024 * 1024;

export function rutasRespaldo(app: App, { db, avisos, cache, env, consumo }: Bar) {
  // Cuanto se gasto del plan gratis desde que el objeto arranco.
  app.get('/api/admin/consumo', (c) => {
    exigirRol(db, c, 'admin', 'gerencia');
    return c.json(consumo.resumen());
  });

  // Todo el contenido del bar, tal como esta en la base (nombres de columna y valores crudos).
  app.get('/api/admin/respaldo', (c) => {
    exigirRol(db, c, 'admin');
    const sql = (db as unknown as { $client: DurableObjectStorage }).$client.sql;
    const tablas = Object.fromEntries(TABLAS_RESPALDO.map((t) => [t, sql.exec(`select * from ${t}`).toArray()]));
    db.update(configuracion).set({ ultimoRespaldo: new Date() }).run();
    avisos.emitir('caja');
    c.header('content-disposition', `attachment; filename="fdodejaneiro-web-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ sistema: SISTEMA, url: env.PUBLIC_URL, creado: new Date().toISOString(), tablas });
  });

  // La caja avisa si hace mucho que no se descarga uno.
  app.get('/api/respaldo/ultimo', (c) => {
    exigirRol(db, c, 'cajero', 'admin');
    return c.json({ ultimo: db.select({ u: configuracion.ultimoRespaldo }).from(configuracion).get()?.u ?? null });
  });

  app.get('/api/admin/restaurar/costo', (c) => {
    exigirRol(db, c, 'admin');
    return c.json(costoRestaurar(db));
  });

  // Reemplaza todos los datos. Las sesiones se borran: los usuarios del respaldo pueden ser otros.
  app.post('/api/admin/restaurar', async (c) => {
    // Se mira el permiso antes de leer un archivo grande, y otra vez despues de la espera.
    exigirRol(db, c, 'admin');
    if (Number(c.req.header('content-length') ?? 0) > LIMITE_ARCHIVO) throw new ErrorNegocio(413, 'respaldo_grande', 'Ese archivo es demasiado grande.');
    const datos: unknown = await c.req.json().catch(() => null);
    exigirRol(db, c, 'admin');
    restaurar(db, datos);
    cache.vaciarTodo();
    avisos.cortar();
    return c.json({ ok: true });
  });

  // Una sola vez: pasa la carta y la configuracion del sistema local. Si ya hay carta, se rechaza.
  app.post('/api/admin/importar-carta', async (c) => {
    const body = await cuerpo(c);
    const u = exigirRol(db, c, 'admin');
    const d = esquemaCarta.parse(body);
    db.transaction((tx) => {
      if (tx.select({ id: productos.id }).from(productos).limit(1).get() || tx.select({ id: insumos.id }).from(insumos).limit(1).get()) {
        throw new ErrorNegocio(409, 'ya_hay_carta', 'Ya hay una carta cargada: la importación es solo para empezar.');
      }
      tx.delete(categorias).run();
      for (const l of enLotes(d.categorias, filasPorLote(5))) tx.insert(categorias).values(l).run();
      for (const l of enLotes(d.productos, filasPorLote(6))) tx.insert(productos).values(l).run();
      for (const l of enLotes(d.insumos, filasPorLote(5))) tx.insert(insumos).values(l).run();
      for (const l of enLotes(d.recetas, filasPorLote(3))) tx.insert(recetas).values(l).run();
      // El stock con que arranca queda registrado como un ingreso.
      const iniciales = d.insumos.filter((i) => i.cantidad > 0)
        .map((i) => ({ insumoId: i.id, tipo: 'ingreso' as const, cantidad: i.cantidad, nota: 'Stock inicial (importado del sistema local)', usuarioId: u.id }));
      for (const l of enLotes(iniciales, filasPorLote(9))) tx.insert(movimientosStock).values(l).run();
      tx.update(configuracion).set(d.configuracion).run();
      const fiscales = Object.fromEntries(Object.entries(d.datosFiscales)
        .filter(([k, v]) => k in datosFiscales && k !== 'id' && k !== 'actualizadoEn' && (typeof v === 'string' || typeof v === 'number' || v === null)));
      if (Object.keys(fiscales).length) tx.update(datosFiscales).set(fiscales).run();
    });
    avisos.emitir('carta');
    avisos.emitir('stock');
    avisos.emitir('config');
    return c.json({ categorias: d.categorias.length, productos: d.productos.length, insumos: d.insumos.length });
  });
}
